const { getPool } = require('../config/db');
const { isValidUuid } = require('./validate');

/**
 * Query-layer tenant isolation guard.
 * Every query on tenant tables (categories, menu_items, tables, orders, users)
 * MUST pass through tenantQuery(hotelId, ...) or forHotel(hotelId), which:
 *   1. Validates hotelId is a valid UUID (throws TENANT_SCOPE_VIOLATION if missing)
 *   2. Verifies the SQL statement explicitly references `hotel_id = $1`
 *   3. Always binds hotelId as parameter $1 so no query can run unscoped.
 */
function assertTenantSql(sql, hotelId) {
  if (!hotelId || !isValidUuid(hotelId)) {
    const err = new Error('TENANT_SCOPE_VIOLATION: Valid hotelId UUID is required');
    err.statusCode = 403;
    err.code = 'TENANT_SCOPE_VIOLATION';
    throw err;
  }
  const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
  const isInsert = normalized.startsWith('insert into ');
  const hasTenantClause = isInsert
    ? /\bhotel_id\b/.test(normalized) && /\$1\b/.test(normalized)
    : /hotel_id\s*=\s*\$1\b/.test(normalized);
  if (!hasTenantClause) {
    const err = new Error('TENANT_SCOPE_VIOLATION: SQL query must scope by hotel_id ($1)');
    err.statusCode = 500;
    err.code = 'TENANT_SCOPE_VIOLATION';
    throw err;
  }
}

async function tenantQuery(hotelId, sql, params = []) {
  assertTenantSql(sql, hotelId);
  return getPool().query(sql, [hotelId, ...params]);
}

function mapHotel(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    address: row.address,
    logo: row.logo,
    contactInfo: row.contact_info || {},
    orderingEnabled: row.ordering_enabled !== false,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapUser(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    hotelId: row.hotel_id,
    name: row.name,
    email: row.email,
    role: row.role,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

function mapCategory(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    hotelId: row.hotel_id,
    name: row.name,
    sortOrder: Number(row.sort_order),
    createdAt: row.created_at,
  };
}

function mapMenuItem(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    hotelId: row.hotel_id,
    categoryId: row.category_id,
    name: row.name,
    description: row.description,
    price: Number(row.price),
    imageUrl: row.image_url,
    isVeg: row.is_veg,
    isAvailable: row.is_available,
    variants: Array.isArray(row.variants) ? row.variants : [],
    createdAt: row.created_at,
  };
}

function mapTable(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    hotelId: row.hotel_id,
    label: row.label,
    qrCodeUrl: row.qr_code_url,
    qrImagePath: row.qr_image_path,
    createdAt: row.created_at,
  };
}

function mapOrder(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    hotelId: row.hotel_id,
    tableId: row.table_id,
    tableLabel: row.table_label,
    orderNumber: row.order_number,
    items: Array.isArray(row.items) ? row.items : [],
    status: row.status,
    totalAmount: Number(row.total_amount),
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}

function forHotel(hotelId) {
  if (!hotelId || !isValidUuid(hotelId)) {
    const err = new Error('Valid hotelId UUID is required for tenant repository access');
    err.statusCode = 403;
    throw err;
  }

  return {
    hotelId,
    query: (sql, params = []) => tenantQuery(hotelId, sql, params),
  };
}

module.exports = {
  assertTenantSql,
  tenantQuery,
  forHotel,
  mapHotel,
  mapUser,
  mapCategory,
  mapMenuItem,
  mapTable,
  mapOrder,
};
