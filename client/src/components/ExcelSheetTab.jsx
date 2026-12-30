import React, { useEffect, useState } from 'react';
import { ExternalLink, Plus, X } from 'lucide-react';
import { apiClient } from '../api/client.js';
import { BOOKING_STATUSES } from '../utils/format.js';
import { StatusBadge } from './StatusBadge.jsx';

export function ExcelSheetTab({
  activeSheet,
  onSelectSheet,
  lookups,
  refreshToken,
  isAdmin = true,
  onOpenCompany,
  onDataChanged,
  showToast
}) {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [showInsert, setShowInsert] = useState(false);
  const [insertError, setInsertError] = useState('');
  const [editingCell, setEditingCell] = useState(null);
  const [newRow, setNewRow] = useState({
    company_name: '',
    full_name: '',
    phone: '',
    designation: '',
    email: '',
    city: '',
    account_manager: '',
    booking_status: 'not_booked',
    source_sheet: activeSheet || 'Sales',
    quick_status: ''
  });

  useEffect(() => {
    setNewRow((prev) => ({ ...prev, source_sheet: activeSheet || prev.source_sheet || 'Sales' }));
  }, [activeSheet]);

  useEffect(() => {
    let active = true;
    apiClient.listContacts({
      source_sheet: activeSheet,
      limit: 1000,
      offset: 0,
      sort: 'company_name',
      dir: 'asc'
    }).then((res) => {
      if (active) {
        setRows(res.contacts || []);
        setTotal(res.total || 0);
      }
    }).catch((err) => showToast(err.message));
    return () => { active = false; };
  }, [activeSheet, refreshToken]);

  const sheetTabs = ['', ...(lookups?.source_sheets || [])];

  async function handleInsertSubmit(e) {
    e.preventDefault();
    setInsertError('');
    try {
      await apiClient.createContact({
        company_name: newRow.company_name,
        full_name: newRow.full_name,
        phones: newRow.phone.trim() ? [newRow.phone.trim()] : [],
        designation: newRow.designation,
        email: newRow.email,
        city: newRow.city,
        account_manager: newRow.account_manager,
        booking_status: newRow.booking_status,
        source_sheet: newRow.source_sheet || activeSheet || 'Sales',
        quick_status: newRow.quick_status
      });
      setNewRow({
        company_name: '',
        full_name: '',
        phone: '',
        designation: '',
        email: '',
        city: '',
        account_manager: '',
        booking_status: 'not_booked',
        source_sheet: activeSheet || 'Sales',
        quick_status: ''
      });
      setShowInsert(false);
      showToast('Row inserted into spreadsheet');
      await onDataChanged();
    } catch (err) {
      setInsertError(err.message);
    }
  }

  async function commitCellEdit() {
    if (!editingCell) return;
    const { id, field, value, original } = editingCell;
    setEditingCell(null);
    if (value.trim() === (original || '').trim()) return;
    try {
      await apiClient.updateContact(id, { [field]: value.trim() });
      showToast('Cell saved');
      await onDataChanged();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderEditableCell(row, field) {
    if (!isAdmin) {
      return <td>{row[field] || ''}</td>;
    }
    const isEditing = editingCell && editingCell.id === row.id && editingCell.field === field;
    const display = row[field] || '';
    if (isEditing) {
      return (
        <td>
          <input
            className="cell-input"
            autoFocus
            value={editingCell.value}
            onChange={(e) => setEditingCell({ ...editingCell, value: e.target.value })}
            onBlur={commitCellEdit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); commitCellEdit(); }
              if (e.key === 'Escape') { setEditingCell(null); }
            }}
          />
        </td>
      );
    }
    return (
      <td
        className="editable-cell"
        title="Double-click to edit"
        onDoubleClick={() => setEditingCell({ id: row.id, field, value: display, original: display })}
      >
        {display}
      </td>
    );
  }

  return (
    <div data-tour="excel">
      <header className="page-header">
        <div>
          <h1 className="page-title">Excel Sheet</h1>
          <p className="page-subtitle">
            {total.toLocaleString()} rows in {activeSheet || 'all workbook tabs'}.
            {isAdmin ? ' Double-click any editable cell to update.' : ' Read-only view.'}
          </p>
        </div>
        {isAdmin && (
          <div className="page-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowInsert((v) => !v)}
            >
              {showInsert ? <><X size={14} /> Close</> : <><Plus size={14} /> Insert row</>}
            </button>
          </div>
        )}
      </header>

      <div className="excel-toolbar">
        <div className="sheet-tabs" role="tablist" aria-label="Workbook sheet tabs">
          {sheetTabs.map((sheet) => (
            <button
              key={sheet || 'all'}
              type="button"
              role="tab"
              aria-selected={sheet === activeSheet}
              className="sheet-tab"
              onClick={() => onSelectSheet(sheet)}
            >
              {sheet || 'All tabs'}
            </button>
          ))}
        </div>
      </div>

      {showInsert && (
        <form className="insert-bar" onSubmit={handleInsertSubmit}>
          <div className="insert-grid">
            <input
              required
              autoFocus
              placeholder="Company Name *"
              value={newRow.company_name}
              onChange={(e) => setNewRow({ ...newRow, company_name: e.target.value })}
            />
            <input
              placeholder="Contact person"
              value={newRow.full_name}
              onChange={(e) => setNewRow({ ...newRow, full_name: e.target.value })}
            />
            <input
              placeholder="Contact no."
              value={newRow.phone}
              onChange={(e) => setNewRow({ ...newRow, phone: e.target.value })}
            />
            <input
              placeholder="Designation"
              value={newRow.designation}
              onChange={(e) => setNewRow({ ...newRow, designation: e.target.value })}
            />
            <input
              placeholder="Email ID"
              value={newRow.email}
              onChange={(e) => setNewRow({ ...newRow, email: e.target.value })}
            />
            <input
              placeholder="City"
              value={newRow.city}
              onChange={(e) => setNewRow({ ...newRow, city: e.target.value })}
            />
            <input
              placeholder="A/C manager"
              value={newRow.account_manager}
              onChange={(e) => setNewRow({ ...newRow, account_manager: e.target.value })}
            />
            <select
              aria-label="Booking status"
              value={newRow.booking_status}
              onChange={(e) => setNewRow({ ...newRow, booking_status: e.target.value })}
            >
              {BOOKING_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
            <input
              placeholder="Sheet (Sales/Sarah/...)"
              value={newRow.source_sheet}
              onChange={(e) => setNewRow({ ...newRow, source_sheet: e.target.value })}
            />
            <input
              placeholder="Quick status"
              value={newRow.quick_status}
              onChange={(e) => setNewRow({ ...newRow, quick_status: e.target.value })}
            />
          </div>
          {insertError && <div className="form-error" style={{ marginTop: 10 }}>{insertError}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="submit" className="btn btn-primary btn-sm">Save row</button>
            <button type="button" className="btn btn-link btn-sm" onClick={() => setShowInsert(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div tabIndex={0} role="region" aria-label="Full Excel data table" className="excel-grid-wrap">
        <table className="excel-table">
          <thead>
            <tr>
              <th scope="col" className="col-rownum">#</th>
              <th scope="col">Sl no.</th>
              <th scope="col" className="sticky-col">Company Name</th>
              <th scope="col">Contact person</th>
              <th scope="col">Contact no.</th>
              <th scope="col">Designation</th>
              <th scope="col">Email ID</th>
              <th scope="col">Address</th>
              <th scope="col">City</th>
              <th scope="col">Updated By</th>
              <th scope="col">A/C manager</th>
              <th scope="col">Status</th>
              <th scope="col" className="num">Calls</th>
              <th scope="col">Quick status</th>
              <th scope="col">Sheet</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={16} className="muted" style={{ padding: '20px 12px' }}>
                  No rows in this sheet yet. Click Insert row or upload a workbook.
                </td>
              </tr>
            ) : rows.map((row, idx) => {
              const phones = (row.phones || []).map((p) => p.phone_number).join('/');
              const addr = row.branch_address || row.company_address || '';
              return (
                <tr key={row.id}>
                  <td className="col-rownum">{idx + 1}</td>
                  <td className="mono">{row.legacy_sl_no || row.id}</td>
                  <td className="sticky-col" title={row.company_name}>{row.company_name}</td>
                  {renderEditableCell(row, 'full_name')}
                  <td className="num">{phones}</td>
                  {renderEditableCell(row, 'designation')}
                  {renderEditableCell(row, 'email')}
                  <td title={addr}>{addr}</td>
                  {renderEditableCell(row, 'city')}
                  {renderEditableCell(row, 'updated_by')}
                  {renderEditableCell(row, 'account_manager')}
                  <td><StatusBadge status={row.booking_status} /></td>
                  <td className="num">{row.contact_count ?? 0}</td>
                  {renderEditableCell(row, 'quick_status')}
                  <td>{row.source_sheet || ''}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-link btn-sm"
                      onClick={() => onOpenCompany(row.company_id)}
                      title="Open company drawer"
                    >
                      <ExternalLink size={13} aria-hidden="true" /> Open
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
