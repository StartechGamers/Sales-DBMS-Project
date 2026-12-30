import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { SalesDatabase } from '../src/db/index.js';
import { createApp } from '../src/server/app.js';

describe('HTTP API endpoints and search behavior', () => {
  let db;
  let server;
  let baseUrl;

  before(async () => {
    db = new SalesDatabase(':memory:');
    db.createContact({
      company_name: 'Amazon',
      city: 'Bangalore',
      full_name: 'Kirti',
      phones: ['9845011223'],
      account_manager: 'Monica',
      first_contacted_by: 'Sarah'
    });
    const rohan = db.createContact({
      company_name: 'Amazon',
      city: 'BANGALORE',
      full_name: 'Rohan',
      phones: ['9845099887'],
      account_manager: 'Monica',
      first_contacted_by: 'Dolly'
    });
    db.addNote(rohan.id, { note_type: 'caution', body: 'Caution: call after 3 PM', is_pinned: true });
    db.createContact({
      company_name: 'Niraamaya',
      city: 'Bangalore',
      full_name: 'Poonam',
      phones: ['9972283708/8045104548'],
      account_manager: 'Kavita'
    });

    const app = createApp(db);
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('returns the full Amazon company group when searching Kirti', async () => {
    const res = await fetch(`${baseUrl}/api/search?q=Kirti`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.totalCompanies, 1);
    assert.equal(body.companies[0].name, 'Amazon');
    assert.equal(body.companies[0].people_count, 2);
    assert.equal(body.companies[0].pinned_notes.length, 1);
  });

  it('lists every company where Monica is account manager', async () => {
    const res = await fetch(`${baseUrl}/api/search?q=Monica`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.totalCompanies, 1);
    assert.equal(body.companies[0].name, 'Amazon');
  });

  it('rejects invalid booking_status with structured 400 error', async () => {
    const res = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company_name: 'Test Co',
        full_name: 'Alice',
        booking_status: 'bogus_status'
      })
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'INVALID_STATUS');
    assert.equal(body.error.field, 'booking_status');
  });

  it('rejects non-localhost Host headers with 403', async () => {
    const addr = server.address();
    const status = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: addr.port,
        path: '/api/kpis',
        headers: { Host: 'evil.example.com' }
      }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 403);
  });

  it('returns reconciled Wave 1 analytics summary across all 8 views', async () => {
    const res = await fetch(`${baseUrl}/api/analytics/summary`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.call_activity));
    assert.equal(body.status_funnel.length, 5);
    const funnelTotal = body.status_funnel.reduce((sum, s) => sum + s.count, 0);
    assert.equal(funnelTotal, 3);
    assert.ok(body.by_city.length >= 1);
    assert.equal(body.by_city[0].city, 'Bangalore');
    assert.ok(Array.isArray(body.by_source_sheet));
    assert.ok(Array.isArray(body.upcoming_followups));
    assert.ok(Array.isArray(body.stale_leads));
    assert.equal(body.stale_leads.length, 3);
    assert.ok(body.by_rep.length >= 2);
    assert.equal(body.data_hygiene.pinned_cautions, 1);
  });
});
