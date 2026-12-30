# ADR-002: Deployed Mode (Vercel + Supabase Postgres + RBAC)

- **Status**: Accepted (Phase 2)
- **Date**: 2026-12-30
- **Amends**: [ADR-001](ADR-001-stack.md) for hosted team deployments

## Context

The Angsana sales team (3–10 people) needs shared, real-time access from multiple devices without running a local SQLite server. Local development and `npm test` should continue working offline with SQLite.

## Decision

1. **Dual database seam:** Keep `src/db/index.js` (SQLite via `node:sqlite`) for local dev and automated tests. Add `src/db/postgres.js` (`pg` via Supabase Transaction Pooler, port `6543`, `max: 2`) for deployed Vercel serverless execution.
2. **Async API layer:** Route handlers in `src/server/app.js` and export helpers in `src/importer/index.js` `await` database calls so both sync SQLite and async Postgres adapters share one Express app.
3. **Authentication & RBAC:** In deployed mode (`VERCEL=1` or `DEPLOYED_MODE=true`), the localhost `Host` guard is replaced by invite-only Supabase Auth JWT verification (`requireAuth`) and `user_profiles.role`:
   - `admin`: full read/write/delete and export access.
   - `member`: read-only across views, with permission to log calls / update timestamps (`POST /api/contacts/:id/interactions`, attributed to the signed-in user).
4. **No browser import/rollback on Vercel:** Disabled (`403 IMPORT_DISABLED`) in deployed mode to avoid serverless payload/timeout limits; use `src/scripts/migrate-sqlite-to-pg.js` for initial migration.
5. **Frontend build:** React 19 + Vite (`npm run build` → `public/`), routed via `vercel.json` alongside `/api/index.js`.

## Consequences

- `npm test` remains fast and offline using SQLite.
- Customer records on the public URL are protected behind invite-only Supabase Auth and RLS (anon PostgREST access disabled).
- `src/db/postgres.js` mirrors SQLite trigger behavior (`contact_count` and `last_contacted_at`) using PL/pgSQL triggers.
