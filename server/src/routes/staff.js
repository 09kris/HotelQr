const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { getPool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireTenantScope } = require('../middleware/tenantScope');
const { tenantQuery, mapUser } = require('../utils/tenantRepo');
const { assertValidUuid } = require('../utils/validate');
const { SYSTEM_DEFAULTS } = require('./rolePermissions');

const router = express.Router();

router.use(requireAuth, requireTenantScope, requireRole('admin'));

const ALL_PAGES = ['orders', 'billing', 'dashboard', 'history', 'menu', 'tables', 'staff', 'settings'];
const MANAGER_PAGES = ['orders', 'billing', 'dashboard', 'history', 'menu', 'tables'];
const ALL_STATUSES = ['Preparing', 'Ready', 'Served', 'Completed', 'Cancelled'];

const pagePermissionsSchema = z
  .array(z.enum(['orders', 'billing', 'dashboard', 'history', 'menu', 'tables', 'staff', 'settings']))
  .default([]);

const allowedStatusesSchema = z
  .array(z.enum(['Preparing', 'Ready', 'Served', 'Completed', 'Cancelled']))
  .default([]);

const createStaffSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  password: z.string().min(6).max(100),
  role: z.enum(['admin', 'staff']).default('staff'),
  staffType: z.enum(['kitchen', 'waiter', 'kitchen_waiter', 'manager']).default('kitchen_waiter'),
  pagePermissions: pagePermissionsSchema,
  allowedStatuses: allowedStatusesSchema,
});

const updateStaffSchema = z.object({
  role: z.enum(['admin', 'staff']).optional(),
  staffType: z.enum(['kitchen', 'waiter', 'kitchen_waiter', 'manager']).optional(),
  isActive: z.boolean().optional(),
  name: z.string().trim().min(2).max(100).optional(),
  pagePermissions: pagePermissionsSchema.optional(),
  allowedStatuses: allowedStatusesSchema.optional(),
});

// GET /api/staff — list hotel staff scoped to req.hotelId
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await tenantQuery(
      req.hotelId,
      `SELECT id, hotel_id, name, email, role, staff_type, is_active, page_permissions, allowed_statuses, created_at
       FROM users
       WHERE hotel_id = $1
       ORDER BY created_at DESC`
    );
    return res.json({ staff: rows.map(mapUser) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/staff — create staff/admin scoped to req.hotelId
router.post('/', async (req, res, next) => {
  try {
    const data = createStaffSchema.parse(req.body);
    const email = data.email.toLowerCase();

    // Look up hotel's custom role defaults, fall back to system defaults
    let roleDefault = { pagePermissions: [], allowedStatuses: [] };
    if (data.role === 'staff') {
      const rpRes = await tenantQuery(
        req.hotelId,
        'SELECT page_permissions, allowed_statuses FROM role_permissions WHERE hotel_id = $1 AND staff_type = $2 LIMIT 1',
        [data.staffType]
      );
      if (rpRes.rows[0]) {
        roleDefault = {
          pagePermissions: Array.isArray(rpRes.rows[0].page_permissions) ? rpRes.rows[0].page_permissions : [],
          allowedStatuses: Array.isArray(rpRes.rows[0].allowed_statuses) ? rpRes.rows[0].allowed_statuses : [],
        };
      } else {
        roleDefault = SYSTEM_DEFAULTS[data.staffType] || roleDefault;
      }
    }

    const pagePerms = data.role === 'admin'
      ? ALL_PAGES
      : data.pagePermissions?.length
        ? data.pagePermissions
        : roleDefault.pagePermissions;
    const statusPerms = data.role === 'admin'
      ? ALL_STATUSES
      : data.allowedStatuses?.length
        ? data.allowedStatuses
        : roleDefault.allowedStatuses;

    const existing = await getPool().query('SELECT id FROM users WHERE email = $1 LIMIT 1', [
      email,
    ]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Email already in use' });
    }

    const passwordHash = await bcrypt.hash(data.password, 10);
    const { rows } = await tenantQuery(
      req.hotelId,
      `INSERT INTO users (hotel_id, name, email, password_hash, role, staff_type, page_permissions, allowed_statuses, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, TRUE)
       RETURNING id, hotel_id, name, email, role, staff_type, page_permissions, allowed_statuses, is_active, created_at`,
      [data.name, email, passwordHash, data.role, data.staffType, JSON.stringify(pagePerms), JSON.stringify(statusPerms)]
    );

    return res.status(201).json({ member: mapUser(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/staff/:id
router.patch('/:id', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'staffId');
    const data = updateStaffSchema.parse(req.body);

    const existingRes = await tenantQuery(
      req.hotelId,
      'SELECT * FROM users WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [req.params.id]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ error: 'Staff member not found' });
    }

    const newRole = data.role ?? existing.role;
    const newStaffType = data.staffType ?? existing.staff_type ?? 'kitchen_waiter';
    const existingPerms = Array.isArray(existing.page_permissions) ? existing.page_permissions : [];
    const pagePerms = newRole === 'admin'
      ? ALL_PAGES
      : data.pagePermissions
        ? data.pagePermissions
        : newStaffType === 'manager' && !existingPerms.length
          ? MANAGER_PAGES
          : existingPerms;
    const existingStatuses = Array.isArray(existing.allowed_statuses) ? existing.allowed_statuses : [];
    const statusPerms = newRole === 'admin'
      ? ALL_STATUSES
      : data.allowedStatuses !== undefined
        ? data.allowedStatuses
        : data.staffType !== undefined  // staffType changed but no explicit statuses → reset to defaults
          ? []
          : existingStatuses;

    const { rows } = await tenantQuery(
      req.hotelId,
      `UPDATE users
       SET name = $2, role = $3, staff_type = $4, is_active = $5, page_permissions = $6::jsonb, allowed_statuses = $7::jsonb, updated_at = NOW()
       WHERE hotel_id = $1 AND id = $8
       RETURNING id, hotel_id, name, email, role, staff_type, page_permissions, allowed_statuses, is_active, created_at`,
      [
        data.name ?? existing.name,
        newRole,
        newStaffType,
        data.isActive ?? existing.is_active,
        JSON.stringify(pagePerms),
        JSON.stringify(statusPerms),
        req.params.id,
      ]
    );
    return res.json({ member: mapUser(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/staff/:id
router.delete('/:id', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'staffId');
    if (String(req.params.id) === String(req.user.userId)) {
      return res.status(400).json({ error: 'You cannot delete your own account' });
    }

    const { rows } = await tenantQuery(
      req.hotelId,
      'DELETE FROM users WHERE hotel_id = $1 AND id = $2 RETURNING id',
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Staff member not found' });
    }
    return res.json({ message: 'Staff member removed' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;

