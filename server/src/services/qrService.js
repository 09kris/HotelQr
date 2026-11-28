const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const PDFDocument = require('pdfkit');
const config = require('../config/env');
const { LOCAL_UPLOADS_DIR } = require('./storageService');

function buildTableMenuUrl(hotelId, tableId) {
  return `${config.clientUrl}/menu/${hotelId}/${tableId}`;
}

async function generateTableQrPngBuffer(qrUrl) {
  return QRCode.toBuffer(qrUrl, {
    type: 'png',
    width: 600,
    margin: 2,
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}

async function generateTableQrDataUrl(qrUrl) {
  return QRCode.toDataURL(qrUrl, {
    width: 600,
    margin: 2,
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}

async function saveTableQrImage(hotelId, tableId, qrUrl) {
  const buffer = await generateTableQrPngBuffer(qrUrl);
  const relPath = `hotels/${hotelId}/qrcodes/${tableId}.png`;
  const fullPath = path.join(LOCAL_UPLOADS_DIR, relPath);
  await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.promises.writeFile(fullPath, buffer);
  return `/uploads/${relPath}`;
}

async function generateTableQrPdfBuffer({ hotelName, tableLabel, qrUrl }) {
  const pngBuffer = await generateTableQrPngBuffer(qrUrl);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', margin: 36 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Printable table tent / card layout
    doc.rect(20, 20, doc.page.width - 40, doc.page.height - 40).lineWidth(1.5).stroke('#E2E8F0');

    doc
      .font('Helvetica-Bold')
      .fontSize(20)
      .fillColor('#0F172A')
      .text(hotelName || 'Hotel Digital Menu', { align: 'center' });

    doc.moveDown(0.4);
    doc
      .font('Helvetica')
      .fontSize(12)
      .fillColor('#475569')
      .text('Scan to view menu & place your order', { align: 'center' });

    doc.moveDown(1);
    const qrSize = 220;
    const x = (doc.page.width - qrSize) / 2;
    doc.image(pngBuffer, x, doc.y, { width: qrSize, height: qrSize });
    doc.y += qrSize + 18;

    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor('#059669')
      .text(tableLabel, { align: 'center' });

    doc.moveDown(0.6);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#94A3B8')
      .text(qrUrl, { align: 'center' });

    doc.end();
  });
}

module.exports = {
  buildTableMenuUrl,
  generateTableQrPngBuffer,
  generateTableQrDataUrl,
  saveTableQrImage,
  generateTableQrPdfBuffer,
};

