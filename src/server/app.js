import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { AppError } from '../db/index.js';
import {
  commitImport,
  exportDirectoryCsv,
  exportWorkbookBuffer,
  previewImport,
  rollbackBatch
} from '../importer/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../../public');

function isAllowedHost(hostHeader) {
  if (!hostHeader) return false;
  const host = String(hostHeader).toLowerCase().split(':')[0];
  return host === 'localhost' || host === '127.0.0.1';
}

function parseImportPayload(req) {
  const headerName = req.headers['x-file-name'];
  if (Buffer.isBuffer(req.body)) {
    const fileName = headerName ? decodeURIComponent(String(headerName)) : 'upload.xlsx';
    const csvSheetName = req.headers['x-source-sheet']
      ? decodeURIComponent(String(req.headers['x-source-sheet']))
      : 'Sheet1';
    const fillBlanksOnly = req.headers['x-fill-blanks'] === 'true';
    return { buffer: req.body, fileName, csvSheetName, fillBlanksOnly };
  }

  if (req.body && typeof req.body === 'object' && req.body.base64) {
    return {
      buffer: Buffer.from(req.body.base64, 'base64'),
      fileName: req.body.fileName || 'upload.xlsx',
      csvSheetName: req.body.csvSheetName || 'Sheet1',
      fillBlanksOnly: Boolean(req.body.fillBlanksOnly)
    };
  }

  throw new AppError(400, 'INVALID_UPLOAD', 'Upload an .xlsx or .csv file', 'file');
}

function validateUploadExtension(fileName) {
  const lower = String(fileName || '').toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
    throw new AppError(400, 'UNSUPPORTED_FILE', 'Only .xlsx and .csv files are supported', 'file');
  }
}

