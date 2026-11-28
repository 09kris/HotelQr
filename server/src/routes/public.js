const express = require('express');
const { getPool } = require('../config/db');
const {
  tenantQuery,
  mapHotel,
  mapTable,
  mapCategory,
  mapMenuItem,
  mapOrder,
  mapTableSession,
} = require('../utils/tenantRepo');
const { assertValidUuid } = require('../utils/validate');
const { ensureTableSession } = require('../services/sessionService');

const router = express.Router();

async function loadHotelPublicMenu(hotelId, tableId = null) {
  assertValidUuid(hotelId, 'hotelId');
  if (tableId) {
    assertValidUuid(tableId, 'tableId');
  }

  const hotelRes = await getPool().query('SELECT * FROM hotels WHERE id = $1 LIMIT 1', [hotelId]);
  if (hotelRes.rows.length === 0) {
    const err = new Error('Invalid QR code: hotel not found');
    err.statusCode = 404;
    throw err;
  }

  const hotel = mapHotel(hotelRes.rows[0]);
  if (hotel.status !== 'active') {
    const err = new Error(
      hotel.status === 'suspended'
        ? 'This restaurant is temporarily closed.'
        : 'This digital menu is not active yet.'
    );
    err.statusCode = 423;
    err.hotelStatus = hotel.status;
    err.hotelName = hotel.name;
    throw err;
  }

  const queries = [
    tenantQuery(
      hotelId,
      'SELECT * FROM categories WHERE hotel_id = $1 ORDER BY sort_order ASC, created_at ASC'
    ),
    tenantQuery(
      hotelId,
      'SELECT * FROM menu_items WHERE hotel_id = $1 ORDER BY created_at ASC'
    ),
  ];

  if (tableId) {
    queries.push(
      tenantQuery(
        hotelId,
        'SELECT * FROM tables WHERE hotel_id = $1 AND id = $2 LIMIT 1',
        [tableId]
      )
    );
  }

  const [categoriesRes, itemsRes, tableRes] = await Promise.all(queries);

  if (tableId && (!tableRes || tableRes.rows.length === 0)) {
    const err = new Error('Invalid or expired QR link: table not found');
    err.statusCode = 404;
    throw err;
  }

  let tableSession = null;
  let sessionOrders = [];
  if (tableRes && hotel.orderingEnabled) {
    tableSession = await ensureTableSession(hotelId, tableRes.rows[0]);
    const ordersRes = await tenantQuery(
      hotelId,
      `SELECT * FROM orders
       WHERE hotel_id = $1 AND session_id = $2
       ORDER BY created_at ASC`,
      [tableSession.id]
    );
    sessionOrders = ordersRes.rows.map(mapOrder);
  }

  return {
    hotel: {
      _id: hotel._id,
      id: hotel.id,
      name: hotel.name,
      address: hotel.address,
      logo: hotel.logo,
      orderingEnabled: hotel.orderingEnabled,
    },
    table: tableRes ? mapTable(tableRes.rows[0]) : null,
    tableSession,
    sessionOrders,
    categories: categoriesRes.rows.map(mapCategory),
    items: itemsRes.rows.map(mapMenuItem),
  };
}

// GET /api/public/menu/:hotelId — General hotel menu (view-only / no table required)
router.get('/menu/:hotelId', async (req, res, next) => {
  try {
    const data = await loadHotelPublicMenu(req.params.hotelId, null);
    return res.json(data);
  } catch (err) {
    if (err.statusCode === 423) {
      return res.status(423).json({
        error: err.message,
        hotelStatus: err.hotelStatus,
        hotelName: err.hotelName,
      });
    }
    return next(err);
  }
});

// GET /api/public/menu/:hotelId/:tableId — Customer table QR scan endpoint
router.get('/menu/:hotelId/:tableId', async (req, res, next) => {
  try {
    const data = await loadHotelPublicMenu(req.params.hotelId, req.params.tableId);
    return res.json(data);
  } catch (err) {
    if (err.statusCode === 423) {
      return res.status(423).json({
        error: err.message,
        hotelStatus: err.hotelStatus,
        hotelName: err.hotelName,
      });
    }
    return next(err);
  }
});

router.get('/sessions/:sessionId', async (req, res, next) => {
  try {
    assertValidUuid(req.params.sessionId, 'sessionId');
    const { hotelId } = req.query;
    assertValidUuid(hotelId, 'hotelId');
    const sessionRes = await tenantQuery(
      hotelId,
      'SELECT * FROM table_sessions WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [req.params.sessionId]
    );
    if (sessionRes.rows.length === 0) {
      return res.status(404).json({ error: 'Table session not found' });
    }
    const session = mapTableSession(sessionRes.rows[0]);
    const ordersRes = await tenantQuery(
      hotelId,
      'SELECT * FROM orders WHERE hotel_id = $1 AND session_id = $2 ORDER BY created_at ASC',
      [session.id]
    );
    return res.json({ session, orders: ordersRes.rows.map(mapOrder) });
  } catch (err) {
    return next(err);
  }
});

// GET /api/public/orders/:orderId — Polling fallback & refresh for customer live order status
router.get('/orders/:orderId', async (req, res, next) => {
  try {
    const { orderId } = req.params;
    const { hotelId } = req.query;
    assertValidUuid(orderId, 'orderId');

    if (hotelId) {
      assertValidUuid(hotelId, 'hotelId');
      const { rows } = await tenantQuery(
        hotelId,
        'SELECT * FROM orders WHERE hotel_id = $1 AND id = $2 LIMIT 1',
        [orderId]
      );
      if (rows.length === 0) {
        return res.status(404).json({ error: 'Order not found' });
      }
      return res.json({ order: mapOrder(rows[0]) });
    }

    const { rows } = await getPool().query('SELECT * FROM orders WHERE id = $1 LIMIT 1', [
      orderId,
    ]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }
    return res.json({ order: mapOrder(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
