const { getPool } = require('../config/db');
const { isValidUuid } = require('../utils/validate');

/**
 * Enforces strict tenant (hotelId) isolation on every protected hotel route.
 * - Rejects superadmin tokens on hotel-scoped routes (superadmin sees aggregate platform data only)
 * - Rejects any request attempting to pass a mismatched hotelId in body or query
 * - Verifies the hotel exists and is currently 'active'
 * - Attaches req.hotelId (UUID) and req.tenantFilter(extra) helper
 */
async function requireTenantScope(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (req.user.role === 'superadmin') {
      return res.status(403).json({
        error: 'Super Admin cannot access individual hotel operational data',
      });
    }

    const rawHotelId = req.user.hotelId;
    if (!rawHotelId || !isValidUuid(rawHotelId)) {
      return res.status(403).json({ error: 'Missing valid hotel tenant context' });
    }

    if (req.body && req.body.hotelId && String(req.body.hotelId) !== String(rawHotelId)) {
      return res.status(403).json({ error: 'Cross-tenant hotelId mismatch rejected' });
    }
    if (req.query && req.query.hotelId && String(req.query.hotelId) !== String(rawHotelId)) {
      return res.status(403).json({ error: 'Cross-tenant hotelId mismatch rejected' });
    }

    const { rows } = await getPool().query(
      'SELECT id, name, status FROM hotels WHERE id = $1 LIMIT 1',
      [rawHotelId]
    );
    const hotel = rows[0];
    if (!hotel) {
      return res.status(404).json({ error: 'Hotel account not found' });
    }
    if (hotel.status !== 'active') {
      return res.status(403).json({
        error: `Hotel account is currently ${hotel.status}. Contact platform support.`,
        hotelStatus: hotel.status,
      });
    }

    req.hotelId = hotel.id;
    req.hotel = hotel;
    req.tenantFilter = (extra = {}) => ({ ...extra, hotelId: req.hotelId });
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { requireTenantScope };
