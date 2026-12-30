import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, UploadCloud } from 'lucide-react';
import { apiClient } from '../api/client.js';
import { StatusBadge } from './StatusBadge.jsx';
import { PipelineChart } from './PipelineChart.jsx';
import { formatShortDate } from '../utils/format.js';

const AVATAR_TONES = [
  { bg: '#e4f2f6', ink: '#0f4654' }, // lagoon
  { bg: '#e6f5ec', ink: '#124e2d' }, // green
  { bg: '#fef3d8', ink: '#6e4904' }, // amber
  { bg: '#fce8e6', ink: '#7a1f1c' }, // muted rose
  { bg: '#ebeff0', ink: '#353a3c' }  // neutral
];

function getInitials(name) {
  return String(name || 'U')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function OverviewTab({
  kpis,
  importEnabled = true,
  isAdmin = true,
  onFilterDirectory,
  onOpenSheet,
  onOpenImport,
  onOpenCompany
}) {
  const [followups, setFollowups] = useState([]);

  useEffect(() => {
    let active = true;
    apiClient.listContacts({
      booking_status: 'follow_up_later',
      limit: 5,
      sort: 'last_contacted_at',
      dir: 'asc'
    })
      .then((res) => {
        if (active) setFollowups(res.contacts || []);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [kpis]);

  if (!kpis) {
    return (
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">Loading workspace metrics…</p>
        </div>
      </div>
    );
  }

  const totalContacts = kpis.total_contacts || 0;
  const bookedRate = totalContacts > 0 ? Math.round(((kpis.booked || 0) / totalContacts) * 100) : 0;
  const sheetCount = kpis.by_source_sheet?.length || 0;
  const overdue = kpis.overdue_follow_ups || 0;

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">
            {kpis.unique_companies.toLocaleString()} companies across {sheetCount} workbook tabs.{' '}
            {kpis.open_inquiries.toLocaleString()} open inquiries
            {overdue > 0 ? `, ${overdue.toLocaleString()} overdue follow-ups need attention.` : '.'}
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onOpenSheet('')}
          >
            <FileSpreadsheet size={15} strokeWidth={1.75} aria-hidden="true" />
            Excel Sheet
          </button>
          {importEnabled ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onOpenImport}
            >
              <UploadCloud size={15} strokeWidth={1.75} aria-hidden="true" />
              Import .xlsx
            </button>
          ) : isAdmin ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => apiClient.downloadWorkbook().catch(() => {})}
            >
              <Download size={15} strokeWidth={1.75} aria-hidden="true" />
              Export .xlsx
            </button>
          ) : null}
        </div>
      </header>

      <div className="overview-grid">
        <div className="overview-main">
          {/* Divided KPI Strip */}
          <div className="kpi-strip" data-tour="kpis" role="region" aria-label="Pipeline summary">
            <button
              type="button"
              className="kpi-cell"
              onClick={() => onFilterDirectory({ booking_status: '' })}
            >
              <span className="kpi-label">Total contacts</span>
              <span className="kpi-value">{totalContacts.toLocaleString()}</span>
              <span className="kpi-meta">All tabs</span>
            </button>

            <button
              type="button"
              className="kpi-cell"
              onClick={() => onFilterDirectory({ booking_status: '' })}
            >
              <span className="kpi-label">Companies</span>
              <span className="kpi-value">{(kpis.unique_companies || 0).toLocaleString()}</span>
              <span className="kpi-meta">Unique</span>
            </button>

            <button
              type="button"
              className="kpi-cell"
              onClick={() => onFilterDirectory({ booking_status: 'booked' })}
            >
              <span className="kpi-label">Booked</span>
              <span className="kpi-value">{(kpis.booked || 0).toLocaleString()}</span>
              <span className="kpi-meta kpi-meta-positive">{bookedRate}% of total</span>
            </button>

            <button
              type="button"
              className="kpi-cell"
              onClick={() => onFilterDirectory({ booking_status: 'open' })}
            >
              <span className="kpi-label">Open inquiries</span>
              <span className="kpi-value">{(kpis.open_inquiries || 0).toLocaleString()}</span>
              <span className="kpi-meta">Active pipeline</span>
            </button>

            <button
              type="button"
              className="kpi-cell"
              onClick={() => onFilterDirectory({ booking_status: 'follow_up_later' })}
            >
              <span className="kpi-label">Follow-ups</span>
              <span className="kpi-value">{(kpis.follow_ups || 0).toLocaleString()}</span>
              <span className={`kpi-meta ${overdue > 0 ? 'kpi-meta-negative' : ''}`}>
                {overdue > 0 ? `${overdue} overdue` : 'None overdue'}
              </span>
            </button>
          </div>

          {/* Pipeline Distribution Chart */}
          <section className="card" aria-labelledby="pipeline-heading">
            <div className="card-head">
              <h2 id="pipeline-heading" className="card-title">Pipeline distribution</h2>
              <span className="card-meta">Select a status to filter directory</span>
            </div>
            <PipelineChart
              kpis={kpis}
              onSelectSegment={(key) => {
                const map = {
                  booked: 'booked',
                  open_inquiries: 'open',
                  follow_ups: 'follow_up_later',
                  lost: 'lost'
                };
                onFilterDirectory({ booking_status: map[key] || '' });
              }}
            />
          </section>

          {/* Account Manager Breakdown */}
          <section className="card" aria-labelledby="managers-heading">
            <div className="card-head">
              <h2 id="managers-heading" className="card-title">Account managers</h2>
              <span className="card-meta">Booked and open share by owner</span>
            </div>
            <div className="mgr-list">
              {(kpis.by_account_manager || []).map((m, idx) => {
                const total = Math.max(m.total || 0, 1);
                const bookedPct = Math.round(((m.booked || 0) / total) * 100);
                const openPct = Math.round(((m.open || 0) / total) * 100);
                const tone = AVATAR_TONES[idx % AVATAR_TONES.length];
                return (
                  <button
                    key={m.account_manager}
                    type="button"
                    className="mgr-row"
                    onClick={() => onFilterDirectory({
                      account_manager: m.account_manager === 'Unassigned' ? '' : m.account_manager
                    })}
                  >
                    <div className="mgr-row-top">
                      <span className="mgr-name-wrap">
                        <span
                          className="avatar-initials"
                          style={{ background: tone.bg, color: tone.ink }}
                          aria-hidden="true"
                        >
                          {getInitials(m.account_manager)}
                        </span>
                        <span>{m.account_manager}</span>
                      </span>
                      <span className="mgr-stats">
                        <strong>{m.booked}</strong> booked, {m.open} open of {m.total} ({bookedPct}%)
                      </span>
                    </div>
                    <div className="bar-track" aria-hidden="true">
                      <div className="bar-booked" style={{ width: `${bookedPct}%` }} />
                      <div className="bar-open" style={{ width: `${openPct}%` }} />
                    </div>
                  </button>
                );
              })}
              {(!kpis.by_account_manager || kpis.by_account_manager.length === 0) && (
                <p className="muted">No account managers assigned yet.</p>
              )}
            </div>
          </section>
        </div>

        {/* Right Rail */}
        <aside className="overview-rail" aria-label="Follow-up queue and workbook tabs">
          <section className="rail-section" aria-labelledby="followup-rail-heading">
            <div className="rail-head">
              <h2 id="followup-rail-heading" className="rail-title">Follow-up queue</h2>
              <span className="card-meta num">{(kpis.follow_ups || 0).toLocaleString()} total</span>
            </div>
            <div className="rail-card">
              <div className="rail-list">
                {followups.length === 0 ? (
                  <div style={{ padding: '16px' }}>
                    <p className="muted">No contacts currently marked Follow-up later.</p>
                  </div>
                ) : followups.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="rail-row"
                    onClick={() => onOpenCompany(c.company_id)}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div className="rail-row-primary">{c.company_name}</div>
                      <div className="rail-row-secondary">
                        {c.full_name || 'Company contact'} · {c.account_manager || 'Unassigned'}
                      </div>
                    </div>
                    <div className="rail-row-right">
                      <StatusBadge status={c.booking_status} />
                      <span className="muted num">Due {formatShortDate(c.next_followup_at)}</span>
                    </div>
                  </button>
                ))}
              </div>
              {followups.length > 0 && (
                <button
                  type="button"
                  className="rail-footer-btn"
                  onClick={() => onFilterDirectory({ booking_status: 'follow_up_later' })}
                >
                  View all follow-ups
                </button>
              )}
            </div>
          </section>

          <section className="rail-section" aria-labelledby="sheets-rail-heading">
            <div className="rail-head">
              <h2 id="sheets-rail-heading" className="rail-title">Workbook tabs</h2>
              <span className="card-meta num">{sheetCount} sheets</span>
            </div>
            <div className="rail-card">
              <div className="rail-list">
                {(kpis.by_source_sheet || []).map((s) => (
                  <button
                    key={s.source_sheet}
                    type="button"
                    className="sheet-list-row"
                    onClick={() => onOpenSheet(s.source_sheet === 'Direct' ? '' : s.source_sheet)}
                  >
                    <span className="sheet-list-name">{s.source_sheet}</span>
                    <span className="muted num">{s.total} rows</span>
                    <span className="num" style={{ fontWeight: 500, fontSize: '0.8125rem' }}>
                      {s.booked} booked
                    </span>
                  </button>
                ))}
                {sheetCount === 0 && (
                  <div style={{ padding: '16px' }}>
                    <p className="muted">No workbook tabs imported yet.</p>
                  </div>
                )}
              </div>
              <button
                type="button"
                className="rail-footer-btn"
                onClick={() => onOpenSheet('')}
              >
                Open Excel view
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
