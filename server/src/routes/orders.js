const express = require('express');
const { z } = require('zod');
const { getPool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireTenantScope } = require('../middleware/tenantScope');
const { tenantQuery, mapOrder, mapTableSession } = require('../utils/tenantRepo');
const { assertValidUuid } = require('../utils/validate');
const {
  emitOrderCreated,
  emitOrderUpdated,
  emitSessionUpdated,
} = require('../services/socketService');
const {
  generateOrderBillPdfBuffer,
  generateSessionBillPdfBuffer,
} = require('../services/billService');

const router = express.Router();

const createOrderSchema = z.object({
  hotelId: z.string().uuid(),
  tableId: z.string().uuid(),
  sessionId: z.string().uuid().optional(),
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
  status: z.enum(['Preparing', 'Ready', 'Served', 'Completed', 'Cancelled']),
});

// POST /api/orders — Public customer order placement (pay-at-counter, no payment gateway)
router.post('/', async (req, res, next) => {
  let client;
  let inTransaction = false;
  try {
    const payload = createOrderSchema.parse(req.body);
    const { hotelId, tableId } = payload;

    client = await getPool().connect();
    await client.query('BEGIN');
    inTransaction = true;

    const hotelRes = await client.query(
      'SELECT id, name, status, ordering_enabled FROM hotels WHERE id = $1 LIMIT 1',
      [hotelId]
    );
    const hotel = hotelRes.rows[0];
    if (!hotel) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(404).json({ error: 'Hotel not found' });
    }
    if (hotel.status !== 'active') {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(423).json({ error: 'This restaurant is not accepting orders right now' });
    }
    if (hotel.ordering_enabled === false) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(403).json({
        error: 'This hotel menu is currently in view-only mode',
      });
    }

    const tableRes = await client.query(
      'SELECT id, label FROM tables WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [hotelId, tableId]
    );
    if (tableRes.rows.length === 0) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(404).json({ error: 'Table not found for this hotel' });
    }
    const table = tableRes.rows[0];

    let session;
    if (payload.sessionId) {
      const sessionRes = await client.query(
        `SELECT * FROM table_sessions
         WHERE hotel_id = $1 AND table_id = $2 AND id = $3
         FOR UPDATE`,
        [hotelId, tableId, payload.sessionId]
      );
      session = sessionRes.rows[0];
    } else {
      const sessionRes = await client.query(
        `INSERT INTO table_sessions (hotel_id, table_id, table_label)
         VALUES ($1, $2, $3)
         ON CONFLICT (hotel_id, table_id)
           WHERE status IN ('active', 'bill_requested')
         DO UPDATE SET updated_at = NOW()
         RETURNING *`,
        [hotelId, table.id, table.label]
      );
      const lockedSession = await client.query(
        'SELECT * FROM table_sessions WHERE hotel_id = $1 AND id = $2 FOR UPDATE',
        [hotelId, sessionRes.rows[0].id]
      );
      session = lockedSession.rows[0];
    }

    if (!session) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'Table session expired. Reload the menu to continue.' });
    }
    if (session.status !== 'active') {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(423).json({
        error: 'This table session is being billed. New orders are temporarily paused.',
        sessionStatus: session.status,
      });
    }

    const menuItemIds = [...new Set(payload.items.map((i) => i.menuItemId))];
    const menuRes = await client.query(
      'SELECT * FROM menu_items WHERE hotel_id = $1 AND id = ANY($2::uuid[])',
      [hotelId, menuItemIds]
    );
    const menuMap = new Map(menuRes.rows.map((m) => [m.id, m]));

    const computedItems = [];
    let totalAmount = 0;

    for (const line of payload.items) {
      const dbItem = menuMap.get(line.menuItemId);
      if (!dbItem) {
        await client.query('ROLLBACK');
        inTransaction = false;
        return res.status(400).json({ error: 'One or more menu items were not found' });
      }
      if (!dbItem.is_available) {
        await client.query('ROLLBACK');
        inTransaction = false;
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
        status: 'Placed',
        selectedVariants: resolvedVariants,
        notes: line.notes || '',
      });
    }

    totalAmount = Number(totalAmount.toFixed(2));
    const orderNumber = `ORD-${Math.floor(1000 + Math.random() * 9000)}`;

    const { rows } = await client.query(
      `INSERT INTO orders
         (hotel_id, table_id, session_id, table_label, order_number, items, status, total_amount)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'Placed', $7)
       RETURNING *`,
      [
        hotelId,
        table.id,
        session.id,
        table.label,
        orderNumber,
        JSON.stringify(computedItems),
        totalAmount,
      ]
    );

    await client.query('COMMIT');
    inTransaction = false;
    const order = mapOrder(rows[0]);
    emitOrderCreated(hotelId, order);
    emitSessionUpdated(hotelId, mapTableSession(session));

    return res.status(201).json({ order });
  } catch (err) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Failed to roll back order creation:', rollbackError);
      }
    }
    return next(err);
  } finally {
    if (client) client.release();
  }
});

