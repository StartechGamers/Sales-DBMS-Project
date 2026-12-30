import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Phone, PhoneCall, Pin, Trash2, Edit3, X } from 'lucide-react';
import { apiClient } from '../api/client.js';
import { StatusBadge } from './StatusBadge.jsx';

export function CompanyDrawer({
  companyId,
  currentUser,
  isAdmin = true,
  onUserUsed,
  onClose,
  onEditContact,
  onDataChanged,
  showToast
}) {
  const [data, setData] = useState(null);
  const [timelineFilter, setTimelineFilter] = useState('');
  const [activeSlot, setActiveSlot] = useState(null); // { contactId, type: 'log'|'note'|'phone', count }
  const [formState, setFormState] = useState({});
  const drawerRef = useRef(null);

  async function loadDrawer(signal) {
    if (!companyId) return;
    try {
      const res = await apiClient.getCompanyDrawer(companyId, { signal });
      setData(res);
    } catch (err) {
      if (err.name !== 'AbortError') showToast(err.message);
    }
  }

  useEffect(() => {
    setData(null);
    setActiveSlot(null);
    setTimelineFilter('');
    if (!companyId) return;
    const ctrl = new AbortController();
    loadDrawer(ctrl.signal);
    return () => ctrl.abort();
  }, [companyId]);

  useEffect(() => {
    if (!companyId) return;
    const el = drawerRef.current;
    if (el) el.focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key === 'Tab' && el) {
        const focusables = Array.from(
          el.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [companyId, onClose]);

  if (!companyId) return null;

  const cautions = (data?.pinned_notes || []).filter((n) => n.note_type === 'caution');
  const pinnedRemarks = (data?.pinned_notes || []).filter((n) => n.note_type !== 'caution');
  const timelineItems = timelineFilter
    ? (data?.timeline || []).filter((t) => String(t.contact_id) === String(timelineFilter))
    : (data?.timeline || []);

  async function submitSlot(e) {
    e.preventDefault();
    if (!activeSlot) return;
    try {
      if (activeSlot.type === 'log') {
        const handled = (formState.handled_by || '').trim();
        if (handled) onUserUsed(handled);
        await apiClient.logInteraction(activeSlot.contactId, {
          handled_by: handled,
          outcome: formState.outcome,
          summary: formState.summary,
          next_followup_at: formState.next_followup_at || null
        });
        showToast('Interaction logged');
      } else if (activeSlot.type === 'note') {
        await apiClient.addNote(activeSlot.contactId, {
          note_type: formState.note_type || 'caution',
          body: formState.body,
          is_pinned: true,
          created_by: currentUser || null
        });
        showToast(formState.note_type === 'remark' ? 'Remark pinned' : 'Caution pinned');
      } else if (activeSlot.type === 'phone') {
        await apiClient.addPhone(activeSlot.contactId, formState.phone_number);
        showToast('Phone saved');
      }
      setActiveSlot(null);
      setFormState({});
      await Promise.all([loadDrawer(), onDataChanged()]);
    } catch (err) {
      showToast(err.message);
    }
  }

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside
        ref={drawerRef}
        tabIndex={-1}
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={data ? data.company.name : 'Company details'}
      >
        <div className="drawer-header">
          <div>
            <h2>{data ? data.company.name : 'Loading…'}</h2>
            {data && (
              <div className="muted">
                {[data.company.city, data.company.address].filter(Boolean).join(' · ') || 'No address recorded'}
              </div>
            )}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>

        <div className="drawer-body">
          {!data ? (
            <p className="muted">Loading company history…</p>
          ) : (
            <>
              {cautions.length > 0 && (
                <div className="caution-banner">
                  <strong style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                    <AlertTriangle size={15} /> Pinned cautions
                  </strong>
                  {cautions.map((n) => (
                    <div key={n.id}>• {n.body} <span className="muted">({n.contact_name || 'Company'})</span></div>
                  ))}
                </div>
              )}

              {pinnedRemarks.length > 0 && (
                <div className="person-card" style={{ background: 'var(--raised)' }}>
                  <strong>Pinned remarks</strong>
                  {pinnedRemarks.map((n) => <div key={n.id} style={{ fontSize: '0.84rem', marginTop: 4 }}>• {n.body}</div>)}
                </div>
              )}

              <h3 style={{ fontSize: '0.92rem', margin: '8px 0 10px' }}>People ({data.contacts.length})</h3>
              {data.contacts.map((c) => (
                <div key={c.id} className="person-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <strong>{c.full_name || '(Company contact)'}</strong>
                      {c.designation && <span className="muted"> · {c.designation}</span>}
                    </div>
                    <StatusBadge status={c.booking_status} />
                  </div>

                  <div className="muted" style={{ fontSize: '0.81rem', margin: '6px 0' }}>
                    <div>Phones: {c.phones.length ? c.phones.map((p) => p.phone_number).join(', ') : '—'}</div>
                    <div>Email: {c.email || '—'}</div>
                    <div>
                      Manager: {c.account_manager || '—'} · First: {c.first_contacted_by || '—'} ·
                      Handling: {c.handled_by || '—'} · Calls: <strong>{c.contact_count}</strong>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        setActiveSlot({ contactId: c.id, type: 'log', count: c.contact_count });
                        setFormState({ handled_by: currentUser || '', outcome: '', summary: '', next_followup_at: '' });
                      }}
                    >
                      <PhoneCall size={13} strokeWidth={2} /> Log call
                    </button>
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActiveSlot({ contactId: c.id, type: 'note' });
                            setFormState({ note_type: 'caution', body: '' });
                          }}
                        >
                          <Pin size={13} strokeWidth={2} /> Pin note
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActiveSlot({ contactId: c.id, type: 'phone' });
                            setFormState({ phone_number: '' });
                          }}
                        >
                          <Phone size={13} strokeWidth={2} /> Add phone
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onEditContact({ ...c, company_name: data.company.name, city: data.company.city })}
                        >
                          <Edit3 size={13} strokeWidth={2} /> Edit
                        </button>
                      </>
                    )}
                  </div>

                  {activeSlot && activeSlot.contactId === c.id && (
                    <form className="inline-form" onSubmit={submitSlot}>
                      {activeSlot.type === 'log' && (
                        <>
                          <input
                            required
                            placeholder="Handled by (your name)"
                            value={formState.handled_by || ''}
                            onChange={(e) => setFormState({ ...formState, handled_by: e.target.value })}
                          />
                          <input
                            required
                            placeholder="Outcome (e.g. Sent proposal, Not answered)"
                            value={formState.outcome || ''}
                            onChange={(e) => setFormState({ ...formState, outcome: e.target.value })}
                          />
                          <textarea
                            rows={2}
                            placeholder="Summary notes"
                            value={formState.summary || ''}
                            onChange={(e) => setFormState({ ...formState, summary: e.target.value })}
                          />
                          <input
                            type="date"
                            aria-label="Next follow-up date"
                            value={formState.next_followup_at || ''}
                            onChange={(e) => setFormState({ ...formState, next_followup_at: e.target.value })}
                          />
                          <div className="muted">Contact count will become {activeSlot.count + 1}</div>
                        </>
                      )}

                      {activeSlot.type === 'note' && (
                        <>
                          <select
                            value={formState.note_type || 'caution'}
                            onChange={(e) => setFormState({ ...formState, note_type: e.target.value })}
                          >
                            <option value="caution">Caution (pinned red banner)</option>
                            <option value="remark">Remark (pinned)</option>
                          </select>
                          <textarea
                            required
                            rows={2}
                            placeholder="e.g. Caution: do not call before noon"
                            value={formState.body || ''}
                            onChange={(e) => setFormState({ ...formState, body: e.target.value })}
                          />
                        </>
                      )}

                      {activeSlot.type === 'phone' && (
                        <input
                          required
                          placeholder="Phone number (6-15 digits)"
                          value={formState.phone_number || ''}
                          onChange={(e) => setFormState({ ...formState, phone_number: e.target.value })}
                        />
                      )}

                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="submit" className="btn btn-primary btn-sm">
                          {activeSlot.type === 'log' ? 'Log interaction' : activeSlot.type === 'note' ? 'Pin caution' : 'Save phone'}
                        </button>
                        <button type="button" className="btn btn-link btn-sm" onClick={() => setActiveSlot(null)}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ))}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 18 }}>
                <h3 style={{ margin: 0, fontSize: '0.92rem' }}>Timeline ({timelineItems.length})</h3>
                <select
                  aria-label="Filter timeline by person"
                  value={timelineFilter}
                  onChange={(e) => setTimelineFilter(e.target.value)}
                  style={{ fontSize: '0.8rem', padding: '4px 6px', borderRadius: 5, border: '1px solid var(--border)' }}
                >
                  <option value="">All people</option>
                  {data.contacts.map((c) => (
                    <option key={c.id} value={c.id}>{c.full_name || 'Company contact'}</option>
                  ))}
                </select>
              </div>

              <div style={{ marginTop: 10 }}>
                {timelineItems.length === 0 ? (
                  <p className="muted">No interactions logged yet.</p>
                ) : timelineItems.map((t) => (
                  <div key={t.id} className="timeline-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--muted)' }}>
                      <span><strong>{t.contact_name || 'Contact'}</strong> · {t.handled_by || '—'}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {(t.occurred_at || '').slice(0, 16)}
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn btn-icon"
                            aria-label="Remove interaction"
                            title="Remove interaction"
                            onClick={async () => {
                              await apiClient.deleteInteraction(t.id);
                              showToast('Interaction removed');
                              await Promise.all([loadDrawer(), onDataChanged()]);
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </span>
                    </div>
                    <div>{t.outcome || ''}{t.summary ? ` — ${t.summary}` : ''}</div>
                    {t.next_followup_at && (
                      <div className="muted" style={{ fontSize: '0.76rem' }}>Next follow-up: {t.next_followup_at}</div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  );
}
