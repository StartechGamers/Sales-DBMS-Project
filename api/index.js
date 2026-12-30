import { SalesPostgresDatabase } from '../src/db/postgres.js';
import { createApp } from '../src/server/app.js';

let cachedApp = null;

function getApp() {
  if (!cachedApp) {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      throw new Error('DATABASE_URL environment variable is not set.');
    }
    const salesDb = new SalesPostgresDatabase(dbUrl);
    cachedApp = createApp(salesDb, {
      deployedMode: true,
      allowTunnelHost: true,
      disableImport: true
    });
  }
  return cachedApp;
}

export default function handler(req, res) {
  const app = getApp();
  return app(req, res);
}
