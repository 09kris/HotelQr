const PDFDocument = require('pdfkit');

function generateOrderBillPdfBuffer({ hotelName, order }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', margin: 36 });
    const chunks = [];

    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const margin = 36;
    const contentWidth = doc.page.width - margin * 2;
    const amountWidth = 100;
    const bottomLimit = doc.page.height - margin;
    const amountX = margin + contentWidth - amountWidth;

    doc
      .font('Helvetica-Bold')
      .fontSize(17)
      .fillColor('#0F172A')
      .text(hotelName || 'HotelQR', { align: 'center' });
    doc.moveDown(0.35);
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#475569')
      .text('ORDER BILL', { align: 'center', characterSpacing: 1.5 });
    doc.moveDown(1);

    doc
      .moveTo(margin, doc.y)
      .lineTo(doc.page.width - margin, doc.y)
      .strokeColor('#CBD5E1')
      .stroke();
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A');
    doc.text(`Order: ${order.orderNumber}`);
    doc.font('Helvetica').fillColor('#334155');
    doc.text(`Table: ${order.tableLabel}`);
    doc.text(`Date: ${new Date(order.createdAt).toLocaleString('en-IN')}`);
    doc.moveDown(1);

    doc.font('Helvetica-Bold').fillColor('#0F172A');
    const headingY = doc.y;
    doc.text('Item', margin, headingY);
    doc.text('Amount', amountX, headingY, {
      width: amountWidth,
      align: 'right',
    });
    doc.moveDown(0.4);
    doc
      .moveTo(margin, doc.y)
      .lineTo(doc.page.width - margin, doc.y)
      .strokeColor('#E2E8F0')
      .stroke();
    doc.moveDown(0.5);

    const items = Array.isArray(order.items) ? order.items : [];
    for (const item of items) {
      if (doc.y + 42 > bottomLimit) {
        doc.addPage();
      }

      const rowY = doc.y;
      const quantity = Number(item.qty) || 0;
      const unitPrice = Number(item.price) || 0;
      const lineTotal = (unitPrice * quantity).toFixed(2);
      doc
        .font('Helvetica')
        .fontSize(10)
        .fillColor('#0F172A')
        .text(`${quantity} x ${item.name || 'Item'}`, margin, rowY, {
          width: contentWidth - amountWidth - 8,
        });
      doc.text(`INR ${lineTotal}`, amountX, rowY, {
        width: amountWidth,
        align: 'right',
      });

      const variants = Array.isArray(item.selectedVariants)
        ? item.selectedVariants
            .map((variant) => variant.name)
            .filter(Boolean)
            .join(', ')
        : '';
      if (variants) {
        doc
          .fontSize(8)
          .fillColor('#64748B')
          .text(variants, margin + 12, doc.y, {
            width: contentWidth - 12,
          });
      }
      if (item.notes) {
        doc
          .fontSize(8)
          .fillColor('#64748B')
          .text(`Note: ${item.notes}`, margin + 12, doc.y, {
            width: contentWidth - 12,
          });
      }
      doc.moveDown(0.55);
    }

    if (doc.y + 54 > bottomLimit) {
      doc.addPage();
    }
    doc
      .moveTo(margin, doc.y)
      .lineTo(doc.page.width - margin, doc.y)
      .strokeColor('#CBD5E1')
      .stroke();
    doc.moveDown(0.7);
    const totalY = doc.y;
    doc
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor('#047857')
      .text('TOTAL DUE', margin, totalY);
    doc.text(`INR ${Number(order.totalAmount || 0).toFixed(2)}`, amountX, totalY, {
      width: amountWidth,
      align: 'right',
    });
    doc.moveDown(1.2);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#64748B')
      .text('Payment: Pay at counter', { align: 'center' });

    doc.end();
  });
}