const requestBillSchema = z.object({
  hotelId: z.string().uuid(),
});

// POST /api/orders/sessions/:id/request-bill — public customer request
router.post('/sessions/:id/request-bill', async (req, res, next) => {
  let client;
  let inTransaction = false;
  try {
    assertValidUuid(req.params.id, 'sessionId');
    const { hotelId } = requestBillSchema.parse(req.body);
    client = await getPool().connect();
    await client.query('BEGIN');
    inTransaction = true;

    const sessionRes = await client.query(
      'SELECT * FROM table_sessions WHERE hotel_id = $1 AND id = $2 FOR UPDATE',
      [hotelId, req.params.id]
    );
    const session = sessionRes.rows[0];
    if (!session) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(404).json({ error: 'Table session not found' });
    }
    if (session.status !== 'active') {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({
        error: 'This table session has already been sent for billing.',
        sessionStatus: session.status,
      });
    }

    const ordersRes = await client.query(
      'SELECT * FROM orders WHERE hotel_id = $1 AND session_id = $2 ORDER BY created_at ASC',
      [hotelId, session.id]
    );
    if (ordersRes.rows.length === 0) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'Add an order before requesting the bill.' });
    }

    const updatedRes = await client.query(
      `UPDATE table_sessions
       SET status = 'bill_requested', bill_requested_at = NOW(), updated_at = NOW()
       WHERE hotel_id = $1 AND id = $2
       RETURNING *`,
      [hotelId, session.id]
    );
    await client.query('COMMIT');
    inTransaction = false;

    const updatedSession = mapTableSession(updatedRes.rows[0]);
    emitSessionUpdated(hotelId, updatedSession);
    return res.json({
      session: updatedSession,
      orders: ordersRes.rows.map(mapOrder),
    });
  } catch (err) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Failed to roll back bill request:', rollbackError);
      }
    }
    return next(err);
  } finally {
    if (client) client.release();
  }
});

// Protected routes below — Hotel Admin & Staff, strictly scoped to req.hotelId
router.use(requireAuth, requireTenantScope, requireRole('admin', 'staff'));

// GET /api/orders
router.get('/sessions', async (req, res, next) => {
  try {
    const requestedStatus = req.query.status;
    const allowedStatuses = ['active', 'bill_requested', 'closed'];
    const status = requestedStatus || 'bill_requested';
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid table session status' });
    }
    const { rows } = await tenantQuery(
      req.hotelId,
      'SELECT * FROM table_sessions WHERE hotel_id = $1 AND status = $2 ORDER BY opened_at DESC LIMIT 250',
      [status]
    );
    if (rows.length === 0) return res.json({ sessions: [] });

    const orderRes = await tenantQuery(
      req.hotelId,
      'SELECT * FROM orders WHERE hotel_id = $1 AND session_id = ANY($2::uuid[]) ORDER BY created_at ASC',
      [rows.map((session) => session.id)]
    );
    const ordersBySession = new Map(rows.map((session) => [session.id, []]));
    for (const order of orderRes.rows) {
      ordersBySession.get(order.session_id)?.push(mapOrder(order));
    }

    return res.json({
      sessions: rows.map((row) => ({
        ...mapTableSession(row),
        orders: ordersBySession.get(row.id) || [],
      })),
    });
  } catch (err) {
    return next(err);
  }
});

