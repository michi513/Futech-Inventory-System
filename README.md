# FuTECH Inventory System

Internal inventory, deployment, sales, parts, and repair tracking web application for FuTECH digital display screens (`2026.10.16-tracking`).

## Key Features

- **Dashboard:** Live inventory summary across stock, demo units, deployments, repairs, and sales.
- **Units & Screen Tracking:** Serial number generation (`serial_prefix` per model), QR code generation, printable unit labels, location transfers, and full per-unit event history.
- **Sold Screens:** Customer, installation site, and warranty tracking for sold units.
- **Parts Available:** Spare parts stock tracking and management.
- **Repairs / Maintenance:** Warehouse and on-site repair logging, technician assignment, and resolution tracking.
- **Screen Types & Locations:** Configurable models, operating systems, categories, features, and warehouse/branch/client locations.
- **Administration:** Role-based user management, password resets, activity logs, and system settings.

## Tech Stack

- **Backend:** PHP 8.x (PDO)
- **Database:** MySQL / MariaDB
- **Frontend:** Vanilla JavaScript, HTML5, CSS3, self-hosted Bootstrap 5
- **QR Generation:** Project Nayuki `qrcodegen.js` (self-hosted)

## Project Structure

```text
├── api/            # JSON REST API endpoints (auth, units, parts, sales, repairs, etc.)
├── database/       # Fresh install SQL schema and idempotent upgrade migrations
├── includes/       # DB connection, session/CSRF auth checks, serial & tracking helpers
├── public/         # Frontend HTML pages, CSS, JS, and self-hosted vendor assets
├── tools/          # CLI-only administration utilities (create_admin.php)
├── .htaccess       # Root Apache hardening (blocks dotfiles and .example templates)
├── index.html      # Redirects to public/index.html
└── VERSION.txt     # Application name and release tag
```

## Local Setup (XAMPP / Apache)

1. **Clone into your web root** (for example, `C:\xampp\htdocs\Futech-Inventory-System`).
2. **Create the database and import the schema:**
   - Create a MySQL/MariaDB database named `fis_db` (`utf8mb4_general_ci`).
   - Import `database/fresh_install.sql` on a fresh database only.
3. **Configure database credentials (optional for default XAMPP):**
   - Out of the box, `includes/db.php` defaults to `localhost`, `fis_db`, user `root`, and an empty password.
   - For custom or production credentials, either copy `includes/config.local.php.example` to `includes/config.local.php` (gitignored) or set environment variables:
     - `FUTECH_DB_HOST`
     - `FUTECH_DB_NAME`
     - `FUTECH_DB_USER`
     - `FUTECH_DB_PASS`
     - `FUTECH_DB_CHARSET`
     - `FUTECH_DB_TIMEZONE`
4. **Create the initial admin account (CLI only):**
   ```powershell
   $env:FUTECH_ADMIN_PASSWORD="YourStrongPassword123!"
   C:\xampp\php\php.exe tools\create_admin.php "Admin Name" "admin@example.com"
   ```
   *(Password must be at least 12 characters.)*
5. **Open the application:**
   - Visit `http://localhost/Futech-Inventory-System/` in your browser and sign in.

## Upgrading Existing Databases

Back up your existing database first, then run the applicable migration scripts in phpMyAdmin or the MySQL CLI before deploying updated code:

- `database/migration_codes.sql` — Adds `serial_prefix` to `item_models`.
- `database/migration_tracking.sql` — Adds archiving, movement history, `screen_sales`, and `screen_events` tracking tables.

## Security & Licenses

- **Access Control & CSRF:** Protected by session authentication, password hash validation, `X-Futech-CSRF` token checks on write requests, and Apache `Require all denied` rules in `.htaccess`, `database/.htaccess`, `includes/.htaccess`, and `tools/.htaccess`.
- **Setup Endpoints:** `tools/create_admin.php` is restricted to `PHP_SAPI === "cli"`. `public/create_admin.php` returns `410 Gone`.
- **Third-Party Assets:**
  - Bootstrap 5 (`public/vendor/BOOTSTRAP-LICENSE.txt`, MIT License)
  - QR Code Generator (`public/vendor/qrcodegen.js`, Project Nayuki, MIT License)
