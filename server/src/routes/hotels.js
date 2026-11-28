const express = require('express');
const { z } = require('zod');
const config = require('../config/env');
const { getPool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireTenantScope } = require('../middleware/tenantScope');
const { upload } = require('../middleware/upload');
const { uploadImage, deleteImageIfManaged } = require('../services/storageService');
const {
  generateTableQrPngBuffer,
  generateTableQrDataUrl,
  generateTableQrPdfBuffer,
} = require('../services/qrService');
const { mapHotel } = require('../utils/tenantRepo');
const { assertValidUuid, parseBoolean } = require('../utils/validate');

const router = express.Router();

router.use(requireAuth, requireTenantScope, requireRole('admin'));

const updateHotelSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  address: z.string().trim().max(300).optional(),
  contactEmail: z.string().trim().email().optional().or(z.literal('')),
  contactPhone: z.string().trim().max(40).optional(),
  contactWebsite: z.string().trim().max(200).optional(),
  logo: z.string().trim().optional(),
  orderingEnabled: z.boolean().optional(),
});

// GET /api/hotels/:id (own hotel only)
router.get('/:id', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'hotelId');
    if (String(req.params.id) !== String(req.hotelId)) {
      return res.status(403).json({ error: 'Access denied to another hotel profile' });
    }
    const { rows } = await getPool().query('SELECT * FROM hotels WHERE id = $1 LIMIT 1', [
      req.hotelId,
    ]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Hotel not found' });
    }
    return res.json({ hotel: mapHotel(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// GET /api/hotels/:id/menu-qrcode?format=png|pdf|dataurl — General hotel menu QR (no table needed)
router.get('/:id/menu-qrcode', async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'hotelId');
    if (String(req.params.id) !== String(req.hotelId)) {
      return res.status(403).json({ error: 'Access denied to another hotel profile' });
    }

    const menuUrl = `${config.clientUrl}/menu/${req.hotelId}`;
    const format = String(req.query.format || 'dataurl').toLowerCase();
    const safeName = (req.hotel?.name || 'hotel').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();

    if (format === 'png') {
      const pngBuffer = await generateTableQrPngBuffer(menuUrl);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}-menu-qr.png"`);
      return res.send(pngBuffer);
    }

    if (format === 'pdf') {
      const pdfBuffer = await generateTableQrPdfBuffer({
        hotelName: req.hotel?.name,
        tableLabel: 'Digital Menu',
        qrUrl: menuUrl,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}-menu-qr.pdf"`);
      return res.send(pdfBuffer);
    }

    const dataUrl = await generateTableQrDataUrl(menuUrl);
    return res.json({
      hotelId: req.hotelId,
      qrCodeUrl: menuUrl,
      dataUrl,
    });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/hotels/:id (own hotel only)
router.put('/:id', upload.single('logoFile'), async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'hotelId');
    if (String(req.params.id) !== String(req.hotelId)) {
      return res.status(403).json({ error: 'Access denied to another hotel profile' });
    }

    const body = { ...req.body };
    if (typeof body.contactInfo === 'string') {
      try {
        const parsed = JSON.parse(body.contactInfo);
        body.contactEmail = parsed.email ?? body.contactEmail;
        body.contactPhone = parsed.phone ?? body.contactPhone;
        body.contactWebsite = parsed.website ?? body.contactWebsite;
      } catch {
        // Ignore invalid JSON string
      }
    }
    if (body.orderingEnabled !== undefined) {
      body.orderingEnabled = parseBoolean(body.orderingEnabled, true);
    }

    const data = updateHotelSchema.parse(body);

    const existingRes = await getPool().query('SELECT * FROM hotels WHERE id = $1 LIMIT 1', [
      req.hotelId,
    ]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ error: 'Hotel not found' });
    }

    let logoUrl = data.logo !== undefined ? data.logo : existing.logo;
    if (req.file) {
      const newLogo = await uploadImage({
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        originalname: req.file.originalname,
        folder: 'logos',
        hotelId: req.hotelId,
      });
      await deleteImageIfManaged(existing.logo);
      logoUrl = newLogo;
    }

    const mergedContact = {
      ...(existing.contact_info || {}),
      ...(data.contactEmail !== undefined ? { email: data.contactEmail } : {}),
      ...(data.contactPhone !== undefined ? { phone: data.contactPhone } : {}),
      ...(data.contactWebsite !== undefined ? { website: data.contactWebsite } : {}),
    };

    const { rows } = await getPool().query(
      `UPDATE hotels
       SET name = $1,
           address = $2,
           logo = $3,
           contact_info = $4::jsonb,
           ordering_enabled = $5,
           updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [
        data.name ?? existing.name,
        data.address ?? existing.address,
        logoUrl,
        JSON.stringify(mergedContact),
        data.orderingEnabled ?? existing.ordering_enabled ?? true,
        req.hotelId,
      ]
    );

    return res.json({ hotel: mapHotel(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
