const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const { getPool, setPool } = require('../src/config/db');
const { signToken } = require('../src/middleware/auth');
const { generateSessionBillPdfBuffer } = require('../src/services/billService');

const hotelId = '550e8400-e29b-41d4-a716-446655440021';
const tableId = '550e8400-e29b-41d4-a716-446655440022';
const sessionId = '550e8400-e29b-41d4-a716-446655440023';
const orderId = '550e8400-e29b-41d4-a716-446655440024';
const menuItemId = '550e8400-e29b-41d4-a716-446655440025';
const userId = '550e8400-e29b-41d4-a716-446655440026';

function makeSession(status = 'active') {
  return {
    id: sessionId,
    hotel_id: hotelId,
    table_id: tableId,
    table_label: 'Table 1',
    status,
    opened_at: new Date('2026-11-28T12:00:00.000Z'),
    bill_requested_at: status === 'bill_requested' ? new Date() : null,
    closed_at: null,
    subtotal: '25.00',
    discount_amount: '0.00',
    tax_rate: '0.00',
    tax_amount: '0.00',
    final_total: '0.00',
    payment_method: null,
    paid_at: null,
  };
}

function makeOrder() {
  return {
    id: orderId,
    hotel_id: hotelId,
    table_id: tableId,
    session_id: sessionId,
    table_label: 'Table 1',
    order_number: 'ORD-1000',
    items: [{ menuItemId, name: 'Salad', price: 25, qty: 1, status: 'Served' }],
    status: 'Served',
    total_amount: '25.00',
    created_at: new Date('2026-11-28T12:05:00.000Z'),
  };
}

test('QR orders reuse the table session and are rejected after bill request', async () => {
  const originalPool = getPool();
  const calls = [];
  let session = makeSession();
  const order = makeOrder();
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [] };
      }
      if (sql.includes('FROM hotels')) {
        return { rows: [{ id: hotelId, name: 'Test Hotel', status: 'active', ordering_enabled: true }] };
      }
      if (sql.includes('FROM tables')) {
        return { rows: [{ id: tableId, label: 'Table 1' }] };
      }
      if (sql.includes('FROM table_sessions')) {
        return { rows: [session] };
      }
      if (sql.includes('FROM menu_items')) {
        return {
          rows: [
            {
              id: menuItemId,
              name: 'Salad',
              price: '25.00',
              is_available: true,
              variants: [],
            },
          ],
        };
      }
      if (sql.includes('INSERT INTO orders')) {
        assert.match(sql, /table_id, session_id, table_label/);
        assert.equal(params[2], sessionId);
        return { rows: [order] };
      }
      if (sql.includes('UPDATE table_sessions')) {
        session = { ...session, status: 'bill_requested', bill_requested_at: new Date() };
        return { rows: [session] };
      }
      if (sql.includes('FROM orders')) return { rows: [order] };
      throw new Error(`Unexpected workflow query: ${sql}`);
    },
    release() {},
  };
  setPool({ connect: async () => client });

  try {
    const app = createApp();
    const newOrder = await request(app)
      .post('/api/orders')
      .send({
        hotelId,
        tableId,
        sessionId,
        items: [{ menuItemId, qty: 1 }],
      });
    assert.equal(newOrder.status, 201);
    assert.equal(newOrder.body.order.sessionId, sessionId);

    const billRequest = await request(app)
      .post(`/api/orders/sessions/${sessionId}/request-bill`)
      .send({ hotelId });
    assert.equal(billRequest.status, 200);
    assert.equal(billRequest.body.session.status, 'bill_requested');

    const blockedOrder = await request(app)
      .post('/api/orders')
      .send({
        hotelId,
        tableId,
        sessionId,
        items: [{ menuItemId, qty: 1 }],
      });
    assert.equal(blockedOrder.status, 423);
    assert.equal(
      calls.filter((call) => call.sql.includes('INSERT INTO orders')).length,
      1
    );
  } finally {
    setPool(originalPool);
  }
});