export function createApp(salesDb, options = {}) {
  const app = express();
  const logFile = options.logFile || null;
  const deployedMode = Boolean(
    options.deployedMode ??
    (process.env.VERCEL === '1' || process.env.DEPLOYED_MODE === 'true')
  );
  const allowTunnelHost = Boolean(options.allowTunnelHost || deployedMode);
  const disableImport = Boolean(options.disableImport ?? deployedMode);

  const supabaseUrl = options.supabaseUrl || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = options.supabaseAnonKey || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const supabase = deployedMode && supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } })
    : null;

  app.disable('x-powered-by');

  // Host header guard: localhost / 127.0.0.1 only in local mode
  app.use((req, res, next) => {
    if (!allowTunnelHost && !isAllowedHost(req.headers.host)) {
      return res.status(403).json({
        error: { code: 'FORBIDDEN_HOST', message: 'Host header must be localhost or 127.0.0.1', field: 'host' }
      });
    }
    next();
  });

  // Minimal request logger (never logs contact details or query params)
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (logFile) {
        const line = `${new Date().toISOString()} ${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms\n`;
        fs.appendFile(logFile, line, () => {});
      }
    });
    next();
  });

  const bodyLimit = deployedMode ? '4mb' : '20mb';
  if (!disableImport) {
    app.use('/api/import/preview', express.raw({ type: ['application/octet-stream', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'], limit: bodyLimit }));
    app.use('/api/import/commit', express.raw({ type: ['application/octet-stream', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'], limit: bodyLimit }));
  }
  app.use(express.json({ limit: bodyLimit }));

  const asyncHandler = (fn) => (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

  // Public health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: deployedMode ? 'deployed' : 'local' });
  });

  // Public username -> email resolver for username login (Supabase Auth uses email + password)
  app.post('/api/auth/resolve-username', asyncHandler(async (req, res) => {
    const raw = String(req.body?.username || '').trim().toLowerCase();
    if (!raw || !/^[a-z0-9._-]{3,32}$/.test(raw)) {
      throw new AppError(400, 'INVALID_USERNAME', 'Enter a valid username or email address', 'username');
    }
    if (typeof salesDb.getUserEmailByUsername !== 'function') {
      throw new AppError(400, 'USERNAME_UNSUPPORTED', 'Username login is available in deployed mode only', 'username');
    }
    const email = await salesDb.getUserEmailByUsername(raw);
    if (!email) {
      throw new AppError(404, 'USERNAME_NOT_FOUND', 'No account found with that username', 'username');
    }
    res.json({ email });
  }));

  // Auth middleware for deployed mode (Supabase JWT + user_profiles role)
  const requireAuth = asyncHandler(async (req, res, next) => {
    if (!deployedMode) {
      req.user = { id: 'local', email: 'local@device', display_name: 'Local Admin', role: 'admin' };
      return next();
    }
    if (!supabase) {
      throw new AppError(500, 'AUTH_NOT_CONFIGURED', 'Supabase auth environment variables are missing');
    }
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Sign in required', 'authorization');
    }

    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      throw new AppError(401, 'INVALID_TOKEN', 'Session expired or invalid. Please sign in again.', 'authorization');
    }

    const profile = typeof salesDb.getUserProfile === 'function'
      ? await salesDb.getUserProfile(data.user.id)
      : null;

    req.user = {
      id: data.user.id,
      email: data.user.email,
      username: profile?.username || null,
      display_name: profile?.display_name || data.user.user_metadata?.display_name || data.user.email.split('@')[0],
      role: profile?.role === 'admin' ? 'admin' : 'member'
    };
    next();
  });

  const requireAdmin = (req, _res, next) => {
    if (req.user?.role !== 'admin') {
      return next(new AppError(403, 'FORBIDDEN', 'Admin access is required for this action'));
    }
    next();
  };

  const requireImportEnabled = (_req, _res, next) => {
    if (disableImport) {
      return next(new AppError(403, 'IMPORT_DISABLED', 'Workbook import and rollback are disabled in the deployed web app'));
    }
    next();
  };

  // Current session & role
  app.get('/api/me', requireAuth, (req, res) => {
    res.json({
      mode: deployedMode ? 'deployed' : 'local',
      importEnabled: !disableImport,
      user: req.user
    });
  });

  // Create or update signed-in user's own username
  app.patch('/api/me/username', requireAuth, asyncHandler(async (req, res) => {
    if (typeof salesDb.setUsername !== 'function') {
      return res.json({ user: { ...req.user, username: String(req.body?.username || '').trim().toLowerCase() || null } });
    }
    const updated = await salesDb.setUsername(req.user.id, req.body?.username);
    res.json({ user: { ...req.user, username: updated.username } });
  }));

  // All data endpoints require authentication in deployed mode
  app.use('/api', requireAuth);

  // Read routes (admin + member)
  app.get('/api/search', asyncHandler(async (req, res) => {
    const { q = '', limit = 25, offset = 0 } = req.query;
    res.json(await salesDb.searchCompanies({ q, limit, offset }));
  }));

  app.get('/api/companies/:id', asyncHandler(async (req, res) => {
    res.json(await salesDb.getCompanyDrawer(req.params.id));
  }));

  app.get('/api/contacts', asyncHandler(async (req, res) => {
    res.json(await salesDb.listContacts(req.query));
  }));

  app.get('/api/contacts/:id', asyncHandler(async (req, res) => {
    res.json(await salesDb.getContact(req.params.id));
  }));

  app.get('/api/kpis', asyncHandler(async (_req, res) => {
    res.json(await salesDb.getKpis());
  }));

  app.get('/api/analytics/summary', asyncHandler(async (_req, res) => {
    res.json(await salesDb.getAnalyticsSummary());
  }));

  app.get('/api/lookups', asyncHandler(async (_req, res) => {
    res.json(await salesDb.getLookups());
  }));

  // Interaction logging: BOTH admin and member can log calls / update timestamp
  app.post('/api/contacts/:id/interactions', asyncHandler(async (req, res) => {
    const body = { ...(req.body || {}) };
    if (deployedMode) {
      // Attribute timestamp updates to the signed-in user
      body.handled_by = req.user.display_name || body.handled_by;
    }
    res.status(201).json(await salesDb.logInteraction(req.params.id, body));
  }));

  // Admin-only mutation routes
  app.post('/api/contacts', requireAdmin, asyncHandler(async (req, res) => {
    const created = await salesDb.createContact(req.body || {});
    res.status(201).json(created);
  }));

  app.patch('/api/contacts/:id', requireAdmin, asyncHandler(async (req, res) => {
    res.json(await salesDb.updateContact(req.params.id, req.body || {}));
  }));

  app.delete('/api/contacts/:id', requireAdmin, asyncHandler(async (req, res) => {
    res.json(await salesDb.deleteContact(req.params.id));
  }));

  app.post('/api/contacts/:id/phones', requireAdmin, asyncHandler(async (req, res) => {
    const phone = req.body?.phone_number ?? req.body?.phone ?? '';
    res.status(201).json(await salesDb.addPhone(req.params.id, phone));
  }));

  app.patch('/api/phones/:id', requireAdmin, asyncHandler(async (req, res) => {
    res.json(await salesDb.updatePhone(req.params.id, req.body || {}));
  }));

  app.delete('/api/phones/:id', requireAdmin, asyncHandler(async (req, res) => {
    res.json(await salesDb.deletePhone(req.params.id));
  }));

  app.delete('/api/interactions/:id', requireAdmin, asyncHandler(async (req, res) => {
    res.json(await salesDb.deleteInteraction(req.params.id));
  }));

  app.post('/api/contacts/:id/notes', requireAdmin, asyncHandler(async (req, res) => {
    const body = { ...(req.body || {}) };
    if (deployedMode && !body.created_by) body.created_by = req.user.display_name;
    res.status(201).json(await salesDb.addNote(req.params.id, body));
  }));

  app.patch('/api/notes/:id', requireAdmin, asyncHandler(async (req, res) => {
    res.json(await salesDb.updateNote(req.params.id, req.body || {}));
  }));

  // Import & rollback (disabled on deployed web app)
  app.post('/api/import/preview', requireImportEnabled, requireAdmin, asyncHandler(async (req, res) => {
    const { buffer, fileName, csvSheetName } = parseImportPayload(req);
    validateUploadExtension(fileName);
    const report = await previewImport(salesDb, buffer, { fileName, csvSheetName });
    res.json(report);
  }));

  app.post('/api/import/commit', requireImportEnabled, requireAdmin, asyncHandler(async (req, res) => {
    const { buffer, fileName, csvSheetName, fillBlanksOnly } = parseImportPayload(req);
    validateUploadExtension(fileName);
    const result = await commitImport(salesDb, buffer, { fileName, csvSheetName, fillBlanksOnly });
    res.status(201).json(result);
  }));

  app.get('/api/import/batches', requireImportEnabled, requireAdmin, asyncHandler(async (_req, res) => {
    res.json({ batches: await salesDb.listImportBatches() });
  }));

  app.post('/api/import/:batchId/rollback', requireImportEnabled, requireAdmin, asyncHandler(async (req, res) => {
    res.json(await rollbackBatch(salesDb, req.params.batchId));
  }));

  // Exports (admin only)
  app.get('/api/export/workbook', requireAdmin, asyncHandler(async (_req, res) => {
    const buffer = await exportWorkbookBuffer(salesDb);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Sales_Database_Export.xlsx"');
    res.send(buffer);
  }));

  app.get('/api/export/directory.csv', requireAdmin, asyncHandler(async (req, res) => {
    const csv = await exportDirectoryCsv(salesDb, req.query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Sales_Directory_Export.csv"');
    res.send(csv);
  }));

  // Static frontend (only for local Express server; Vercel serves public/ directly)
  if (!process.env.VERCEL && fs.existsSync(PUBLIC_DIR)) {
    app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets'), {
      maxAge: '365d',
      immutable: true
    }));
    app.use(express.static(PUBLIC_DIR));
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({
        error: { code: err.code, message: err.message, field: err.field }
      });
    }
    if (err.type === 'entity.too.large') {
      return res.status(400).json({
        error: { code: 'FILE_TOO_LARGE', message: `Upload exceeds the ${bodyLimit} limit`, field: 'file' }
      });
    }
    if (logFile) {
      fs.appendFile(logFile, `${new Date().toISOString()} ERROR ${err.message}\n`, () => {});
    }
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error', field: null }
    });
  });

  return app;
}
