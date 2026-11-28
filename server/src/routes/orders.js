const express = require('express');
const { z } = require('zod');
const { getPool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireTenantScope } = require('../middleware/tenantScope');
const { tenantQuery, mapOrder } = require('../utils/tenantRepo');
const { assertValidUuid } = require('../utils/validate');
const { emitOrderCreated, emitOrderUpdated } = require('../services/socketService');
const { generateOrderBillPdfBuffer } = require('../services/billService');

const router = express.Router();

const createOrderSchema = z.object({
  hotelId: z.string().uuid(),
  tableId: z.string().uuid(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        qty: z.coerce.number().int().min(1).max(99),
        selectedVariants: z
          .array(
            z.object({
              groupName: z.string().trim().max(50),
              name: z.string().trim().max(50),
            })
          )
          .optional()
          .default([]),
        notes: z.string().trim().max(250).optional().default(''),
      })
    )
    .min(1),
});

const updateStatusSchema = z.object({
  status: z.enum(['Placed', 'Preparing', 'Served', 'Completed']),
});

// POST /api/orders — Public customer order placement (pay-at-counter, no payment gateway)
router.post('/', async (req, res, next) => {
  try {
    const payload = createOrderSchema.parse(req.body);
    const { hotelId, tableId } = payload;

    const hotelRes = await getPool().query(
      'SELECT id, name, status, ordering_enabled FROM hotels WHERE id = $1 LIMIT 1',
      [hotelId]
    );
    const hotel = hotelRes.rows[0];
    if (!hotel) {
      return res.status(404).json({ error: 'Hotel not found' });
    }
    if (hotel.status !== 'active') {
      return res.status(423).json({ error: 'This restaurant is not accepting orders right now' });
    }
    if (hotel.ordering_enabled === false) {
      return res.status(403).json({
        error: 'This hotel menu is currently in view-only mode',
      });
    }

    const tableRes = await tenantQuery(
      hotelId,
      'SELECT id, label FROM tables WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [tableId]
    );
    if (tableRes.rows.length === 0) {
      return res.status(404).json({ error: 'Table not found for this hotel' });
    }
    const table = tableRes.rows[0];

    const menuItemIds = [...new Set(payload.items.map((i) => i.menuItemId))];
    const menuRes = await tenantQuery(
      hotelId,
      'SELECT * FROM menu_items WHERE hotel_id = $1 AND id = ANY($2::uuid[])',
      [menuItemIds]
    );
    const menuMap = new Map(menuRes.rows.map((m) => [m.id, m]));

    const computedItems = [];
    let totalAmount = 0;

    for (const line of payload.items) {
      const dbItem = menuMap.get(line.menuItemId);
      if (!dbItem) {
        return res.status(400).json({ error: 'One or more menu items were not found' });
      }
      if (!dbItem.is_available) {
        return res.status(409).json({
          error: `"${dbItem.name}" is currently unavailable`,
        });
      }

      const availableVariants = Array.isArray(dbItem.variants) ? dbItem.variants : [];
      const resolvedVariants = [];
      let variantDelta = 0;

      for (const chosen of line.selectedVariants || []) {
        const match = availableVariants.find(
          (v) => v.groupName === chosen.groupName && v.name === chosen.name
        );
        if (match) {
          const delta = Number(match.priceDelta) || 0;
          variantDelta += delta;
          resolvedVariants.push({
            groupName: match.groupName,
            name: match.name,
            priceDelta: delta,
          });
        }
      }

      const unitPrice = Math.max(0, Number(dbItem.price) + variantDelta);
      totalAmount += unitPrice * line.qty;

      computedItems.push({
        menuItemId: dbItem.id,
        name: dbItem.name,
        price: unitPrice,
        qty: line.qty,
        selectedVariants: resolvedVariants,
        notes: line.notes || '',
      });
    }

    totalAmount = Number(totalAmount.toFixed(2));
    const orderNumber = `ORD-${Math.floor(1000 + Math.random() * 9000)}`;

    const { rows } = await tenantQuery(
      hotelId,
      `INSERT INTO orders (hotel_id, table_id, table_label, order_number, items, status, total_amount)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'Placed', $6)
       RETURNING *`,
      [table.id, table.label, orderNumber, JSON.stringify(computedItems), totalAmount]
    );

    const order = mapOrder(rows[0]);
    emitOrderCreated(hotelId, order);

    return res.status(201).json({ order });
  } catch (err) {
    return next(err);
  }
});

