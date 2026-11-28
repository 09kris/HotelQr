const { tenantQuery, mapTableSession } = require('../utils/tenantRepo');

async function ensureTableSession(hotelId, table) {
  const { rows } = await tenantQuery(
    hotelId,
    `INSERT INTO table_sessions (hotel_id, table_id, table_label)
     VALUES ($1, $2, $3)
     ON CONFLICT (hotel_id, table_id)
       WHERE status IN ('active', 'bill_requested')
     DO UPDATE SET updated_at = NOW()
     RETURNING *`,
    [table.id, table.label]
  );
  return mapTableSession(rows[0]);
}

module.exports = { ensureTableSession };
