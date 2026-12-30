import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { apiClient } from '../api/client.js';
import { BOOKING_STATUSES } from '../utils/format.js';

export function ContactModal({ open, initialContact, onClose, onSaved, showToast }) {
  const dialogRef = useRef(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    company_name: '',
    city: '',
    full_name: '',
    designation: '',
    email: '',
    account_manager: '',
    first_contacted_by: '',
    handled_by: '',
    booking_status: 'not_booked',
    source_sheet: 'Sales',
    address: '',
    phones: ['']
  });

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setError('');
      if (initialContact) {
        setForm({
          company_name: initialContact.company_name || '',
          city: initialContact.city || '',
          full_name: initialContact.full_name || '',
          designation: initialContact.designation || '',
          email: initialContact.email || '',
          account_manager: initialContact.account_manager || '',
          first_contacted_by: initialContact.first_contacted_by || '',
          handled_by: initialContact.handled_by || '',
          booking_status: initialContact.booking_status || 'not_booked',
          source_sheet: initialContact.source_sheet || 'Sales',
          address: initialContact.branch_address || initialContact.company_address || '',
          phones: ['']
        });
      } else {
        setForm({
          company_name: '',
          city: '',
          full_name: '',
          designation: '',
          email: '',
          account_manager: '',
          first_contacted_by: '',
          handled_by: '',
          booking_status: 'not_booked',
          source_sheet: 'Sales',
          address: '',
          phones: ['']
        });
      }
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open, initialContact]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    try {
      if (initialContact) {
        await apiClient.updateContact(initialContact.id, form);
        showToast('Contact updated');
      } else {
        await apiClient.createContact({
          ...form,
          phones: form.phones.map((p) => p.trim()).filter(Boolean)
        });
        showToast('Contact saved');
      }
      onClose();
      await onSaved();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      closedby="any"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      aria-labelledby="contact-modal-title"
    >
      <form onSubmit={handleSubmit}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h2 id="contact-modal-title" style={{ margin: 0, fontSize: '1.125rem' }}>
            {initialContact ? 'Edit contact' : 'Add contact'}
          </h2>
          <button type="button" className="btn btn-icon" aria-label="Close modal" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}

        <div className="form-grid">
          <label className="field-label">Company name *
            <input
              required
              autoFocus
              disabled={Boolean(initialContact)}
              value={form.company_name}
              onChange={(e) => setForm({ ...form, company_name: e.target.value })}
              placeholder="e.g. Amazon"
            />
          </label>
          <label className="field-label">City
            <input
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              placeholder="e.g. Bangalore"
            />
          </label>
          <label className="field-label">Contact person
            <input
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              placeholder="e.g. Kirti Sharma"
            />
          </label>
          <label className="field-label">Designation
            <input
              value={form.designation}
              onChange={(e) => setForm({ ...form, designation: e.target.value })}
              placeholder="e.g. Events Lead"
            />
          </label>
          <label className="field-label">Email
            <input
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="kirti.sharma@company.in"
            />
          </label>
          <label className="field-label">Account manager
            <input
              value={form.account_manager}
              onChange={(e) => setForm({ ...form, account_manager: e.target.value })}
              placeholder="Monica, Kavita, Kaushik"
            />
          </label>
          <label className="field-label">First contacted by
            <input
              value={form.first_contacted_by}
              onChange={(e) => setForm({ ...form, first_contacted_by: e.target.value })}
            />
          </label>
          <label className="field-label">Handled by
            <input
              value={form.handled_by}
              onChange={(e) => setForm({ ...form, handled_by: e.target.value })}
            />
          </label>
          <label className="field-label">Booking status
            <select
              value={form.booking_status}
              onChange={(e) => setForm({ ...form, booking_status: e.target.value })}
            >
              {BOOKING_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </label>
          <label className="field-label">Source sheet
            <input
              value={form.source_sheet}
              onChange={(e) => setForm({ ...form, source_sheet: e.target.value })}
            />
          </label>
        </div>

        <label className="field-label" style={{ marginTop: 12 }}>Address
          <input
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            placeholder="Company or branch address"
          />
        </label>

        {!initialContact && (
          <div style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 500 }}>Phone numbers</span>
              <button
                type="button"
                className="btn btn-link btn-sm"
                onClick={() => setForm({ ...form, phones: [...form.phones, ''] })}
              >
                <Plus size={13} /> Add phone
              </button>
            </div>
            {form.phones.map((p, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                <input
                  className="field-input-sm"
                  style={{ flex: 1, height: 36 }}
                  value={p}
                  placeholder="e.g. 9845011223"
                  onChange={(e) => {
                    const next = [...form.phones];
                    next[idx] = e.target.value;
                    setForm({ ...form, phones: next });
                  }}
                />
                {form.phones.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ height: 36 }}
                    aria-label="Remove phone field"
                    onClick={() => setForm({ ...form, phones: form.phones.filter((_, i) => i !== idx) })}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Save contact</button>
        </div>
      </form>
    </dialog>
  );
}
