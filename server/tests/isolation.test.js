const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const { signToken } = require('../src/middleware/auth');
const { assertTenantSql } = require('../src/utils/tenantRepo');

test('Query-layer tenant guard rejects queries missing hotelId', () => {
  assert.throws(
    () => assertTenantSql('SELECT * FROM menu_items', '550e8400-e29b-41d4-a716-446655440000'),
    /TENANT_SCOPE_VIOLATION/
  );
  assert.throws(
    () => assertTenantSql('SELECT * FROM menu_items WHERE hotel_id = $1', null),
    /TENANT_SCOPE_VIOLATION/
  );
  assert.doesNotThrow(() =>
    assertTenantSql(
      'SELECT * FROM menu_items WHERE hotel_id = $1 ORDER BY created_at DESC',
      '550e8400-e29b-41d4-a716-446655440000'
    )
  );
  assert.doesNotThrow(() =>
    assertTenantSql(
      'INSERT INTO tables (hotel_id, id, label, qr_code_url, qr_image_path) VALUES ($1, $2, $3, $4, $5)',
      '550e8400-e29b-41d4-a716-446655440000'
    )
  );
  assert.throws(
    () =>
      assertTenantSql(
        'INSERT INTO tables (id, label) VALUES ($1, $2)',
        '550e8400-e29b-41d4-a716-446655440000'
      ),
    /TENANT_SCOPE_VIOLATION/
  );
});

test('Health check responds with PostgreSQL service info', async () => {
  const app = createApp();
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.db, 'postgresql');
});

test('Protected tenant routes reject unauthenticated and superadmin tokens', async () => {
  const app = createApp();
  const noAuth = await request(app).get('/api/categories');
  assert.equal(noAuth.status, 401);

  const superToken = signToken({
    userId: '550e8400-e29b-41d4-a716-446655440001',
    hotelId: null,
    role: 'superadmin',
    name: 'Platform Owner',
    email: 'super@hotelqr.io',
  });

  const superOnMenu = await request(app)
    .get('/api/menu-items')
    .set('Authorization', `Bearer ${superToken}`);
  assert.equal(superOnMenu.status, 403);

  const superOnOrders = await request(app)
    .get('/api/orders')
    .set('Authorization', `Bearer ${superToken}`);
  assert.equal(superOnOrders.status, 403);
});

test('Cross-tenant hotelId spoofing in body or query is rejected before DB', async () => {
  const app = createApp();
  const hotelAToken = signToken({
    userId: '550e8400-e29b-41d4-a716-446655440010',
    hotelId: '550e8400-e29b-41d4-a716-446655440011',
    role: 'admin',
    name: 'Hotel A Admin',
    email: 'a@hotel.com',
  });

  const spoofRes = await request(app)
    .post('/api/categories')
    .set('Authorization', `Bearer ${hotelAToken}`)
    .send({
      hotelId: '550e8400-e29b-41d4-a716-446655440099',
      name: 'Spoofed Category',
    });

  assert.equal(spoofRes.status, 403);
  assert.match(spoofRes.body.error, /Cross-tenant hotelId mismatch/);
});