const paymentSchema = z.object({
  discountAmount: z.coerce.number().min(0).max(1000000).default(0),
  taxRate: z.coerce.number().min(0).max(100).default(0),
  paymentMethod: z.enum(['cash', 'card', 'upi', 'other']),
});

router.post('/sessions/:id/pay', async (req, res, next) => {
  let client;
  let inTransaction = false;
  try {
    assertValidUuid(req.params.id, 'sessionId');
    const payment = paymentSchema.parse(req.body);
    client = await getPool().connect();
    await client.query('BEGIN');
    inTransaction = true;

    const sessionRes = await client.query(
      'SELECT * FROM table_sessions WHERE hotel_id = $1 AND id = $2 FOR UPDATE',
      [req.hotelId, req.params.id]
    );
    const session = sessionRes.rows[0];
    if (!session) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(404).json({ error: 'Table session not found' });
    }
    if (session.status !== 'bill_requested') {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'Only a requested bill can be paid and closed.' });
    }

    const orderRes = await client.query(
      'SELECT * FROM orders WHERE hotel_id = $1 AND session_id = $2 ORDER BY created_at ASC FOR UPDATE',
      [req.hotelId, session.id]
    );
    if (orderRes.rows.length === 0) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'This session has no orders to bill.' });
    }
    const sessionOrders = orderRes.rows.map(mapOrder);
    if (sessionOrders.some((order) => order.status !== 'Served')) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'All items must be served before payment.' });
    }

    const subtotal = Number(
      orderRes.rows.reduce((sum, order) => sum + Number(order.total_amount), 0).toFixed(2)
    );
    if (payment.discountAmount > subtotal) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(400).json({ error: 'Discount cannot exceed the session subtotal.' });
    }
    const taxableAmount = subtotal - payment.discountAmount;
    const taxAmount = Number(((taxableAmount * payment.taxRate) / 100).toFixed(2));
    const finalTotal = Number((taxableAmount + taxAmount).toFixed(2));

    const updatedSessionRes = await client.query(
      `UPDATE table_sessions
       SET status = 'closed',
           subtotal = $3,
           discount_amount = $4,
           tax_rate = $5,
           tax_amount = $6,
           final_total = $7,
           payment_method = $8,
           paid_at = NOW(),
           closed_at = NOW(),
           updated_at = NOW()
       WHERE hotel_id = $1 AND id = $2
       RETURNING *`,
      [
        req.hotelId,
        session.id,
        subtotal,
        payment.discountAmount,
        payment.taxRate,
        taxAmount,
        finalTotal,
        payment.paymentMethod,
      ]
    );
    const updatedOrdersRes = await client.query(
      `UPDATE orders
       SET status = 'Completed', completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
       WHERE hotel_id = $1 AND session_id = $2
       RETURNING *`,
      [req.hotelId, session.id]
    );

    await client.query('COMMIT');
    inTransaction = false;
    const updatedSession = mapTableSession(updatedSessionRes.rows[0]);
    emitSessionUpdated(req.hotelId, updatedSession);
    updatedOrdersRes.rows.forEach((row) => emitOrderUpdated(req.hotelId, mapOrder(row)));
    return res.json({
      session: updatedSession,
      orders: updatedOrdersRes.rows.map(mapOrder),
    });
  } catch (err) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Failed to roll back session payment:', rollbackError);
      }
    }
    return next(err);
  } finally {
    if (client) client.release();
  }
});

