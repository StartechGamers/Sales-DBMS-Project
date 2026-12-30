# Resort Sales DBMS (Phase 1)

Local SQLite (`node:sqlite`) and browser dashboard replacing `Sales Database 2026.xlsx`.

## Requirements

- Node.js **22.13.0 or later** (verified on `v24.13.0`)
- No external database server or frontend build step

## Quick start

```powershell
npm install
npm run seed
npm start
```

Open `http://localhost:3000` in Chrome, Edge, or Firefox. The server binds strictly to `127.0.0.1`.

## Commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start the local server on `http://127.0.0.1:3000` |
| `npm run seed` | Load ~60 synthetic sample contacts across all 5 tabs as a rollbackable batch |
| `npm test` | Run unit, database, import/export round-trip, API, and 50k performance tests |
| `npm run backup` | Create a consistent `VACUUM INTO` snapshot in `backups/` |
| `npm run restore` | Restore `data/sales.db` from the latest snapshot (or pass a filename) |

## Architecture

- `src/db/`: Database seam with `index.js` (`node:sqlite` for local dev & tests) and `postgres.js` (`pg` for Supabase Postgres in deployed mode), plus migrations (`migrations/001_initial.sql`, `001_initial_postgres.sql`).
- `src/cleaning/`: Pure normalization and classification rules (company names, phone splitting, city normalization, `Column2`–`Column4` classification).
- `src/importer/`: Multi-tab `.xlsx` and `.csv` preview, commit, batch rollback (local mode), workbook export, and directory CSV export.
- `src/server/`: Express JSON API (`/api/*`) with localhost-only Host guard in local mode and Supabase Auth JWT + Admin/Member RBAC in deployed mode.
- `api/index.js` & `vercel.json`: Vercel serverless wrapper serving `/api/*` and the Vite build in `public/`.
- `client/`: React 19 + Vite frontend (`framed-sheet` design system) built into `public/` via `npm run build`.

See [ADR-002](docs/adr/ADR-002-vercel-supabase.md) for the Vercel + Supabase deployment architecture.