// Protected routes below — Hotel Admin & Staff, strictly scoped to req.hotelId
router.use(requireAuth, requireTenantScope, requireRole('admin', 'staff'));

// GET /api/orders
router.get('/', async (req, res, next) => {
  try {
    const { status, activeOnly, from, to } = req.query;
    const conditions = ['hotel_id = $1'];
    const params = [];

    if (activeOnly === 'true') {
      conditions.push(`status IN ('Placed', 'Preparing', 'Served')`);
    } else if (status && ['Placed', 'Preparing', 'Served', 'Completed'].includes(status)) {
      params.push(status);
      conditions.push(`status = $${params.length + 1}`);
    }

    if (from) {
      params.push(new Date(from));
      conditions.push(`created_at >= $${params.length + 1}`);
    }
    if (to) {
      const endDate = new Date(to);
      endDate.setHours(23, 59, 59, 999);
      params.push(endDate);
      conditions.push(`created_at <= $${params.length + 1}`);
    }

    const sql = `
      SELECT * FROM orders
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC
      LIMIT 250
    `;
    const { rows } = await tenantQuery(req.hotelId, sql, params);
    return res.json({ orders: rows.map(mapOrder) });
  } catch (err) {
    return next(err);
  }
});

// GET /api/orders/:id/bill — Download a bill for an order in this hotel
router.get('/:id/bill', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'orderId');
    const { rows } = await tenantQuery(
      req.hotelId,
      'SELECT * FROM orders WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const order = mapOrder(rows[0]);
    const pdf = await generateOrderBillPdfBuffer({
      hotelName: req.hotel?.name,
      order,
    });
    const safeOrderNumber = order.orderNumber.replace(/[^a-z0-9-_]/gi, '-');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeOrderNumber}-bill.pdf"`
    );
    return res.send(pdf);
  } catch (err) {
    return next(err);
  }
});

// GET /api/orders/analytics — today's orders, revenue, active tables, best-sellers (own hotel only)
router.get('/analytics', async (req, res, next) => {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [todayRes, activeRes, allOrdersRes] = await Promise.all([
      tenantQuery(
        req.hotelId,
        `SELECT
           COUNT(*)::int AS today_orders,
           COALESCE(SUM(total_amount), 0)::numeric(12,2) AS today_revenue
         FROM orders
         WHERE hotel_id = $1 AND created_at >= $2`,
        [startOfToday]
      ),
      tenantQuery(
        req.hotelId,
        `SELECT
           COUNT(*)::int AS active_orders,
           COUNT(DISTINCT table_id)::int AS active_tables
         FROM orders
         WHERE hotel_id = $1 AND status IN ('Placed', 'Preparing', 'Served')`
      ),
      tenantQuery(
        req.hotelId,
        `SELECT items FROM orders
         WHERE hotel_id = $1 AND created_at >= NOW() - INTERVAL '30 days'`
      ),
    ]);

    const itemTally = new Map();
    for (const row of allOrdersRes.rows) {
      const list = Array.isArray(row.items) ? row.items : [];
      for (const item of list) {
        const key = item.name;
        const prev = itemTally.get(key) || { name: key, qty: 0, revenue: 0 };
        prev.qty += Number(item.qty) || 0;
        prev.revenue += (Number(item.price) || 0) * (Number(item.qty) || 0);
        itemTally.set(key, prev);
      }
    }

    const bestSellers = [...itemTally.values()]
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5)
      .map((b) => ({ ...b, revenue: Number(b.revenue.toFixed(2)) }));

    return res.json({
      analytics: {
        todayOrders: todayRes.rows[0].today_orders,
        todayRevenue: Number(todayRes.rows[0].today_revenue),
        activeOrders: activeRes.rows[0].active_orders,
        activeTables: activeRes.rows[0].active_tables,
        bestSellers,
      },
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/orders/:id/status
router.patch('/:id/status', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'orderId');
    const { status } = updateStatusSchema.parse(req.body);

    const completedAt = status === 'Completed' ? new Date() : null;
    const { rows } = await tenantQuery(
      req.hotelId,
      `UPDATE orders
       SET status = $2,
           completed_at = CASE
             WHEN $3::timestamptz IS NOT NULL THEN COALESCE(completed_at, $3::timestamptz)
             ELSE NULL
           END,
           updated_at = NOW()
       WHERE hotel_id = $1 AND id = $4
       RETURNING *`,
      [status, completedAt, req.params.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const order = mapOrder(rows[0]);
    emitOrderUpdated(req.hotelId, order);
    return res.json({ order });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;

