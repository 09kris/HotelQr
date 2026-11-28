const express = require('express');
const { z } = require('zod');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireTenantScope } = require('../middleware/tenantScope');
const { tenantQuery } = require('../utils/tenantRepo');

const router = express.Router();

router.use(requireAuth, requireTenantScope, requireRole('admin'));

const ALL_STAFF_TYPES = ['kitchen', 'waiter', 'kitchen_waiter', 'manager'];

const SYSTEM_DEFAULTS = {
  kitchen:        { pagePermissions: ['orders'], allowedStatuses: ['Preparing', 'Ready'] },
  waiter:         { pagePermissions: ['orders'], allowedStatuses: ['Served', 'Cancelled'] },
  kitchen_waiter: { pagePermissions: ['orders', 'billing', 'dashboard', 'history', 'menu', 'tables'], allowedStatuses: ['Preparing', 'Ready', 'Served', 'Completed', 'Cancelled'] },
  manager:        { pagePermissions: ['orders', 'billing', 'dashboard', 'history', 'menu', 'tables'], allowedStatuses: ['Preparing', 'Ready', 'Served', 'Completed', 'Cancelled'] },
};

function mapRolePerm(row) {
  return {
    staffType: row.staff_type,
    pagePermissions: Array.isArray(row.page_permissions) ? row.page_permissions : [],
    allowedStatuses: Array.isArray(row.allowed_statuses) ? row.allowed_statuses : [],
  };
}

const upsertSchema = z.object({
  staffType: z.enum(['kitchen', 'waiter', 'kitchen_waiter', 'manager']),
  pagePermissions: z.array(z.enum(['orders', 'billing', 'dashboard', 'history', 'menu', 'tables', 'staff', 'settings'])).default([]),
  allowedStatuses: z.array(z.enum(['Preparing', 'Ready', 'Served', 'Completed', 'Cancelled'])).default([]),
});

// GET /api/role-permissions — returns all 4 staffTypes with their current defaults (falls back to system defaults)
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await tenantQuery(
      req.hotelId,
      'SELECT staff_type, page_permissions, allowed_statuses FROM role_permissions WHERE hotel_id = $1',
    );
    const saved = new Map(rows.map((r) => [r.staff_type, mapRolePerm(r)]));
    const result = ALL_STAFF_TYPES.map((st) => saved.get(st) || { staffType: st, ...SYSTEM_DEFAULTS[st] });
    return res.json({ rolePermissions: result });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/role-permissions — upsert defaults for one staffType
router.put('/', async (req, res, next) => {
  try {
    const data = upsertSchema.parse(req.body);
    const { rows } = await tenantQuery(
      req.hotelId,
      `INSERT INTO role_permissions (hotel_id, staff_type, page_permissions, allowed_statuses)
       VALUES ($1, $2, $3::jsonb, $4::jsonb)
       ON CONFLICT (hotel_id, staff_type)
       DO UPDATE SET page_permissions = EXCLUDED.page_permissions,
                     allowed_statuses = EXCLUDED.allowed_statuses,
                     updated_at = NOW()
       RETURNING staff_type, page_permissions, allowed_statuses`,
      [data.staffType, JSON.stringify(data.pagePermissions), JSON.stringify(data.allowedStatuses)]
    );
    return res.json({ rolePermission: mapRolePerm(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

module.exports = { router, SYSTEM_DEFAULTS };
