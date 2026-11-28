const express = require('express');
const { z } = require('zod');
const { getPool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { mapHotel } = require('../utils/tenantRepo');
const { assertValidUuid } = require('../utils/validate');

const router = express.Router();

// Strictly Super Admin only — aggregate platform metadata & status, zero menu/order content
router.use(requireAuth, requireRole('superadmin'));

const statusSchema = z.object({
  status: z.enum(['pending', 'active', 'suspended', 'rejected']),
});

// GET /api/admin/hotels
router.get('/hotels', async (req, res, next) => {
  try {
    const { status, search } = req.query;
    const conditions = [];
    const params = [];

    if (status && ['pending', 'active', 'suspended', 'rejected'].includes(status)) {
      params.push(status);
      conditions.push(`h.status = $${params.length}`);
    }
    if (search && typeof search === 'string' && search.trim()) {
      params.push(`%${search.trim()}%`);
      conditions.push(
        `(h.name ILIKE $${params.length} OR h.address ILIKE $${params.length} OR h.contact_info->>'email' ILIKE $${params.length})`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
      SELECT
        h.*,
        COALESCE(o.order_count, 0)::int AS order_count,
        COALESCE(t.table_count, 0)::int AS table_count
      FROM hotels h
      LEFT JOIN (
        SELECT hotel_id, COUNT(*) AS order_count FROM orders GROUP BY hotel_id
      ) o ON o.hotel_id = h.id
      LEFT JOIN (
        SELECT hotel_id, COUNT(*) AS table_count FROM tables GROUP BY hotel_id
      ) t ON t.hotel_id = h.id
      ${whereClause}
      ORDER BY h.created_at DESC
    `;

    const { rows } = await getPool().query(sql, params);
    const hotels = rows.map((row) => ({
      ...mapHotel(row),
      orderCount: row.order_count,
      tableCount: row.table_count,
    }));

    return res.json({ hotels });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/hotels/:id — contact info, status, and aggregate counts only
router.get('/hotels/:id', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'hotelId');
    const sql = `
      SELECT
        h.*,
        COALESCE((SELECT COUNT(*) FROM orders WHERE hotel_id = h.id), 0)::int AS order_count,
        COALESCE((SELECT COUNT(*) FROM tables WHERE hotel_id = h.id), 0)::int AS table_count,
        COALESCE((SELECT COUNT(*) FROM users WHERE hotel_id = h.id), 0)::int AS staff_count
      FROM hotels h
      WHERE h.id = $1
      LIMIT 1
    `;
    const { rows } = await getPool().query(sql, [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Hotel not found' });
    }
    const row = rows[0];
    return res.json({
      hotel: {
        ...mapHotel(row),
        orderCount: row.order_count,
        tableCount: row.table_count,
        staffCount: row.staff_count,
      },
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/admin/hotels/:id/status
router.patch('/hotels/:id/status', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'hotelId');
    const { status } = statusSchema.parse(req.body);

    const { rows } = await getPool().query(
      `UPDATE hotels
       SET status = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [status, req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Hotel not found' });
    }

    return res.json({
      message: `Hotel status updated to ${status}`,
      hotel: mapHotel(rows[0]),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/stats — Platform-wide aggregates & growth chart data
router.get('/stats', async (_req, res, next) => {
  try {
    const [hotelCountsRes, orderCountRes, growthRes] = await Promise.all([
      getPool().query(`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE status = 'active')::int AS active,
          COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
          COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended,
          COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
        FROM hotels
      `),
      getPool().query('SELECT COUNT(*)::int AS total_orders FROM orders'),
      getPool().query(`
        SELECT
          TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS date,
          COUNT(*)::int AS count
        FROM hotels
        WHERE created_at >= NOW() - INTERVAL '30 days'
        GROUP BY DATE_TRUNC('day', created_at)
        ORDER BY DATE_TRUNC('day', created_at) ASC
      `),
    ]);

    const counts = hotelCountsRes.rows[0];
    return res.json({
      stats: {
        totalHotels: counts.total,
        activeHotels: counts.active,
        pendingHotels: counts.pending,
        suspendedHotels: counts.suspended,
        rejectedHotels: counts.rejected,
        totalOrders: orderCountRes.rows[0].total_orders,
        growthSeries: growthRes.rows,
      },
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;

