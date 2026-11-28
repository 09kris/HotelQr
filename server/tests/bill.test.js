const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const { getPool, setPool } = require('../src/config/db');
const { signToken } = require('../src/middleware/auth');
const { generateOrderBillPdfBuffer } = require('../src/services/billService');

const hotelId = '550e8400-e29b-41d4-a716-446655440011';
const userId = '550e8400-e29b-41d4-a716-446655440010';
const orderId = '550e8400-e29b-41d4-a716-446655440012';

test('bill service generates a PDF containing an order summary', async () => {
  const pdf = await generateOrderBillPdfBuffer({
    hotelName: 'Test Hotel',
    order: {
      orderNumber: 'ORD-1000',
      tableLabel: 'Table 1',
      status: 'Completed',
      createdAt: new Date('2026-11-28T12:00:00.000Z'),
      totalAmount: 25,
      items: [
        {
          name: 'Salad',
          qty: 2,
          price: 12.5,
          selectedVariants: [{ name: 'Large' }],
          notes: 'No onion',
        },
      ],
    },
  });

  assert.ok(pdf.subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.ok(pdf.includes(Buffer.from('%%EOF')));
});

test('authenticated hotel users can download only their order bill', async () => {
  const originalPool = getPool();
  const queries = [];
  setPool({
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes('FROM hotels')) {
        return {
          rows: [{ id: hotelId, name: 'Test Hotel', status: 'active' }],
        };
      }
      if (sql.includes('FROM orders')) {
        return {
          rows: [
            {
              id: orderId,
              hotel_id: hotelId,
              table_id: '550e8400-e29b-41d4-a716-446655440013',
              table_label: 'Table 1',
              order_number: 'ORD-1000',
              items: [{ name: 'Salad', qty: 1, price: 25 }],
              status: 'Completed',
              total_amount: 25,
              created_at: new Date('2026-11-28T12:00:00.000Z'),
            },
          ],
        };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  });

  try {
    const token = signToken({
      userId,
      hotelId,
      role: 'admin',
      name: 'Hotel Admin',
      email: 'admin@example.com',
    });
    const response = await request(createApp())
      .get(`/api/orders/${orderId}/bill`)
      .set('Authorization', `Bearer ${token}`);

    assert.equal(response.status, 200);
    assert.match(response.headers['content-type'], /application\/pdf/);
    assert.match(
      response.headers['content-disposition'],
      /attachment; filename="ORD-1000-bill\.pdf"/
    );
    assert.ok(response.body.subarray(0, 5).equals(Buffer.from('%PDF-')));
    assert.match(queries[1].sql, /hotel_id = \$1 AND id = \$2/);
    assert.deepEqual(queries[1].params, [hotelId, orderId]);
  } finally {
    setPool(originalPool);
  }
});