test('opening a table QR menu returns the active table session', async () => {
  const originalPool = getPool();
  const calls = [];
  const pool = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes('FROM hotels')) {
        return {
          rows: [
            {
              id: hotelId,
              name: 'Test Hotel',
              address: '',
              logo: '',
              contact_info: {},
              ordering_enabled: true,
              status: 'active',
            },
          ],
        };
      }
      if (sql.includes('FROM categories') || sql.includes('FROM menu_items')) {
        return { rows: [] };
      }
      if (sql.includes('FROM tables')) {
        return { rows: [{ id: tableId, hotel_id: hotelId, label: 'Table 1' }] };
      }
      if (sql.includes('INSERT INTO table_sessions')) return { rows: [makeSession()] };
      if (sql.includes('FROM orders')) return { rows: [] };
      throw new Error(`Unexpected public menu query: ${sql}`);
    },
  };
  setPool(pool);

  try {
    const response = await request(createApp()).get(`/api/public/menu/${hotelId}/${tableId}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.tableSession._id, sessionId);
    assert.deepEqual(response.body.sessionOrders, []);
    assert.ok(calls.some((sql) => sql.includes('ON CONFLICT (hotel_id, table_id)')));
  } finally {
    setPool(originalPool);
  }
});

test('final session receipt is generated as a PDF', async () => {
  const pdf = await generateSessionBillPdfBuffer({
    hotelName: 'Test Hotel',
    session: {
      _id: sessionId,
      tableLabel: 'Table 1',
      paidAt: new Date('2026-11-28T13:00:00.000Z'),
      subtotal: 25,
      discountAmount: 2,
      taxRate: 5,
      taxAmount: 1.15,
      finalTotal: 24.15,
      paymentMethod: 'cash',
    },
    orders: [
      {
        orderNumber: 'ORD-1000',
        items: [{ name: 'Salad', qty: 1, price: 25 }],
      },
    ],
  });

  assert.ok(pdf.subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.ok(pdf.includes(Buffer.from('%%EOF')));
});

test('billing page renders with the shared hotel staff navigation', async () => {
  const response = await request(createApp()).get('/admin/billing');
  assert.equal(response.status, 200);
  assert.match(response.text, /Table Billing/);
  assert.match(response.text, /href="\/admin\/billing"/);

  const menu = await request(createApp()).get(`/menu/${hotelId}/${tableId}`);
  assert.equal(menu.status, 200);
  assert.match(menu.text, /id="session-orders"/);
});

test('staff can mark an individual item ready and the order becomes ready', async () => {
  const originalPool = getPool();
  const order = {
    ...makeOrder(),
    status: 'Preparing',
    items: [{ menuItemId, name: 'Salad', price: 25, qty: 1, status: 'Preparing' }],
  };
  const client = {
    async query(sql, params = []) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('FROM orders')) return { rows: [order] };
      if (sql.includes('UPDATE orders')) {
        return {
          rows: [{ ...order, status: params[2], items: JSON.parse(params[3]) }],
        };
      }
      throw new Error(`Unexpected item-status query: ${sql}`);
    },
    release() {},
  };
  setPool({
    query: async (sql) =>
      sql.includes('FROM hotels')
        ? { rows: [{ id: hotelId, name: 'Test Hotel', status: 'active' }] }
        : Promise.reject(new Error(`Unexpected pool query: ${sql}`)),
    connect: async () => client,
  });

  try {
    const token = signToken({
      userId,
      hotelId,
      role: 'staff',
      name: 'Hotel Staff',
      email: 'staff@example.com',
    });
    const response = await request(createApp())
      .patch(`/api/orders/${orderId}/items/0/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Ready' });
    assert.equal(response.status, 200);
    assert.equal(response.body.order.status, 'Ready');
    assert.equal(response.body.order.items[0].status, 'Ready');
  } finally {
    setPool(originalPool);
  }
});

test('marking an order preparing uses a boolean completion parameter', async () => {
  const originalPool = getPool();
  const order = {
    ...makeOrder(),
    status: 'Placed',
    items: [{ menuItemId, name: 'Salad', price: 25, qty: 1, status: 'Placed' }],
  };
  let updateQuery;
  const client = {
    async query(sql, params = []) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('FROM orders')) return { rows: [order] };
      if (sql.includes('UPDATE orders')) {
        updateQuery = { sql, params };
        return {
          rows: [{ ...order, status: params[2], items: JSON.parse(params[3]) }],
        };
      }
      throw new Error(`Unexpected order status query: ${sql}`);
    },
    release() {},
  };
  setPool({
    query: async (sql) =>
      sql.includes('FROM hotels')
        ? { rows: [{ id: hotelId, name: 'Test Hotel', status: 'active' }] }
        : Promise.reject(new Error(`Unexpected pool query: ${sql}`)),
    connect: async () => client,
  });

  try {
    const token = signToken({
      userId,
      hotelId,
      role: 'staff',
      name: 'Hotel Staff',
      email: 'staff@example.com',
    });
    const response = await request(createApp())
      .patch(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Preparing' });
    assert.equal(response.status, 200);
    assert.equal(response.body.order.status, 'Preparing');
    assert.match(updateQuery.sql, /WHEN \$5::boolean/);
    assert.equal(updateQuery.params[2], 'Preparing');
    assert.equal(updateQuery.params[4], false);
  } finally {
    setPool(originalPool);
  }
});

test('cashier payment closes a served session and stores the final total', async () => {
  const originalPool = getPool();
  const calls = [];
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('FROM table_sessions')) return { rows: [makeSession('bill_requested')] };
      if (sql.includes('FROM orders')) return { rows: [makeOrder()] };
      if (sql.includes('UPDATE table_sessions')) {
        return {
          rows: [
            {
              ...makeSession('closed'),
              subtotal: params[2],
              discount_amount: params[3],
              tax_rate: params[4],
              tax_amount: params[5],
              final_total: params[6],
              payment_method: params[7],
              paid_at: new Date(),
              closed_at: new Date(),
            },
          ],
        };
      }
      if (sql.includes('UPDATE orders')) {
        return { rows: [{ ...makeOrder(), status: 'Completed', completed_at: new Date() }] };
      }
      throw new Error(`Unexpected payment query: ${sql}`);
    },
    release() {},
  };
  setPool({
    query: async (sql) =>
      sql.includes('FROM hotels')
        ? { rows: [{ id: hotelId, name: 'Test Hotel', status: 'active' }] }
        : Promise.reject(new Error(`Unexpected pool query: ${sql}`)),
    connect: async () => client,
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
      .post(`/api/orders/sessions/${sessionId}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send({ discountAmount: 2, taxRate: 5, paymentMethod: 'cash' });
    assert.equal(response.status, 200);
    assert.equal(response.body.session.status, 'closed');
    assert.equal(response.body.session.finalTotal, 24.15);
    assert.equal(response.body.orders[0].status, 'Completed');
    assert.ok(calls.some((call) => call.sql.includes("SET status = 'Completed'")));
  } finally {
    setPool(originalPool);
  }
});
