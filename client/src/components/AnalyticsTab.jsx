import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { apiClient } from '../api/client.js';
import { STATUS_LABELS, formatShortDate } from '../utils/format.js';
import { StatusBadge } from './StatusBadge.jsx';

const FUNNEL_COLORS = {
  not_booked: 'var(--chart-lost)',
  in_progress: 'var(--chart-1)',
  follow_up_later: 'var(--chart-3)',
  booked: 'var(--positive)',
  lost: 'var(--negative)'
};

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="recharts-tooltip-box">
      {label && <div className="recharts-tooltip-title">{label}</div>}
      {payload.map((entry) => (
        <div key={entry.dataKey || entry.name} className="recharts-tooltip-row">
          <span>{entry.name}</span>
          <strong>
            {typeof entry.value === 'number'
              ? (entry.dataKey === 'booked_rate_pct' ? `${entry.value}%` : entry.value.toLocaleString())
              : entry.value}
          </strong>
        </div>
      ))}
    </div>
  );
}

export default function AnalyticsTab({ refreshVersion, onFilterDirectory, onOpenCompany, showToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    apiClient.getAnalyticsSummary({ signal: ctrl.signal })
      .then((res) => setData(res))
      .catch((err) => {
        if (err.name !== 'AbortError') showToast?.(err.message);
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [refreshVersion, showToast]);

  if (loading && !data) {
    return (
      <div>
        <header className="page-header">
          <div>
            <h1 className="page-title">Analytics</h1>
            <p className="page-subtitle">Loading pipeline analytics…</p>
          </div>
        </header>
      </div>
    );
  }

  if (!data) {
    return (
      <div>
        <header className="page-header">
          <div>
            <h1 className="page-title">Analytics</h1>
            <p className="page-subtitle">Unable to load analytics right now.</p>
          </div>
        </header>
      </div>
    );
  }

  const maxFunnel = Math.max(...(data.status_funnel || []).map((f) => f.count), 1);
  const maxCity = Math.max(...(data.by_city || []).map((c) => c.total_contacts), 1);
  const hygiene = data.data_hygiene || {};

  return (
    <div className="analytics-stack">
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Analytics</h1>
          <p className="page-subtitle">
            Outreach activity, conversion rates, data hygiene, and stale leads from live records.
          </p>
        </div>
      </header>

      {/* Data Hygiene Strip */}
      <section className="hygiene-strip" aria-label="Data hygiene summary">
        <div className="hygiene-cell">
          <span className="hygiene-label">Invalid emails flagged</span>
          <span className={`hygiene-value ${hygiene.invalid_emails > 0 ? 'kpi-meta-negative' : ''}`}>
            {(hygiene.invalid_emails || 0).toLocaleString()}
          </span>
        </div>
        <div className="hygiene-cell">
          <span className="hygiene-label">Cities needing review</span>
          <span className="hygiene-value">
            {(hygiene.cities_needing_review || 0).toLocaleString()}
          </span>
        </div>
        <div className="hygiene-cell">
          <span className="hygiene-label">Pinned cautions</span>
          <span className={`hygiene-value ${hygiene.pinned_cautions > 0 ? 'kpi-meta-negative' : ''}`}>
            {(hygiene.pinned_cautions || 0).toLocaleString()}
          </span>
        </div>
      </section>

      {/* Row 1: Call Activity Over Time + Booking Status Funnel */}
      <div className="analytics-two-col">
        <section className="card" aria-labelledby="call-activity-heading">
          <div className="card-head">
            <h2 id="call-activity-heading" className="card-title">Call activity (last 12 weeks)</h2>
            <span className="card-meta">Weekly touches vs. unique contacts</span>
          </div>
          {data.call_activity.length === 0 ? (
            <div className="chart-empty">No interactions logged in the last 12 weeks.</div>
          ) : (
            <div className="chart-frame">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.call_activity} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" vertical={false} />
                  <XAxis dataKey="week_start" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={{ stroke: 'var(--border)' }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--raised)' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="total_touches" name="Total touches" fill="var(--chart-1)" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="unique_contacts" name="Unique contacts" fill="var(--chart-2)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="card" aria-labelledby="funnel-heading">
          <div className="card-head">
            <h2 id="funnel-heading" className="card-title">Booking status funnel</h2>
            <span className="card-meta">Click any stage to filter directory</span>
          </div>
          <div className="funnel-list">
            {data.status_funnel.map((stage) => {
              const pct = Math.round((stage.count / maxFunnel) * 100);
              return (
                <button
                  key={stage.booking_status}
                  type="button"
                  className="funnel-row"
                  onClick={() => onFilterDirectory({ booking_status: stage.booking_status })}
                >
                  <div className="funnel-row-top">
                    <span>{STATUS_LABELS[stage.booking_status] || stage.booking_status}</span>
                    <span className="num" style={{ fontWeight: 500 }}>{stage.count.toLocaleString()}</span>
                  </div>
                  <div className="funnel-track" aria-hidden="true">
                    <div
                      className="funnel-fill"
                      style={{
                        width: `${stage.count > 0 ? Math.max(pct, 2) : 0}%`,
                        background: FUNNEL_COLORS[stage.booking_status] || 'var(--chart-1)'
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Row 2: Source Sheet Conversion + Rep Activity vs Booked Rate */}
      <div className="analytics-two-col">
        <section className="card" aria-labelledby="sheet-conv-heading">
          <div className="card-head">
            <h2 id="sheet-conv-heading" className="card-title">Source sheet conversion</h2>
            <span className="card-meta">Booked, active, and lost by tab</span>
          </div>
          {data.by_source_sheet.length === 0 ? (
            <div className="chart-empty">No source sheets available.</div>
          ) : (
            <div className="chart-frame">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.by_source_sheet} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" vertical={false} />
                  <XAxis dataKey="source_sheet" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={{ stroke: 'var(--border)' }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--raised)' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="booked" name="Booked" stackId="a" fill="var(--positive)" />
                  <Bar dataKey="active" name="Active" stackId="a" fill="var(--chart-1)" />
                  <Bar dataKey="lost" name="Lost" stackId="a" fill="var(--negative)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="card" aria-labelledby="rep-perf-heading">
          <div className="card-head">
            <h2 id="rep-perf-heading" className="card-title">Rep activity vs. booked rate</h2>
            <span className="card-meta">Touches (bars) and win % (line)</span>
          </div>
          {data.by_rep.length === 0 ? (
            <div className="chart-empty">No account managers assigned yet.</div>
          ) : (
            <div className="chart-frame">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.by_rep} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" vertical={false} />
                  <XAxis dataKey="account_manager" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={{ stroke: 'var(--border)' }} tickLine={false} />
                  <YAxis yAxisId="left" allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="right" orientation="right" unit="%" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--raised)' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar yAxisId="left" dataKey="total_touches" name="Total touches" fill="var(--chart-1)" radius={[3, 3, 0, 0]} />
                  <Line yAxisId="right" type="monotone" dataKey="booked_rate_pct" name="Booked rate" stroke="var(--chart-3)" strokeWidth={2} dot={{ r: 4 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>

      {/* Row 3: City Distribution + Follow-up Agenda */}
      <div className="analytics-two-col">
        <section className="card" aria-labelledby="city-dist-heading">
          <div className="card-head">
            <h2 id="city-dist-heading" className="card-title">City distribution</h2>
            <span className="card-meta">Top 12 markets by contacts</span>
          </div>
          <div className="funnel-list">
            {data.by_city.length === 0 ? (
              <p className="muted">No city data recorded yet.</p>
            ) : data.by_city.map((row) => (
              <button
                key={row.city}
                type="button"
                className="funnel-row"
                onClick={() => onFilterDirectory({ city: row.city === 'Unspecified' ? '' : row.city })}
              >
                <div className="funnel-row-top">
                  <span>
                    {row.city}
                    {row.needs_review > 0 && (
                      <span className="muted" style={{ marginLeft: 6, color: 'var(--warning)' }}>
                        ({row.needs_review} review)
                      </span>
                    )}
                  </span>
                  <span className="muted num">
                    <strong style={{ color: 'var(--text)', fontWeight: 500 }}>{row.total_contacts}</strong> total, {row.booked} booked
                  </span>
                </div>
                <div className="funnel-track" aria-hidden="true">
                  <div
                    className="funnel-fill"
                    style={{
                      width: `${Math.max(Math.round((row.total_contacts / maxCity) * 100), 2)}%`,
                      background: 'var(--chart-2)'
                    }}
                  />
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="card" aria-labelledby="agenda-heading">
          <div className="card-head">
            <h2 id="agenda-heading" className="card-title">Follow-up schedule</h2>
            <span className="card-meta num">{data.upcoming_followups.length} scheduled</span>
          </div>
          {data.upcoming_followups.length === 0 ? (
            <p className="muted">No dated follow-ups currently scheduled.</p>
          ) : (
            <div className="table-wrap">
              <table className="analytics-list-table">
                <thead>
                  <tr>
                    <th scope="col">Company</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="num">Due date</th>
                  </tr>
                </thead>
                <tbody>
                  {data.upcoming_followups.slice(0, 8).map((item) => (
                    <tr key={item.id} onClick={() => onOpenCompany(item.company_id)}>
                      <td>
                        <div style={{ fontWeight: 500 }}>{item.company_name}</div>
                        <div className="muted">{item.full_name || 'Company contact'} · {item.account_manager || 'Unassigned'}</div>
                      </td>
                      <td><StatusBadge status={item.booking_status} /></td>
                      <td className="num mono">{item.due_date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Row 4: Stale Leads Queue */}
      <section className="card" aria-labelledby="stale-heading">
        <div className="card-head">
          <h2 id="stale-heading" className="card-title">Stale leads (30+ days uncontacted)</h2>
          <span className="card-meta num">{data.stale_leads.length} shown</span>
        </div>
        {data.stale_leads.length === 0 ? (
          <p className="muted">No active leads are overdue for outreach.</p>
        ) : (
          <div className="table-wrap">
            <table className="analytics-list-table">
              <thead>
                <tr>
                  <th scope="col">Company</th>
                  <th scope="col">Contact</th>
                  <th scope="col">Manager</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Calls</th>
                  <th scope="col" className="num">Last contact</th>
                </tr>
              </thead>
              <tbody>
                {data.stale_leads.slice(0, 12).map((lead) => (
                  <tr key={lead.id} onClick={() => onOpenCompany(lead.company_id)}>
                    <td style={{ fontWeight: 500 }}>{lead.company_name}</td>
                    <td className="cell-secondary">{lead.full_name || '-'}</td>
                    <td className="cell-secondary">{lead.account_manager || 'Unassigned'}</td>
                    <td><StatusBadge status={lead.booking_status} /></td>
                    <td className="num">{lead.contact_count ?? 0}</td>
                    <td className="num mono">{lead.last_contacted_at ? formatShortDate(lead.last_contacted_at) : 'Never'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
