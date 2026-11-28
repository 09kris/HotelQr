# HotelQR — Multi-Tenant QR Code Digital Menu & Ordering System

A multi-tenant SaaS platform for hotels and restaurants built with **Node.js, Express.js, EJS, Tailwind CSS, Socket.io, and Supabase (PostgreSQL)**.

## Architecture & Tech Stack
- **Backend**: Node.js + Express.js (`/server/src`)
- **Database**: Supabase PostgreSQL (`pg` + `server/src/db/schema.sql`)
- **Frontend**: EJS Server-Rendered Templates + Tailwind CSS + Vanilla JS (`/views`, `/public`), plus an Android/iOS Flutter client (`/mobile`)
  1. **Customer Menu & Live Order Status** (`/menu/:hotelId/:tableId`)
  2. **Hotel Admin & Staff Dashboard** (`/admin/login`, `/admin/orders`, `/admin/menu`, `/admin/tables`, etc.)
  3. **Super Admin Platform Console** (`/superadmin/login`, `/superadmin/dashboard`, `/superadmin/hotels`)
- **Auth**: JWT (`superadmin`, `admin`, `staff`)
- **Operational Staff**: Hotel staff accounts use `kitchen`, `waiter`, or `kitchen_waiter` subtypes; status transitions are enforced by subtype.
- **Real-time**: Socket.io (`hotel:<hotelId>` and `order:<orderId>` rooms) with polling fallback
- **QR Codes**: `qrcode` (PNG + DataURL) and `pdfkit` (printable A5 table card PDF)
- **Image Storage**: Cloudinary, Cloudflare R2, or local `/uploads` storage for development
- **Payment Model**: Pay-at-counter only (no payment gateway)

## Multi-Tenancy & Query-Layer Isolation
- Every tenant table (`categories`, `menu_items`, `tables`, `orders`, `users`) has a foreign key `hotel_id`.
- `server/src/utils/tenantRepo.js` (`tenantQuery(hotelId, sql, params)`) verifies `hotelId` is a valid UUID and asserts that the SQL statement scopes by `hotel_id = $1`, throwing `TENANT_SCOPE_VIOLATION` otherwise.
- `server/src/middleware/tenantScope.js` (`requireTenantScope`) rejects `superadmin` tokens on operational hotel routes, rejects mismatched `hotelId` parameters in body/query, and verifies the hotel is `active`.
- Super Admin routes (`/api/admin/*`) expose only hotel contact/status metadata and aggregate counts.

## Setup Instructions

1. **Install dependencies**:
   ```bash
   cd server
   npm install
   ```

2. **Configure environment**:
   Copy `server/.env.example` to `server/.env` and set your Supabase `DATABASE_URL` (remember to percent-encode special characters like `$` -> `%24` and `#` -> `%23` in the password):
   ```env
   PORT=5000
   DATABASE_URL=postgresql://postgres:<PERCENT_ENCODED_PASSWORD>@db.<project-ref>.supabase.co:5432/postgres
   DATABASE_SSL=true
   JWT_SECRET=your-secret-key
   CLIENT_URL=http://localhost:5000
   ```

3. **Seed sample multi-tenant data** (creates Super Admin, 2 active isolated hotels with menus/QR tables/orders, and 1 pending hotel):
   ```bash
   npm --prefix server run seed
   ```

4. **Start the application**:
   ```bash
   npm --prefix server run dev
   ```
   Open `http://localhost:5000` in your browser.

5. **Run isolation tests**:
   ```bash
   npm --prefix server test
   ```

## Flutter Mobile App

The Flutter app in `mobile/` connects to the same deployed API at
`https://hotelqr.onrender.com/api`. It includes hotel admin/staff sign-in,
order management, menu availability and editing, table QR codes, hotel
registration, and a guest menu/order-tracking flow with QR scanning.

Run it with Flutter installed:

```bash
cd mobile
flutter pub get
flutter run
```

The API base URL is defined in `mobile/lib/api/api_client.dart`.

## Deploy to Render

The repository includes `render.yaml` and a root `package.json`, so Render can use:

- **Build command**: `npm install`
- **Start command**: `npm start`
- **Health check**: `/api/health`

Set these environment variables in the Render service:

```env
NODE_ENV=production
DATABASE_URL=postgresql://postgres.project-ref:PASSWORD@pooler-host.supabase.com:6543/postgres
DATABASE_SSL=true
JWT_SECRET=<long-random-secret>
CLIENT_URL=https://hotelqr.onrender.com
CLOUDINARY_CLOUD_NAME=<cloud-name>
CLOUDINARY_API_KEY=<api-key>
CLOUDINARY_API_SECRET=<api-secret>
CLOUDINARY_FOLDER=mkcreation
```

`CLIENT_URL` is the public client base. Table QR codes open
`https://hotelqr.onrender.com/menu/<hotelId>/<tableId>` so the menu can identify
the hotel and table; the root URL alone is not a table scanner link.
When all Cloudinary credentials are configured, image uploads use Cloudinary
first; Cloudflare R2 is the fallback when Cloudinary is not configured. Keep
the API secret in Render's environment settings and never commit it.

Use the Supabase PostgreSQL **pooler** connection string, not a local socket or a local `localhost` URL. Percent-encode passwords containing `$`, `#`, or other URL-reserved characters. Configure Cloudinary or Cloudflare R2 for persistent uploads on Render; its local filesystem is ephemeral.

## Seeded Demo Accounts
- **Super Admin**: `superadmin@hotelqr.io` / `SuperAdmin@123` (`/superadmin/login`)
- **Hotel A (Spice Garden Bistro)**: `admin@spicegarden.in` / `Password@123` (Staff: `staff@spicegarden.in`)
- **Hotel B (Azure Bay Resort)**: `admin@azurebay.in` / `Password@123`
- **Hotel C (Pending Approval)**: `admin@pinecrest.in` / `Password@123`

