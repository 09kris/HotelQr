const express = require('express');
const { z } = require('zod');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireTenantScope } = require('../middleware/tenantScope');
const { tenantQuery, mapCategory } = require('../utils/tenantRepo');
const { assertValidUuid } = require('../utils/validate');

const router = express.Router();

router.use(requireAuth, requireTenantScope);

const categorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional().default(0),
});

const reorderSchema = z.object({
  orderedIds: z.array(z.string().uuid()).min(1),
});

// GET /api/categories
router.get('/', requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    const { rows } = await tenantQuery(
      req.hotelId,
      `SELECT * FROM categories
       WHERE hotel_id = $1
       ORDER BY sort_order ASC, created_at ASC`
    );
    return res.json({ categories: rows.map(mapCategory) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/categories
router.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    const data = categorySchema.parse(req.body);
    const { rows } = await tenantQuery(
      req.hotelId,
      `INSERT INTO categories (hotel_id, name, sort_order)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [data.name, data.sortOrder]
    );
    return res.status(201).json({ category: mapCategory(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/categories/reorder
router.patch('/reorder', requireRole('admin'), async (req, res, next) => {
  try {
    const { orderedIds } = reorderSchema.parse(req.body);
    await Promise.all(
      orderedIds.map((catId, idx) =>
        tenantQuery(
          req.hotelId,
          `UPDATE categories
           SET sort_order = $2, updated_at = NOW()
           WHERE hotel_id = $1 AND id = $3`,
          [idx, catId]
        )
      )
    );
    const { rows } = await tenantQuery(
      req.hotelId,
      'SELECT * FROM categories WHERE hotel_id = $1 ORDER BY sort_order ASC, created_at ASC'
    );
    return res.json({ categories: rows.map(mapCategory) });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/categories/:id
router.put('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'categoryId');
    const data = categorySchema.partial().parse(req.body);

    const existingRes = await tenantQuery(
      req.hotelId,
      'SELECT * FROM categories WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [req.params.id]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ error: 'Category not found' });
    }

    const { rows } = await tenantQuery(
      req.hotelId,
      `UPDATE categories
       SET name = $2, sort_order = $3, updated_at = NOW()
       WHERE hotel_id = $1 AND id = $4
       RETURNING *`,
      [data.name ?? existing.name, data.sortOrder ?? existing.sort_order, req.params.id]
    );
    return res.json({ category: mapCategory(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/categories/:id
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'categoryId');
    const { rows } = await tenantQuery(
      req.hotelId,
      'DELETE FROM categories WHERE hotel_id = $1 AND id = $2 RETURNING id',
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Category not found' });
    }
    return res.json({ message: 'Category deleted' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;

