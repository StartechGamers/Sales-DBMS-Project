import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpDown, Download, RotateCcw } from 'lucide-react';
import { apiClient } from '../api/client.js';
import { BOOKING_STATUSES, formatShortDate } from '../utils/format.js';
import { StatusBadge } from './StatusBadge.jsx';

const EMPTY_FILTERS = {
  account_manager: '',
  source_sheet: '',
  booking_status: '',
  city: '',
  followup_due: ''
};

export function DirectoryTab({
  query,
  filterIntent,
  lookups,
  refreshVersion,
  isAdmin = true,
  onClearQuery,
  onOpenCompany,
  showToast
}) {
  const [filters, setFilters] = useState(() => ({ ...EMPTY_FILTERS, ...(filterIntent || {}) }));
  const [sort, setSort] = useState('company_name');
  const [dir, setDir] = useState('asc');
  const [offset, setOffset] = useState(0);
  const limit = 25;

  const [searchResults, setSearchResults] = useState({ totalCompanies: 0, companies: [] });
  const [directoryData, setDirectoryData] = useState({ total: 0, contacts: [] });

  useEffect(() => {
    if (!filterIntent) return;
    setFilters({ ...EMPTY_FILTERS, ...filterIntent });
    setOffset(0);
  }, [filterIntent]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      apiClient.searchCompanies(trimmed, 25, 0, { signal: ctrl.signal })
        .then(setSearchResults)
        .catch((err) => {
          if (err.name !== 'AbortError') showToast(err.message);
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query, refreshVersion, showToast]);

  useEffect(() => {
    if (query.trim()) return;
    const ctrl = new AbortController();
    apiClient.listContacts({ ...filters, sort, dir, limit, offset }, { signal: ctrl.signal })
      .then(setDirectoryData)
      .catch((err) => {
        if (err.name !== 'AbortError') showToast(err.message);
      });
    return () => ctrl.abort();
  }, [query, filters, sort, dir, offset, refreshVersion, showToast]);

  const isSearching = query.trim().length > 0;
  const hasFilters = Object.values(filters).some(Boolean);

  const updateFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setOffset(0);
  };

  const toggleSort = (col) => {
    if (sort === col) setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSort(col); setDir('asc'); }
  };

  const sortHeader = (colKey, label, isNum = false) => {
    const ariaSort = sort === colKey ? (dir === 'asc' ? 'ascending' : 'descending') : undefined;
    return (
      <th scope="col" className={isNum ? 'num' : undefined} aria-sort={ariaSort}>
        <button type="button" className="sort-btn" onClick={() => toggleSort(colKey)}>
          <span>{label}</span>
          {sort === colKey && <ArrowUpDown size={12} aria-hidden="true" />}
        </button>
      </th>
    );
  };

  const rangeStart = directoryData.total === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(offset + limit, directoryData.total);

  return (
    <div data-tour="directory">
      <header className="page-header">
        <div>
          <h1 className="page-title">Directory</h1>
          <p className="page-subtitle">
            {isSearching
              ? `${searchResults.totalCompanies} ${searchResults.totalCompanies === 1 ? 'company' : 'companies'} matching "${query.trim()}".`
              : `${directoryData.total.toLocaleString()} ${directoryData.total === 1 ? 'contact' : 'contacts'} in current view.`}
          </p>
        </div>
        <div className="page-actions">
          {isSearching ? (
            <button type="button" className="btn btn-secondary" onClick={onClearQuery}>
              Clear search
            </button>
          ) : isAdmin ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => apiClient.downloadDirectoryCsv(filters).catch((err) => showToast(err.message))}
            >
              <Download size={14} strokeWidth={1.75} aria-hidden="true" />
              Export CSV
            </button>
          ) : null}
        </div>
      </header>

      {isSearching ? (
        searchResults.companies.length === 0 ? (
          <div className="card">
            <p className="muted">No matching companies or contacts found. Try searching by phone number or a shorter name.</p>
          </div>
        ) : (
          <div className="search-list">
            {searchResults.companies.map((comp) => (
              <div
                key={comp.id}
                className="company-card"
                role="button"
                tabIndex={0}
                onClick={() => onOpenCompany(comp.id)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpenCompany(comp.id)}
              >
                <div className="company-card-head">
                  <div>
                    <span className="company-card-title">{comp.name}</span>
                    {comp.city && <span className="muted"> · {comp.city}</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {comp.pinned_notes?.length > 0 && (
                      <span className="caution-pill">
                        <AlertTriangle size={12} aria-hidden="true" /> {comp.pinned_notes.length} pinned
                      </span>
                    )}
                    <StatusBadge status={comp.booking_status} />
                  </div>
                </div>

                <div className="muted" style={{ marginTop: 4 }}>
                  {comp.people_count} {comp.people_count === 1 ? 'person' : 'people'},{' '}
                  {comp.total_contact_count} total calls. First: {comp.first_contacted_by || '-'}. Handling: {comp.handled_by || '-'}.
                </div>

                <div className="chips-row">
                  {comp.contacts.map((c) => (
                    <span key={c.id} className={`person-chip ${c.matched ? 'matched' : ''}`}>
                      {c.full_name || 'Company contact'}
                      {c.phones?.[0] ? ` · ${c.phones[0].phone_number}` : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <>
          <div className="filter-toolbar" aria-label="Directory filters">
            <div className="filter-controls">
              <select
                aria-label="Account manager"
                className="filter-select"
                value={filters.account_manager}
                onChange={(e) => updateFilter('account_manager', e.target.value)}
              >
                <option value="">All managers</option>
                {(lookups?.account_managers || []).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>

              <select
                aria-label="Source sheet"
                className="filter-select"
                value={filters.source_sheet}
                onChange={(e) => updateFilter('source_sheet', e.target.value)}
              >
                <option value="">All sheets</option>
                {(lookups?.source_sheets || []).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>

              <select
                aria-label="Booking status"
                className="filter-select"
                value={filters.booking_status}
                onChange={(e) => updateFilter('booking_status', e.target.value)}
              >
                <option value="">All statuses</option>
                <option value="open">Open inquiries</option>
                {BOOKING_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>

              <select
                aria-label="City"
                className="filter-select"
                value={filters.city}
                onChange={(e) => updateFilter('city', e.target.value)}
              >
                <option value="">All cities</option>
                {(lookups?.cities || []).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <select
                aria-label="Follow-up due"
                className="filter-select"
                value={filters.followup_due}
                onChange={(e) => updateFilter('followup_due', e.target.value)}
              >
                <option value="">Any follow-up</option>
                <option value="overdue">Overdue</option>
                <option value="due">Due today or earlier</option>
              </select>

              {hasFilters && (
                <button
                  type="button"
                  className="btn btn-link"
                  onClick={() => { setFilters(EMPTY_FILTERS); setOffset(0); }}
                >
                  <RotateCcw size={13} aria-hidden="true" /> Reset
                </button>
              )}
            </div>

            <span className="muted num">
              {rangeStart}-{rangeEnd} of {directoryData.total.toLocaleString()}
            </span>
          </div>

          <div tabIndex={0} role="region" aria-label="Contacts directory table" className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {sortHeader('company_name', 'Company')}
                  {sortHeader('full_name', 'Contact')}
                  <th scope="col">Phone</th>
                  {sortHeader('city', 'City')}
                  {sortHeader('account_manager', 'Manager')}
                  {sortHeader('handled_by', 'Handled by')}
                  {sortHeader('contact_count', 'Calls', true)}
                  {sortHeader('booking_status', 'Status')}
                  {sortHeader('last_contacted_at', 'Last contact', true)}
                </tr>
              </thead>
              <tbody>
                {directoryData.contacts.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="muted" style={{ padding: '24px 12px' }}>
                      No contacts match these filters.
                    </td>
                  </tr>
                ) : directoryData.contacts.map((c) => (
                  <tr
                    key={c.id}
                    tabIndex={0}
                    onClick={() => onOpenCompany(c.company_id)}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpenCompany(c.company_id)}
                  >
                    <td className="cell-identity">{c.company_name}</td>
                    <td className="cell-secondary">{c.full_name || '-'}</td>
                    <td className="cell-secondary num">
                      {(c.phones || []).map((p) => p.phone_number).join(', ') || '-'}
                    </td>
                    <td className="cell-secondary hide-mobile">{c.city || '-'}</td>
                    <td className="cell-secondary hide-mobile">{c.account_manager || '-'}</td>
                    <td className="cell-secondary hide-mobile">{c.handled_by || '-'}</td>
                    <td className="num">{c.contact_count ?? 0}</td>
                    <td><StatusBadge status={c.booking_status} /></td>
                    <td className="cell-secondary num hide-mobile">{formatShortDate(c.last_contacted_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination">
            <span className="muted num">
              Page {Math.floor(offset / limit) + 1} of {Math.max(1, Math.ceil(directoryData.total / limit))}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={offset + limit >= directoryData.total}
                onClick={() => setOffset(offset + limit)}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
