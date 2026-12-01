# KIN-TECH DISTRIBUTION — Système intégré de gestion (SIG)

MVP ERP server-rendered with Node.js, Express, EJS, Bootstrap 5 and MySQL. All operational pages use persisted MySQL data; writes require a signed-in user, a server-side permission and a CSRF token.

## Run locally with Docker

1. Copy `.env.example` to `.env` and replace the local-only passwords/secrets if needed.
2. Run `docker compose up --build`.
3. Open [http://localhost:3000](http://localhost:3000).

The app waits for MySQL, creates the schema and loads fictitious demo data on startup. To stop it, use `Ctrl+C`; data remains in the `kintech_mysql` volume. `docker compose down -v` removes that demo database.

Demo sign-in: `admin@kintech.demo` / `DemoAccess!2026` (or the value of `SEED_DEMO_PASSWORD`). The seed also creates sales, warehouse and finance accounts with the same demo password. Change demo credentials and use a strong `SESSION_SECRET` before any non-local deployment.

## Useful commands

- `npm install` — install application dependencies.
- `npm run setup` — create/update the schema and idempotently seed the database (requires reachable MySQL).
- `npm run seed` — rerun the idempotent demo seed.
- `npm test` — run pure validation/unit tests.
- `npm run test:integration` — test receipt, delivery, invoice and payment workflows against the configured MySQL database.
- `npm start` — start the web server.

For running scripts on the host, create `.env` from `.env.example`; the default host port for MySQL is `3307`. Docker Compose publishes the web app on port `3000`.

## Modules

Dashboard; clients, suppliers, categories and products; purchasing and transactional stock receptions; quotes, quote acceptance/conversion, customer orders and transactional deliveries; invoices and transactional payments; stock movements/adjustments; reports; user/role administration; and audit history. Roles are permission-mapped in MySQL and checked on the server for every protected route.

The seeded demo workflow is intentionally fictitious and demonstrates a purchase receipt followed by a customer quote, order, delivery, invoice and partial payment. Database quantities and document totals are computed from persisted records, not hard-coded dashboard values.

## Security and operations

Passwords are hashed with bcryptjs. Sessions are stored in MySQL, cookies are HTTP-only and same-site, login attempts are rate-limited, mutations require session-backed CSRF tokens, and SQL values use mysql2 parameter binding. The compose file is intended for local development; use TLS, a strong secret, managed database credentials and secure cookies when deploying.
