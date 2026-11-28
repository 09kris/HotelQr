const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const config = require('./config/env');
const { connectDB, getPool, closeDB } = require('./config/db');
const { buildTableMenuUrl, saveTableQrImage } = require('./services/qrService');

async function seed() {
  await connectDB();
  const pool = getPool();

  console.log('Connected to PostgreSQL. Seeding HotelQR multi-tenant platform...');

  // Clear existing data safely for clean repeatable seeding
  await pool.query(
    'TRUNCATE TABLE orders, tables, menu_items, categories, users, hotels RESTART IDENTITY CASCADE'
  );

  // 1. Platform Super Admin
  const superHash = await bcrypt.hash(config.seedSuperAdmin.password, 10);
  await pool.query(
    `INSERT INTO users (hotel_id, name, email, password_hash, role, is_active)
     VALUES (NULL, 'Platform Owner', $1, $2, 'superadmin', TRUE)`,
    [config.seedSuperAdmin.email.toLowerCase(), superHash]
  );

  // 2. Hotel A: Spice Garden Bistro (Active)
  const hotelARes = await pool.query(
    `INSERT INTO hotels (name, address, logo, contact_info, status)
     VALUES ($1, $2, $3, $4::jsonb, 'active')
     RETURNING *`,
    [
      'Spice Garden Bistro',
      '42 MG Road, Indiranagar, Bengaluru 560038',
      '',
      JSON.stringify({
        email: 'hello@spicegarden.in',
        phone: '+91 98765 43210',
        website: 'https://spicegarden.in',
      }),
    ]
  );
  const hotelA = hotelARes.rows[0];

  const hotelAHash = await bcrypt.hash('Password@123', 10);
  await pool.query(
    `INSERT INTO users (hotel_id, name, email, password_hash, role, is_active)
     VALUES
       ($1, 'Aarav Mehta', 'admin@spicegarden.in', $2, 'admin', TRUE),
       ($1, 'Riya Sharma', 'staff@spicegarden.in', $2, 'staff', TRUE)`,
    [hotelA.id, hotelAHash]
  );

  const catA = await pool.query(
    `INSERT INTO categories (hotel_id, name, sort_order)
     VALUES
       ($1, 'Starters', 0),
       ($1, 'Main Course', 1),
       ($1, 'Beverages', 2),
       ($1, 'Desserts', 3)
     RETURNING *`,
    [hotelA.id]
  );
  const [aStarters, aMain, aBev, aDesserts] = catA.rows;

  const itemsARes = await pool.query(
    `INSERT INTO menu_items (hotel_id, category_id, name, description, price, is_veg, is_available, variants)
     VALUES
       ($1, $2, 'Paneer Tikka Skewers', 'Char-grilled cottage cheese marinated in saffron yogurt and smoked spices.', 280, TRUE, TRUE, $6::jsonb),
       ($1, $2, 'Murgh Malai Kebab', 'Tender chicken morsels glazed with cream, cardamom, and white pepper.', 340, FALSE, TRUE, $7::jsonb),
       ($1, $3, 'Dal Makhani & Butter Naan', 'Slow-simmered black lentils finished with cultured butter and two tandoori naans.', 390, TRUE, TRUE, $7::jsonb),
       ($1, $3, 'Malabar Prawn Curry', 'Coastal coconut curry with curry leaves, kokum, and steamed red rice.', 520, FALSE, TRUE, $7::jsonb),
       ($1, $4, 'Masala Chai Kulhad', 'Fresh ginger and cardamom spiced Assam tea served hot.', 80, TRUE, TRUE, $6::jsonb),
       ($1, $5, 'Warm Gulab Jamun', 'Cardamom syrup-soaked milk dumplings topped with pistachios.', 150, TRUE, TRUE, '[]'::jsonb)
     RETURNING *`,
    [
      hotelA.id,
      aStarters.id,
      aMain.id,
      aBev.id,
      aDesserts.id,
      JSON.stringify([
        { groupName: 'Size', name: 'Regular', priceDelta: 0 },
        { groupName: 'Size', name: 'Large', priceDelta: 90 },
      ]),
      JSON.stringify([
        { groupName: 'Spice', name: 'Mild', priceDelta: 0 },
        { groupName: 'Spice', name: 'Medium', priceDelta: 0 },
        { groupName: 'Spice', name: 'Fiery', priceDelta: 20 },
      ]),
    ]
  );

  const tableA1Id = crypto.randomUUID();
  const tableA2Id = crypto.randomUUID();
  const tableA1Url = buildTableMenuUrl(hotelA.id, tableA1Id);
  const tableA2Url = buildTableMenuUrl(hotelA.id, tableA2Id);
  const tableA1Img = await saveTableQrImage(hotelA.id, tableA1Id, tableA1Url);
  const tableA2Img = await saveTableQrImage(hotelA.id, tableA2Id, tableA2Url);

  await pool.query(
    `INSERT INTO tables (id, hotel_id, label, qr_code_url, qr_image_path)
     VALUES
       ($1, $2, 'Table 1', $3, $4),
       ($5, $2, 'Table 2', $6, $7)`,
    [tableA1Id, hotelA.id, tableA1Url, tableA1Img, tableA2Id, tableA2Url, tableA2Img]
  );

  await pool.query(
    `INSERT INTO orders (hotel_id, table_id, table_label, order_number, items, status, total_amount)
     VALUES
       ($1, $2, 'Table 1', 'ORD-1001', $3::jsonb, 'Preparing', 670),
       ($1, $4, 'Table 2', 'ORD-1002', $5::jsonb, 'Placed', 360)`,
    [
      hotelA.id,
      tableA1Id,
      JSON.stringify([
        {
          menuItemId: itemsARes.rows[0].id,
          name: 'Paneer Tikka Skewers',
          price: 280,
          qty: 1,
          selectedVariants: [{ groupName: 'Size', name: 'Regular', priceDelta: 0 }],
          notes: 'Extra mint chutney',
        },
        {
          menuItemId: itemsARes.rows[2].id,
          name: 'Dal Makhani & Butter Naan',
          price: 390,
          qty: 1,
          selectedVariants: [{ groupName: 'Spice', name: 'Medium', priceDelta: 0 }],
          notes: '',
        },
      ]),
      tableA2Id,
      JSON.stringify([
        {
          menuItemId: itemsARes.rows[1].id,
          name: 'Murgh Malai Kebab',
          price: 360,
          qty: 1,
          selectedVariants: [{ groupName: 'Spice', name: 'Fiery', priceDelta: 20 }],
          notes: '',
        },
      ]),
    ]
  );

  // 3. Hotel B: Azure Bay Resort (Active — completely isolated tenant)
  const hotelBRes = await pool.query(
    `INSERT INTO hotels (name, address, logo, contact_info, status)
     VALUES ($1, $2, $3, $4::jsonb, 'active')
     RETURNING *`,
    [
      'Azure Bay Resort',
      '18 Beachfront Promenade, Candolim, Goa 403515',
      '',
      JSON.stringify({
        email: 'concierge@azurebay.in',
        phone: '+91 98220 11223',
        website: 'https://azurebay.in',
      }),
    ]
  );
  const hotelB = hotelBRes.rows[0];

  await pool.query(
    `INSERT INTO users (hotel_id, name, email, password_hash, role, is_active)
     VALUES ($1, 'Neha Dsouza', 'admin@azurebay.in', $2, 'admin', TRUE)`,
    [hotelB.id, hotelAHash]
  );

  const catB = await pool.query(
    `INSERT INTO categories (hotel_id, name, sort_order)
     VALUES
       ($1, 'Wood-Fired Pizzas', 0),
       ($1, 'Coolers & Mocktails', 1)
     RETURNING *`,
    [hotelB.id]
  );
  const [bPizza, bDrinks] = catB.rows;

  const itemsBRes = await pool.query(
    `INSERT INTO menu_items (hotel_id, category_id, name, description, price, is_veg, is_available, variants)
     VALUES
       ($1, $2, 'Margherita Classica', 'San Marzano tomatoes, fior di latte mozzarella, and sweet basil.', 450, TRUE, TRUE, $4::jsonb),
       ($1, $2, 'Smoked Peri-Peri Chicken Pizza', 'Charred chicken strips, roasted peppers, and jalapeno crema.', 560, FALSE, TRUE, $4::jsonb),
       ($1, $3, 'Kokum Mint Fizz', 'Refreshing coastal kokum cooler with crushed mint and soda.', 160, TRUE, TRUE, '[]'::jsonb)
     RETURNING *`,
    [
      hotelB.id,
      bPizza.id,
      bDrinks.id,
      JSON.stringify([
        { groupName: 'Size', name: '10 inch', priceDelta: 0 },
        { groupName: 'Size', name: '14 inch', priceDelta: 180 },
      ]),
    ]
  );

  const tableB1Id = crypto.randomUUID();
  const tableB1Url = buildTableMenuUrl(hotelB.id, tableB1Id);
  const tableB1Img = await saveTableQrImage(hotelB.id, tableB1Id, tableB1Url);

  await pool.query(
    `INSERT INTO tables (id, hotel_id, label, qr_code_url, qr_image_path)
     VALUES ($1, $2, 'Room 101', $3, $4)`,
    [tableB1Id, hotelB.id, tableB1Url, tableB1Img]
  );

  await pool.query(
    `INSERT INTO orders (hotel_id, table_id, table_label, order_number, items, status, total_amount)
     VALUES ($1, $2, 'Room 101', 'ORD-2001', $3::jsonb, 'Served', 610)`,
    [
      hotelB.id,
      tableB1Id,
      JSON.stringify([
        {
          menuItemId: itemsBRes.rows[0].id,
          name: 'Margherita Classica',
          price: 450,
          qty: 1,
          selectedVariants: [{ groupName: 'Size', name: '10 inch', priceDelta: 0 }],
          notes: 'Thin crust',
        },
        {
          menuItemId: itemsBRes.rows[2].id,
          name: 'Kokum Mint Fizz',
          price: 160,
          qty: 1,
          selectedVariants: [],
          notes: 'Less ice',
        },
      ]),
    ]
  );

  // 4. Hotel C: Pinecrest Café (Pending approval for Super Admin workflow demo)
  const hotelCRes = await pool.query(
    `INSERT INTO hotels (name, address, logo, contact_info, status)
     VALUES ($1, $2, '', $3::jsonb, 'pending')
     RETURNING *`,
    [
      'Pinecrest Rooftop Cafe',
      '9 Mall Road, Shimla 171001',
      JSON.stringify({ email: 'owner@pinecrest.in', phone: '+91 98160 55443', website: '' }),
    ]
  );
  await pool.query(
    `INSERT INTO users (hotel_id, name, email, password_hash, role, is_active)
     VALUES ($1, 'Kabir Thakur', 'admin@pinecrest.in', $2, 'admin', TRUE)`,
    [hotelCRes.rows[0].id, hotelAHash]
  );

  console.log('\nSeed complete!');
  console.log(`Super Admin: ${config.seedSuperAdmin.email} / ${config.seedSuperAdmin.password}`);
  console.log('Hotel A Admin: admin@spicegarden.in / Password@123 (Staff: staff@spicegarden.in)');
  console.log(`  Customer QR Table 1: ${tableA1Url}`);
  console.log(`  Customer QR Table 2: ${tableA2Url}`);
  console.log('Hotel B Admin: admin@azurebay.in / Password@123');
  console.log(`  Customer QR Room 101: ${tableB1Url}`);
  console.log('Hotel C (Pending): admin@pinecrest.in / Password@123\n');

  await closeDB();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});

