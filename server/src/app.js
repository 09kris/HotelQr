const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { LOCAL_UPLOADS_DIR } = require('./services/storageService');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const viewsRoutes = require('./routes/views');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const hotelRoutes = require('./routes/hotels');
const staffRoutes = require('./routes/staff');
const { router: rolePermissionsRoutes } = require('./routes/rolePermissions');
const categoryRoutes = require('./routes/categories');
const menuItemRoutes = require('./routes/menuItems');
const tableRoutes = require('./routes/tables');
const publicRoutes = require('./routes/public');
const orderRoutes = require('./routes/orders');

function createApp() {
  const app = express();

  // Configure EJS view engine & frontend static directory
  app.set('view engine', 'ejs');
  app.set('views', path.resolve(__dirname, '../../views'));

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', limiter);

  // Static frontend assets (/public) & local image/QR uploads
  app.use('/public', express.static(path.resolve(__dirname, '../../public')));
  app.use('/uploads', express.static(LOCAL_UPLOADS_DIR));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'hotelqr-api', db: 'postgresql', frontend: 'ejs' });
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/hotels', hotelRoutes);
  app.use('/api/staff', staffRoutes);
  app.use('/api/role-permissions', rolePermissionsRoutes);
  app.use('/api/categories', categoryRoutes);
  app.use('/api/menu-items', menuItemRoutes);
  app.use('/api/tables', tableRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/orders', orderRoutes);

  // EJS Page Routes
  app.use('/', viewsRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
