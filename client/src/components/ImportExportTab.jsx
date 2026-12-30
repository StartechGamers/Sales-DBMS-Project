import React, { useEffect, useState } from 'react';
import { Download, RotateCcw } from 'lucide-react';
import { apiClient } from '../api/client.js';
import { buildRejectedRowsCsv } from '../utils/format.js';

export function ImportExportTab({ onDataChanged, showToast }) {
  const [file, setFile] = useState(null);
  const [csvSheetName, setCsvSheetName] = useState('Sheet1');
  const [fillBlanksOnly, setFillBlanksOnly] = useState(false);
  const [dragover, setDragover] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [batches, setBatches] = useState([]);
  const [busy, setBusy] = useState(false);

  async function refreshBatches() {
    try {
      const res = await apiClient.listBatches();
      setBatches(res.batches || []);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    refreshBatches();
  }, []);

  async function handlePreview(targetFile = file) {
    setError('');
    if (!targetFile) {
      setError('Choose an .xlsx or .csv file first.');
      return;
    }
    setBusy(true);
    try {
      const report = await apiClient.previewImport(targetFile, csvSheetName);
      setPreview(report);
    } catch (err) {
      setError(err.message);
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiClient.commitImport(file, { csvSheetName, fillBlanksOnly });
      showToast(`Imported ${res.insertedContacts} contacts (Batch #${res.batchId})`);
      setPreview(null);
      await Promise.all([refreshBatches(), onDataChanged()]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRollback(batchId) {
    setBusy(true);
    try {
      const res = await apiClient.rollbackBatch(batchId);
      showToast(`Rolled back batch #${batchId} (${res.deletedContacts} removed, ${res.keptContacts.length} kept)`);
      await Promise.all([refreshBatches(), onDataChanged()]);
    } catch (err) {
      showToast(err.message);
    } finally {
      setBusy(false);
    }
  }

  function downloadRejectedCsv() {
    if (!preview?.rejectedRows?.length) return;
    const csv = buildRejectedRowsCsv(preview.rejectedRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rejected_rows_${preview.fileName.replace(/\.[^.]+$/, '')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div data-tour="import" className="import-stack">
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Import & Export</h1>
          <p className="page-subtitle">
            Preview workbooks before saving, roll back any batch, or export clean files.
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => apiClient.downloadWorkbook().catch((err) => showToast(err.message))}
          >
            <Download size={14} strokeWidth={1.75} aria-hidden="true" /> Export workbook (.xlsx)
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => apiClient.downloadDirectoryCsv().catch((err) => showToast(err.message))}
          >
            <Download size={14} strokeWidth={1.75} aria-hidden="true" /> Export directory (.csv)
          </button>
        </div>
      </header>

      <section className="card" aria-labelledby="import-heading">
        <div className="card-head">
          <h2 id="import-heading" className="card-title">Upload workbook</h2>
          <span className="card-meta">Dry-run runs before anything is saved</span>
        </div>

        <div
          className={`dropzone ${dragover ? 'dragover' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragover(true); }}
          onDragLeave={() => setDragover(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragover(false);
            const dropped = e.dataTransfer?.files?.[0];
            if (dropped) {
              setFile(dropped);
              handlePreview(dropped);
            }
          }}
        >
          <div>
            <strong>{file ? file.name : 'Drop Sales Database 2026.xlsx or .csv here'}</strong>
            <div className="muted">Supports multi-tab .xlsx workbooks and single .csv sheets.</div>
          </div>

          <div className="dropzone-controls">
            <input
              type="file"
              accept=".xlsx,.csv"
              aria-label="Select workbook file"
              onChange={(e) => {
                const chosen = e.target.files?.[0] || null;
                setFile(chosen);
                setPreview(null);
              }}
            />
            <input
              type="text"
              className="field-input-sm"
              value={csvSheetName}
              onChange={(e) => setCsvSheetName(e.target.value)}
              placeholder="CSV tab name"
              aria-label="CSV tab name"
              style={{ width: 120 }}
            />
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.8125rem' }}>
              <input
                type="checkbox"
                checked={fillBlanksOnly}
                onChange={(e) => setFillBlanksOnly(e.target.checked)}
              />
              Fill blanks only
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => handlePreview(file)}
            >
              Preview import
            </button>
          </div>
        </div>

        {error && <div className="form-error" style={{ marginTop: 12 }}>{error}</div>}

        {preview && (
          <div className="preview-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <strong>Profile report: {preview.fileName}</strong>
                <div className="muted num" style={{ marginTop: 2 }}>
                  Read: {preview.rowsRead}. Will import: {preview.rowsImported}. Rejected: {preview.rowsRejected}.{' '}
                  New companies: {preview.companiesCreated}. Matched: {preview.companiesMatched}. Phones split: {preview.phonesSplit}.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {preview.rejectedRows?.length > 0 && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={downloadRejectedCsv}>
                    <Download size={13} aria-hidden="true" /> Rejected rows (.csv)
                  </button>
                )}
                <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={handleCommit}>
                  Confirm import
                </button>
                <button type="button" className="btn btn-link btn-sm" onClick={() => setPreview(null)}>
                  Dismiss
                </button>
              </div>
            </div>

            {preview.tabs?.length > 0 && (
              <div className="chips-row" style={{ marginTop: 12 }}>
                {preview.tabs.map((t) => (
                  <span key={t.tabName} className="person-chip">
                    <strong style={{ color: 'var(--text)', marginRight: 4 }}>{t.tabName}:</strong>
                    {t.status === 'ok' ? `${t.rowsImported}/${t.rowsRead} ok (${t.rowsRejected} rejected)` : t.status}
                  </span>
                ))}
              </div>
            )}

            {preview.nearDuplicateCompanies?.length > 0 && (
              <div className="muted" style={{ marginTop: 8 }}>
                Near-duplicate companies (not auto-merged):{' '}
                {preview.nearDuplicateCompanies.map((n) => `${n.incoming} vs ${n.existing}`).join(', ')}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="batches-heading">
        <div className="card-head">
          <h2 id="batches-heading" className="card-title">Import batch history</h2>
          <span className="card-meta num">{batches.length} batches</span>
        </div>
        {batches.length === 0 ? (
          <p className="muted">No import batches recorded yet.</p>
        ) : (
          <div>
            {batches.map((b) => (
              <div key={b.id} className="batch-row">
                <div>
                  <span className="mono muted" style={{ marginRight: 8 }}>#{b.id}</span>
                  <strong>{b.file_name}</strong>
                  <div className="muted num" style={{ marginTop: 2 }}>
                    {b.rows_imported} imported, {b.rows_rejected} rejected. {b.imported_at}. Status: {b.status}
                  </div>
                </div>
                {b.status === 'committed' ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => handleRollback(b.id)}
                  >
                    <RotateCcw size={13} aria-hidden="true" /> Rollback
                  </button>
                ) : (
                  <span className="muted">Rolled back</span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
