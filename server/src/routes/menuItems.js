const express = require('express');
const { z } = require('zod');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireTenantScope } = require('../middleware/tenantScope');
const { upload } = require('../middleware/upload');
const { uploadImage, deleteImageIfManaged } = require('../services/storageService');
const { tenantQuery, mapMenuItem } = require('../utils/tenantRepo');
const { assertValidUuid, parseVariants, parseBoolean } = require('../utils/validate');

const router = express.Router();

router.use(requireAuth, requireTenantScope);

const variantSchema = z.object({
  groupName: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(50),
  priceDelta: z.coerce.number().default(0),
});

const itemSchema = z.object({
  categoryId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional().default(''),
  price: z.coerce.number().min(0),
  imageUrl: z.string().trim().optional().default(''),
  isVeg: z.boolean().default(true),
  isAvailable: z.boolean().default(true),
  variants: z.array(variantSchema).optional().default([]),
});

// GET /api/menu-items
router.get('/', requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    const { categoryId } = req.query;
    if (categoryId) {
      assertValidUuid(categoryId, 'categoryId');
      const { rows } = await tenantQuery(
        req.hotelId,
        `SELECT * FROM menu_items
         WHERE hotel_id = $1 AND category_id = $2
         ORDER BY created_at DESC`,
        [categoryId]
      );
      return res.json({ items: rows.map(mapMenuItem) });
    }

    const { rows } = await tenantQuery(
      req.hotelId,
      `SELECT * FROM menu_items
       WHERE hotel_id = $1
       ORDER BY created_at DESC`
    );
    return res.json({ items: rows.map(mapMenuItem) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/menu-items
router.post('/', requireRole('admin'), upload.single('image'), async (req, res, next) => {
  try {
    const parsedVariants = parseVariants(req.body.variants);
    const data = itemSchema.parse({
      ...req.body,
      isVeg: parseBoolean(req.body.isVeg, true),
      isAvailable: parseBoolean(req.body.isAvailable, true),
      variants: parsedVariants,
    });

    // Verify category belongs to this tenant hotel
    const catCheck = await tenantQuery(
      req.hotelId,
      'SELECT id FROM categories WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [data.categoryId]
    );
    if (catCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Category not found for this hotel' });
    }

    let imageUrl = data.imageUrl || '';
    if (req.file) {
      imageUrl = await uploadImage({
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        originalname: req.file.originalname,
        folder: 'menu',
        hotelId: req.hotelId,
      });
    }

    const { rows } = await tenantQuery(
      req.hotelId,
      `INSERT INTO menu_items
         (hotel_id, category_id, name, description, price, image_url, is_veg, is_available, variants)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
       RETURNING *`,
      [
        data.categoryId,
        data.name,
        data.description,
        data.price,
        imageUrl,
        data.isVeg,
        data.isAvailable,
        JSON.stringify(data.variants),
      ]
    );

    return res.status(201).json({ item: mapMenuItem(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/menu-items/:id
router.put('/:id', requireRole('admin'), upload.single('image'), async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'menuItemId');
    const existingRes = await tenantQuery(
      req.hotelId,
      'SELECT * FROM menu_items WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [req.params.id]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ error: 'Menu item not found' });
    }

    const parsedVariants =
      req.body.variants !== undefined ? parseVariants(req.body.variants) : existing.variants;

    const data = itemSchema.partial().parse({
      ...req.body,
      ...(req.body.isVeg !== undefined ? { isVeg: parseBoolean(req.body.isVeg) } : {}),
      ...(req.body.isAvailable !== undefined
        ? { isAvailable: parseBoolean(req.body.isAvailable) }
        : {}),
      variants: parsedVariants,
    });

    if (data.categoryId) {
      const catCheck = await tenantQuery(
        req.hotelId,
        'SELECT id FROM categories WHERE hotel_id = $1 AND id = $2 LIMIT 1',
        [data.categoryId]
      );
      if (catCheck.rows.length === 0) {
        return res.status(404).json({ error: 'Category not found for this hotel' });
      }
    }

    let imageUrl = data.imageUrl !== undefined ? data.imageUrl : existing.image_url;
    if (req.file) {
      const uploaded = await uploadImage({
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        originalname: req.file.originalname,
        folder: 'menu',
        hotelId: req.hotelId,
      });
      await deleteImageIfManaged(existing.image_url);
      imageUrl = uploaded;
    }

    const { rows } = await tenantQuery(
      req.hotelId,
      `UPDATE menu_items
       SET category_id = $2,
           name = $3,
           description = $4,
           price = $5,
           image_url = $6,
           is_veg = $7,
           is_available = $8,
           variants = $9::jsonb,
           updated_at = NOW()
       WHERE hotel_id = $1 AND id = $10
       RETURNING *`,
      [
        data.categoryId ?? existing.category_id,
        data.name ?? existing.name,
        data.description ?? existing.description,
        data.price ?? existing.price,
        imageUrl,
        data.isVeg ?? existing.is_veg,
        data.isAvailable ?? existing.is_available,
        JSON.stringify(data.variants ?? existing.variants),
        req.params.id,
      ]
    );

    return res.json({ item: mapMenuItem(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/menu-items/:id/availability
router.patch('/:id/availability', requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'menuItemId');
    const { isAvailable } = z.object({ isAvailable: z.boolean() }).parse(req.body);

    const { rows } = await tenantQuery(
      req.hotelId,
      `UPDATE menu_items
       SET is_available = $2, updated_at = NOW()
       WHERE hotel_id = $1 AND id = $3
       RETURNING *`,
      [isAvailable, req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Menu item not found' });
    }
    return res.json({ item: mapMenuItem(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/menu-items/:id
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'menuItemId');
    const { rows } = await tenantQuery(
      req.hotelId,
      'DELETE FROM menu_items WHERE hotel_id = $1 AND id = $2 RETURNING image_url',
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Menu item not found' });
    }
    await deleteImageIfManaged(rows[0].image_url);
    return res.json({ message: 'Menu item deleted' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;

