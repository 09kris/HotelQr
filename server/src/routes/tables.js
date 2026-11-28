const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const { requireAuth, requireRole } = require('../middleware/auth');
const { requireTenantScope } = require('../middleware/tenantScope');
const { tenantQuery, mapTable } = require('../utils/tenantRepo');
const { assertValidUuid } = require('../utils/validate');
const {
  buildTableMenuUrl,
  generateTableQrPngBuffer,
  generateTableQrDataUrl,
  saveTableQrImage,
  generateTableQrPdfBuffer,
} = require('../services/qrService');
const { deleteImageIfManaged } = require('../services/storageService');

const router = express.Router();

async function syncTableQrUrl(hotelId, row) {
  const qrCodeUrl = buildTableMenuUrl(hotelId, row.id);
  if (row.qr_code_url === qrCodeUrl) return mapTable(row);

  const qrImagePath = await saveTableQrImage(hotelId, row.id, qrCodeUrl);
  const { rows } = await tenantQuery(
    hotelId,
    `UPDATE tables
     SET qr_code_url = $2, qr_image_path = $3, updated_at = NOW()
     WHERE hotel_id = $1 AND id = $4
     RETURNING *`,
    [qrCodeUrl, qrImagePath, row.id]
  );
  return rows[0] ? mapTable(rows[0]) : null;
}

router.use(requireAuth, requireTenantScope);

const createTableSchema = z.object({
  label: z.string().trim().min(1).max(60),
});

// GET /api/tables
router.get('/', requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    const { rows } = await tenantQuery(
      req.hotelId,
      'SELECT * FROM tables WHERE hotel_id = $1 ORDER BY created_at ASC'
    );
    const tables = (await Promise.all(rows.map((row) => syncTableQrUrl(req.hotelId, row)))).filter(
      Boolean
    );
    return res.json({ tables });
  } catch (err) {
    return next(err);
  }
});

// POST /api/tables — auto-generates unique QR URL & PNG
router.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    const { label } = createTableSchema.parse(req.body);
    const tableId = crypto.randomUUID();
    const qrCodeUrl = buildTableMenuUrl(req.hotelId, tableId);
    const qrImagePath = await saveTableQrImage(req.hotelId, tableId, qrCodeUrl);

    const { rows } = await tenantQuery(
      req.hotelId,
      `INSERT INTO tables (hotel_id, id, label, qr_code_url, qr_image_path)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [tableId, label, qrCodeUrl, qrImagePath]
    );

    return res.status(201).json({ table: mapTable(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

// GET /api/tables/:id/qrcode?format=png|pdf|dataurl
router.get('/:id/qrcode', requireRole('admin', 'staff'), async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'tableId');
    const { rows } = await tenantQuery(
      req.hotelId,
      'SELECT * FROM tables WHERE hotel_id = $1 AND id = $2 LIMIT 1',
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Table not found' });
    }

    const table = await syncTableQrUrl(req.hotelId, rows[0]);
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }
    const format = String(req.query.format || 'dataurl').toLowerCase();
    const safeFilename = table.label.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();

    if (format === 'png') {
      const pngBuffer = await generateTableQrPngBuffer(table.qrCodeUrl);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-qr.png"`);
      return res.send(pngBuffer);
    }

    if (format === 'pdf') {
      const pdfBuffer = await generateTableQrPdfBuffer({
        hotelName: req.hotel?.name,
        tableLabel: table.label,
        qrUrl: table.qrCodeUrl,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}-qr.pdf"`);
      return res.send(pdfBuffer);
    }

    const dataUrl = await generateTableQrDataUrl(table.qrCodeUrl);
    return res.json({
      tableId: table.id,
      label: table.label,
      qrCodeUrl: table.qrCodeUrl,
      qrImagePath: table.qrImagePath,
      dataUrl,
    });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/tables/:id
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    assertValidUuid(req.params.id, 'tableId');
    const { rows } = await tenantQuery(
      req.hotelId,
      'DELETE FROM tables WHERE hotel_id = $1 AND id = $2 RETURNING qr_image_path',
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Table not found' });
    }
    await deleteImageIfManaged(rows[0].qr_image_path);
    return res.json({ message: 'Table deleted' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;

