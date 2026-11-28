CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS hotels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  address VARCHAR(300) NOT NULL DEFAULT '',
  logo TEXT NOT NULL DEFAULT '',
  contact_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  ordering_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE hotels ADD COLUMN IF NOT EXISTS ordering_enabled BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_hotels_status ON hotels (status);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id UUID REFERENCES hotels(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('superadmin', 'admin', 'staff')),
  staff_type VARCHAR(20) NOT NULL DEFAULT 'kitchen_waiter',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_user_hotel_role CHECK (
    (role = 'superadmin' AND hotel_id IS NULL) OR
    (role IN ('admin', 'staff') AND hotel_id IS NOT NULL)
  ),
  CONSTRAINT chk_user_staff_type CHECK (
    staff_type IN ('kitchen', 'waiter', 'kitchen_waiter', 'manager')
  )
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_type VARCHAR(20) NOT NULL DEFAULT 'kitchen_waiter';
ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_user_staff_type;
ALTER TABLE users ADD CONSTRAINT chk_user_staff_type
  CHECK (staff_type IN ('kitchen', 'waiter', 'kitchen_waiter', 'manager'));

CREATE INDEX IF NOT EXISTS idx_users_hotel_id ON users (hotel_id);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_categories_hotel_sort ON categories (hotel_id, sort_order);

CREATE TABLE IF NOT EXISTS menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
  image_url TEXT NOT NULL DEFAULT '',
  is_veg BOOLEAN NOT NULL DEFAULT TRUE,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  variants JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_menu_items_hotel_category ON menu_items (hotel_id, category_id);

CREATE TABLE IF NOT EXISTS tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  label VARCHAR(60) NOT NULL,
  qr_code_url TEXT NOT NULL,
  qr_image_path TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hotel_id, label)
);

CREATE INDEX IF NOT EXISTS idx_tables_hotel_id ON tables (hotel_id);

CREATE TABLE IF NOT EXISTS table_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  table_label VARCHAR(60) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'bill_requested', 'closed')),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  bill_requested_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  subtotal NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  tax_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  final_total NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (final_total >= 0),
  payment_method VARCHAR(20)
    CHECK (payment_method IS NULL OR payment_method IN ('cash', 'card', 'upi', 'other')),
  paid_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_table_sessions_open_table
  ON table_sessions (hotel_id, table_id)
  WHERE status IN ('active', 'bill_requested');
CREATE INDEX IF NOT EXISTS idx_table_sessions_hotel_status
  ON table_sessions (hotel_id, status, opened_at DESC);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  session_id UUID REFERENCES table_sessions(id) ON DELETE SET NULL,
  table_label VARCHAR(60) NOT NULL,
  order_number VARCHAR(40) NOT NULL,
  items JSONB NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Placed'
    CHECK (status IN ('Placed', 'Preparing', 'Served', 'Completed')),
  total_amount NUMERIC(10, 2) NOT NULL CHECK (total_amount >= 0),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS session_id UUID REFERENCES table_sessions(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS page_permissions JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS status_history JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_workflow_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_workflow_check
  CHECK (status IN ('Placed', 'Preparing', 'Ready', 'Served', 'Completed', 'Cancelled'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS allowed_statuses JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_orders_hotel_created ON orders (hotel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_hotel_status ON orders (hotel_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_hotel_session ON orders (hotel_id, session_id);

CREATE TABLE IF NOT EXISTS role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  staff_type VARCHAR(20) NOT NULL CHECK (staff_type IN ('kitchen', 'waiter', 'kitchen_waiter', 'manager')),
  page_permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_statuses JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hotel_id, staff_type)
);

CREATE INDEX IF NOT EXISTS idx_role_permissions_hotel ON role_permissions (hotel_id);