function consolidateSessionItems(orders) {
  const itemsByKey = new Map();
  for (const order of orders || []) {
    for (const item of order.items || []) {
      const selectedVariants = (item.selectedVariants || []).map((variant) => ({
        groupName: variant.groupName || '',
        name: variant.name || '',
        priceDelta: Number(variant.priceDelta) || 0,
      }));
      const price = Number(item.price) || 0;
      const notes = (item.notes || '').trim();
      const key = JSON.stringify([
        item.menuItemId || item.name || '',
        item.name || '',
        price,
        selectedVariants,
        notes,
      ]);
      const existing = itemsByKey.get(key);
      if (existing) {
        existing.qty += Number(item.qty) || 0;
      } else {
        itemsByKey.set(key, {
          ...item,
          price,
          qty: Number(item.qty) || 0,
          selectedVariants,
          notes,
        });
      }
    }
  }
  return [...itemsByKey.values()];
}

function generateSessionBillPdfBuffer({ hotelName, session, orders }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', margin: 36 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const margin = 36;
    const width = doc.page.width - margin * 2;
    const amountWidth = 100;
    const amountX = margin + width - amountWidth;

    doc.font('Helvetica-Bold').fontSize(17).fillColor('#0F172A').text(hotelName || 'HotelQR', {
      align: 'center',
    });
    doc.moveDown(0.35);
    doc.font('Helvetica').fontSize(10).fillColor('#475569').text('FINAL RECEIPT', {
      align: 'center',
      characterSpacing: 1.5,
    });
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A');
    doc.text(`Table: ${session.tableLabel}`);
    doc.text(`Receipt: ${session._id}`);
    doc.font('Helvetica').fillColor('#334155').text(`Paid: ${new Date(session.paidAt).toLocaleString('en-IN')}`);
    doc.moveDown(0.8);

    for (const item of consolidateSessionItems(orders)) {
      const rowY = doc.y;
      const amount = (item.price * item.qty).toFixed(2);
      doc.font('Helvetica').fontSize(9).fillColor('#0F172A').text(
        `${item.qty} x ${item.name || 'Item'}`,
        margin,
        rowY,
        { width: width - amountWidth - 8 }
      );
      doc.text(`INR ${amount}`, amountX, rowY, { width: amountWidth, align: 'right' });
      doc.moveDown(0.3);
      if (item.selectedVariants.length) {
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor('#64748B')
          .text(
            item.selectedVariants
              .map((variant) => `${variant.groupName}: ${variant.name}`)
              .join(', '),
            margin + 10,
            doc.y,
            { width: width - 10 }
          );
        doc.moveDown(0.3);
      }
      if (item.notes) {
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor('#64748B')
          .text(`Note: ${item.notes}`, margin + 10, doc.y, { width: width - 10 });
        doc.moveDown(0.3);
      }
    }

    doc.moveDown(0.4);
    doc.moveTo(margin, doc.y).lineTo(doc.page.width - margin, doc.y).strokeColor('#CBD5E1').stroke();
    doc.moveDown(0.6);
    const totals = [
      ['Subtotal', session.subtotal],
      ['Discount', -session.discountAmount],
      [`Tax (${Number(session.taxRate).toFixed(2)}%)`, session.taxAmount],
      ['TOTAL PAID', session.finalTotal],
    ];
    for (const [label, amount] of totals) {
      const rowY = doc.y;
      const isTotal = label === 'TOTAL PAID';
      doc
        .font(isTotal ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(isTotal ? 12 : 10)
        .fillColor(isTotal ? '#047857' : '#334155')
        .text(label, margin, rowY);
      doc.text(`INR ${Number(amount).toFixed(2)}`, amountX, rowY, {
        width: amountWidth,
        align: 'right',
      });
      doc.moveDown(0.55);
    }
    doc.moveDown(0.4);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#64748B')
      .text(`Payment method: ${session.paymentMethod || 'other'}`, { align: 'center' });
    doc.end();
  });
}

module.exports = {
  consolidateSessionItems,
  generateOrderBillPdfBuffer,
  generateSessionBillPdfBuffer,
};
