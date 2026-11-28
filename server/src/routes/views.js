const express = require('express');
const router = express.Router();

// Landing hub
router.get('/', (_req, res) => {
  res.render('landing', { title: 'HotelQR — Multi-Tenant QR Menu & Ordering' });
});

// Customer Menu & Live Order Status (public, no auth)
router.get('/menu/:hotelId', (req, res) => {
  res.render('customer/menu', {
    title: 'Digital Menu',
    hotelId: req.params.hotelId,
    tableId: '',
  });
});

router.get('/menu/:hotelId/:tableId', (req, res) => {
  res.render('customer/menu', {
    title: 'Digital Menu',
    hotelId: req.params.hotelId,
    tableId: req.params.tableId,
  });
});

router.get('/menu/:hotelId/:tableId/order/:orderId', (req, res) => {
  res.render('customer/order-status', {
    title: 'Order Status',
    hotelId: req.params.hotelId,
    tableId: req.params.tableId,
    orderId: req.params.orderId,
  });
});

// Hotel Admin & Staff Portal
router.get('/admin', (_req, res) => res.redirect('/admin/orders'));
router.get('/login', (_req, res) =>
  res.render('admin/login', { title: 'Sign In — HotelQR' })
);
router.get(['/admin/login', '/superadmin/login'], (_req, res) =>
  res.redirect('/login')
);
router.get('/admin/register', (_req, res) =>
  res.render('admin/register', { title: 'Register Your Hotel — HotelQR' })
);
router.get('/admin/orders', (_req, res) =>
  res.render('admin/orders', { title: 'Live Orders — Hotel Admin', activePage: 'orders' })
);
router.get('/admin/billing', (_req, res) =>
  res.render('admin/billing', { title: 'Table Billing — Hotel Admin', activePage: 'billing' })
);
router.get('/admin/dashboard', (_req, res) =>
  res.render('admin/dashboard', { title: 'Dashboard — Hotel Admin', activePage: 'dashboard' })
);
router.get('/admin/menu', (_req, res) =>
  res.render('admin/menu', { title: 'Menu Management — Hotel Admin', activePage: 'menu' })
);
router.get('/admin/tables', (_req, res) =>
  res.render('admin/tables', { title: 'Tables & QR Codes — Hotel Admin', activePage: 'tables' })
);
router.get('/admin/history', (_req, res) =>
  res.render('admin/history', { title: 'Order History — Hotel Admin', activePage: 'history' })
);
router.get('/admin/staff', (_req, res) =>
  res.render('admin/staff', { title: 'Staff Management — Hotel Admin', activePage: 'staff' })
);
router.get('/admin/staff/roles', (_req, res) =>
  res.render('admin/staff-roles', { title: 'Role Default Permissions — Hotel Admin', activePage: 'staff' })
);
router.get('/admin/settings', (_req, res) =>
  res.render('admin/settings', { title: 'Hotel Settings — Hotel Admin', activePage: 'settings' })
);

// Super Admin Platform Console
router.get('/superadmin', (_req, res) => res.redirect('/superadmin/dashboard'));
router.get('/superadmin/dashboard', (_req, res) =>
  res.render('superadmin/dashboard', {
    title: 'Platform Stats — Super Admin',
    activePage: 'dashboard',
  })
);
router.get('/superadmin/hotels', (_req, res) =>
  res.render('superadmin/hotels', {
    title: 'Hotels Directory — Super Admin',
    activePage: 'hotels',
  })
);

module.exports = router;