router.get('/sessions/:id/bill', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'sessionId');
    const sessionRes = await tenantQuery(
      req.hotelId,
      'SELECT * FROM table_sessions WHERE hotel_id = $1 AND id = $2 AND status = $3 LIMIT 1',
      [req.params.id, 'closed']
    );
    if (sessionRes.rows.length === 0) {
      return res.status(404).json({ error: 'Closed table session not found' });
    }

    const session = mapTableSession(sessionRes.rows[0]);
    const orderRes = await tenantQuery(
      req.hotelId,
      'SELECT * FROM orders WHERE hotel_id = $1 AND session_id = $2 ORDER BY created_at ASC',
      [session.id]
    );
    const pdf = await generateSessionBillPdfBuffer({
      hotelName: req.hotel?.name,
      session,
      orders: orderRes.rows.map(mapOrder),
    });
    const safeTableLabel = session.tableLabel.replace(/[^a-z0-9-_]/gi, '-');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Table-${safeTableLabel}-receipt.pdf"`
    );
    return res.send(pdf);
  } catch (err) {
    return next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const { status, activeOnly, from, to } = req.query;
    const conditions = ['hotel_id = $1'];
    const params = [];

    if (activeOnly === 'true') {
      conditions.push(`status IN ('Placed', 'Preparing', 'Ready', 'Served')`);
    } else if (status && ['Placed', 'Preparing', 'Ready', 'Served', 'Completed', 'Cancelled'].includes(status)) {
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
           COALESCE(
             COALESCE(SUM(CASE WHEN session_id IS NULL THEN total_amount ELSE 0 END), 0) +
             (
               SELECT COALESCE(SUM(final_total), 0)
               FROM table_sessions
               WHERE hotel_id = $1 AND status = 'closed' AND paid_at >= $2
             ),
             0
           )::numeric(12,2) AS today_revenue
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
         WHERE hotel_id = $1 AND status IN ('Placed', 'Preparing', 'Ready', 'Served')`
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
  let client;
  let inTransaction = false;
  try {
    assertValidUuid(req.params.id, 'orderId');
    const { status } = updateStatusSchema.parse(req.body);
    if (!(await canSetOperationalStatus(req, status))) {
      return res.status(403).json({ error: 'Your staff type cannot set this order status.' });
    }

    client = await getPool().connect();
    await client.query('BEGIN');
    inTransaction = true;
    const currentRes = await client.query(
      'SELECT * FROM orders WHERE hotel_id = $1 AND id = $2 FOR UPDATE',
      [req.hotelId, req.params.id]
    );
    if (currentRes.rows.length === 0) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(404).json({ error: 'Order not found' });
    }

    const current = currentRes.rows[0];
    if (['Completed', 'Cancelled'].includes(current.status)) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'This order is already finalised and cannot be changed.' });
    }
    if (status === 'Completed' && current.session_id && req.user.role !== 'admin') {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({
        error: 'Orders in a table session are completed when the cashier closes the session.',
      });
    }
    const allowedOrderTransitions = {
      Placed: ['Preparing', 'Cancelled'],
      Preparing: ['Preparing', 'Ready', 'Cancelled'],
      Ready: ['Ready', 'Served', 'Cancelled'],
      Served: ['Served', 'Completed', 'Cancelled'],
    };
    if (!allowedOrderTransitions[current.status]?.includes(status)) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({
        error: `Cannot change an order from ${current.status} to ${status}.`,
      });
    }
    const items = (Array.isArray(current.items) ? current.items : []).map((item) => ({
      ...item,
      status,
    }));
    const statusHistory = Array.isArray(current.status_history) ? current.status_history : [];
    statusHistory.push({
      status,
      userId: req.user.userId,
      userName: req.user.name || req.user.email || req.user.userId,
      at: new Date().toISOString(),
    });
    const { rows } = await client.query(
      `UPDATE orders
       SET status = $3,
           items = $4::jsonb,
           status_history = $6::jsonb,
           completed_at = CASE
             WHEN $5::boolean THEN COALESCE(completed_at, NOW())
             ELSE NULL
           END,
           updated_at = NOW()
       WHERE hotel_id = $1 AND id = $2
       RETURNING *`,
      [req.hotelId, req.params.id, status, JSON.stringify(items), ['Completed', 'Cancelled'].includes(status), JSON.stringify(statusHistory)]
    );

    await client.query('COMMIT');
    inTransaction = false;
    const order = mapOrder(rows[0]);
    emitOrderUpdated(req.hotelId, order);
    return res.json({ order });
  } catch (err) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Failed to roll back order status update:', rollbackError);
      }
    }
    return next(err);
  } finally {
    if (client) client.release();
  }
});

const itemStatusSchema = z.object({
  status: z.enum(['Preparing', 'Ready', 'Served']),
});

const ALL_OPERATIONAL_STATUSES = ['Preparing', 'Ready', 'Served', 'Completed', 'Cancelled'];

async function canSetOperationalStatus(req, status) {
  if (req.user.role !== 'staff') return true;
  const { rows } = await tenantQuery(
    req.hotelId,
    'SELECT staff_type, allowed_statuses FROM users WHERE hotel_id = $1 AND id = $2 AND is_active = TRUE LIMIT 1',
    [req.user.userId]
  );
  if (!rows[0]) return false;
  const allowedStatuses = Array.isArray(rows[0].allowed_statuses) && rows[0].allowed_statuses.length
    ? rows[0].allowed_statuses
    : null;
  // If hotel has explicitly set allowed_statuses, use that
  if (allowedStatuses) return allowedStatuses.includes(status);
  // Fall back to staffType defaults
  const staffType = rows[0].staff_type || 'kitchen_waiter';
  if (staffType === 'kitchen') return ['Preparing', 'Ready'].includes(status);
  if (staffType === 'waiter') return ['Served', 'Cancelled'].includes(status);
  return true; // kitchen_waiter / manager
}

router.patch('/:id/items/:itemIndex/status', async (req, res, next) => {
  let client;
  let inTransaction = false;
  try {
    assertValidUuid(req.params.id, 'orderId');
    const index = Number(req.params.itemIndex);
    if (!Number.isInteger(index) || index < 0) {
      return res.status(400).json({ error: 'Invalid order item index' });
    }
    const { status } = itemStatusSchema.parse(req.body);
    if (!(await canSetOperationalStatus(req, status))) {
      return res.status(403).json({ error: 'Your staff type cannot set this item status.' });
    }

    client = await getPool().connect();
    await client.query('BEGIN');
    inTransaction = true;
    const currentRes = await client.query(
      'SELECT * FROM orders WHERE hotel_id = $1 AND id = $2 FOR UPDATE',
      [req.hotelId, req.params.id]
    );
    const current = currentRes.rows[0];
    if (!current) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(404).json({ error: 'Order not found' });
    }
    if (current.status === 'Completed') {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'Paid orders cannot be changed.' });
    }
    const items = Array.isArray(current.items) ? current.items.map((item) => ({ ...item })) : [];
    if (!items[index]) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(404).json({ error: 'Order item not found' });
    }

    const previousStatus = items[index].status || current.status;
    const allowedNext = {
      Placed: ['Preparing'],
      Preparing: ['Ready'],
      Ready: ['Served'],
      Served: ['Served'],
    };
    if (!allowedNext[previousStatus]?.includes(status)) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({
        error: `Cannot change an item from ${previousStatus} to ${status}.`,
      });
    }
    items[index].status = status;

    const itemStatuses = items.map((item) => item.status || current.status);
    const orderStatus = itemStatuses.includes('Placed')
      ? 'Placed'
      : itemStatuses.includes('Preparing')
        ? 'Preparing'
        : itemStatuses.includes('Ready')
          ? 'Ready'
          : 'Served';
    const statusHistory = Array.isArray(current.status_history) ? current.status_history : [];
    if (orderStatus !== current.status) {
      statusHistory.push({
        status: orderStatus,
        userId: req.user.userId,
        userName: req.user.name || req.user.email || req.user.userId,
        at: new Date().toISOString(),
      });
    }
    const { rows } = await client.query(
      `UPDATE orders
       SET status = $3, items = $4::jsonb, status_history = $5::jsonb, updated_at = NOW()
       WHERE hotel_id = $1 AND id = $2
       RETURNING *`,
      [req.hotelId, req.params.id, orderStatus, JSON.stringify(items), JSON.stringify(statusHistory)]
    );
    await client.query('COMMIT');
    inTransaction = false;
    const order = mapOrder(rows[0]);
    emitOrderUpdated(req.hotelId, order);
    return res.json({ order });
  } catch (err) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Failed to roll back order item update:', rollbackError);
      }
    }
    return next(err);
  } finally {
    if (client) client.release();
  }
});

module.exports = router;

