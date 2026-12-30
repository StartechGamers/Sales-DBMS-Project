# Vercel + Supabase Deployment for Angsana Sales Desk

## Problem Statement
How might we move Angsana Sales Desk from a single-machine SQLite app to a shared, authenticated Vercel + Supabase web app for a 3–10 person sales team, without breaking the existing Express API, Excel import/export pipeline, or fast local tests?

## Recommended Direction
**Direction A — Express on Vercel Serverless + Supabase Postgres (`pg` via Transaction Pooler) + Supabase Auth**

Wrap the existing Express app ([app.js](file:///d:/Sales-DBMS-Project/src/server/app.js)) in a Vercel serverless entrypoint (`api/[...all].js`) and serve the Vite production build (`public/`) as static assets. Add a Postgres adapter (`src/db/postgres.js`) behind the existing `src/db/` seam using `pg` connected to Supabase's **Transaction Pooler (port 6543)** with a small pool size (`max: 1–3`) to stay safe under serverless cold starts.

Migrate [001_initial.sql](file:///d:/Sales-DBMS-Project/src/db/migrations/001_initial.sql) to Postgres (preserving `CHECK` constraints, indexes, and the two `interactions` triggers that maintain `contact_count` and `last_contacted_at`). Convert route handlers and `src/importer/index.js` to `async/await` while keeping the SQLite driver intact for fast, offline local development and `npm test` (selecting Postgres when `DATABASE_URL` is configured). Replace the localhost-only `Host` check and `localStorage` `"Acting as"` dropdown with real **Supabase Auth** (email/password login, invite-only accounts created in the Supabase Dashboard, JWT verified on every `/api/*` request).

## Key Assumptions to Validate
- [ ] **Supabase Transaction Pooler (`6543`) handles concurrent Vercel cold starts without exhausting connections** — test with `pg` (`max: 2`, `prepare: false` if needed) against a live Supabase project under parallel API requests.
- [ ] **Multi-tab `.xlsx` imports under 4 MB finish comfortably inside Vercel's request body (4.5 MB) and timeout limits** — benchmark a realistic 2,000–4,000 row workbook against `/api/import/preview` and `/api/import/commit`.
- [ ] **Invite-only Supabase Auth covers the team's needs without role-based permissions yet** — confirm whether every sales rep should be able to edit/rollback imports or if rollback should be restricted to admins.
- [ ] **Existing Postgres triggers match SQLite trigger behavior identically** — run the database trigger and import/rollback test cases against Postgres.

## MVP Scope

**In scope**
- Postgres schema migration (`src/db/migrations/001_initial.sql` Postgres equivalent) with `companies`, `import_batches`, `contacts`, `contact_phones`, `interactions`, `contact_notes`, indexes, `CHECK` constraints, and interaction triggers.
- `src/db/postgres.js` async adapter matching the `SalesDatabase` interface, selected automatically when `DATABASE_URL` is set.
- `async/await` updates across `src/server/app.js` and `src/importer/index.js` (keeping SQLite tests passing).
- `api/index.js` (or `api/[...all].js`) Vercel serverless wrapper + `vercel.json` routing `/api/*` to the function and serving `public/` static files.
- Supabase Auth email/password login screen in React + JWT verification middleware protecting every `/api/*` route (with `Host` guard disabled when running on Vercel).
- Real user attribution from the authenticated Supabase user email/name (replacing the `localStorage` `"Acting as"` selector).
- Production upload limit lowered to **4 MB** with a clear error message; file logging (`logs/server.log`) and local `VACUUM INTO` backups disabled on Vercel (relying on Vercel Runtime Logs and Supabase automated backups).

**Out of scope (for MVP)**
- Public signup / self-service password reset flows (accounts managed in Supabase Dashboard).
- Role-based access control (RBAC) separating managers from reps.
- Real-time live-cursor / WebSocket updates between browsers.
- Chunked/Supabase Storage-backed imports for >4 MB workbooks.

## Not Doing (and Why)
- **Not rewriting the backend to `@supabase/supabase-js` + PostgREST** — `searchCompanies` grouping and transactional multi-tab workbook imports/rollbacks are simpler, faster, and safer as real SQL transactions via `pg`.
- **Not removing SQLite** — keeping SQLite for local dev and `npm test` preserves zero-setup testing and the 50k-row performance benchmark.
- **Not enabling public signups** — the app stores customer phone numbers, emails, and internal caution notes; invite-only auth prevents accidental public exposure.
- **Not adding optimistic locking / conflict UI yet** — for a 3–10 person team, start simple and add `updated_at` checks only if simultaneous cell overwrites actually happen.

## Open Questions
1. Should **every** logged-in sales rep be allowed to run **Import** and **Rollback**, or should rollback be restricted to an admin account?
2. Should your local `data/sales.db` (or the real `Sales Database 2026.xlsx`) be migrated into Supabase right after setup via a one-time script or via the browser **Import & Export** tab?
