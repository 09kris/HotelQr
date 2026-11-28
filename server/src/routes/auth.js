const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { getPool } = require('../config/db');
const { signToken, requireAuth } = require('../middleware/auth');
const { mapHotel, mapUser } = require('../utils/tenantRepo');

const router = express.Router();

const registerSchema = z.object({
  hotelName: z.string().trim().min(2).max(120),
  address: z.string().trim().max(300).optional().default(''),
  contactEmail: z.string().trim().email().optional().or(z.literal('')),
  contactPhone: z.string().trim().max(40).optional().default(''),
  adminName: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  password: z.string().min(6).max(100),
  orderingEnabled: z.boolean().optional().default(true),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

// POST /api/auth/register — Hotel signup (created in 'pending' state awaiting Super Admin approval)
router.post('/register', async (req, res, next) => {
  const client = await getPool().connect();
  try {
    const data = registerSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();

    const existing = await client.query('SELECT id FROM users WHERE email = $1 LIMIT 1', [
      normalizedEmail,
    ]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(data.password, 10);
    await client.query('BEGIN');

    const hotelResult = await client.query(
      `INSERT INTO hotels (name, address, contact_info, ordering_enabled, status)
       VALUES ($1, $2, $3::jsonb, $4, 'pending')
       RETURNING *`,
      [
        data.hotelName,
        data.address,
        JSON.stringify({
          email: data.contactEmail || normalizedEmail,
          phone: data.contactPhone || '',
          website: '',
        }),
        data.orderingEnabled,
      ]
    );
    const hotelRow = hotelResult.rows[0];

    const userResult = await client.query(
      `INSERT INTO users (hotel_id, name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, 'admin', TRUE)
       RETURNING *`,
      [hotelRow.id, data.adminName, normalizedEmail, passwordHash]
    );

    await client.query('COMMIT');

    return res.status(201).json({
      message:
        'Hotel registration submitted. Your account is pending Super Admin approval.',
      hotel: mapHotel(hotelRow),
      user: mapUser(userResult.rows[0]),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

// POST /api/auth/login — Super Admin, Hotel Admin, or Hotel Staff login
router.post('/login', async (req, res, next) => {
  try {
    const data = loginSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();

    const { rows } = await getPool().query(
      'SELECT * FROM users WHERE email = $1 LIMIT 1',
      [normalizedEmail]
    );
    const userRow = rows[0];
    if (!userRow) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    if (!userRow.is_active) {
      return res.status(403).json({ error: 'User account is disabled' });
    }

    const valid = await bcrypt.compare(data.password, userRow.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    let hotel = null;
    if (userRow.role !== 'superadmin') {
      const hotelResult = await getPool().query('SELECT * FROM hotels WHERE id = $1 LIMIT 1', [
        userRow.hotel_id,
      ]);
      hotel = hotelResult.rows[0] ? mapHotel(hotelResult.rows[0]) : null;
      if (!hotel) {
        return res.status(404).json({ error: 'Associated hotel account not found' });
      }
      if (hotel.status !== 'active') {
        return res.status(403).json({
          error:
            hotel.status === 'pending'
              ? 'Your hotel account is awaiting Super Admin approval.'
              : `Your hotel account is ${hotel.status}. Contact platform support.`,
          hotelStatus: hotel.status,
        });
      }
    }

    const token = signToken({
      userId: userRow.id,
      hotelId: userRow.hotel_id,
      role: userRow.role,
      staffType: userRow.staff_type || 'kitchen_waiter',
      name: userRow.name,
      email: userRow.email,
    });

    return res.json({
      token,
      user: mapUser(userRow),
      hotel,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await getPool().query(
      'SELECT id, hotel_id, name, email, role, staff_type, is_active, page_permissions, allowed_statuses, created_at FROM users WHERE id = $1 LIMIT 1',
      [req.user.userId]
    );
    const userRow = rows[0];
    if (!userRow) {
      return res.status(404).json({ error: 'User not found' });
    }

    let hotel = null;
    if (userRow.hotel_id) {
      const hRes = await getPool().query('SELECT * FROM hotels WHERE id = $1 LIMIT 1', [
        userRow.hotel_id,
      ]);
      hotel = hRes.rows[0] ? mapHotel(hRes.rows[0]) : null;
    }

    return res.json({
      user: mapUser(userRow),
      hotel,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;

