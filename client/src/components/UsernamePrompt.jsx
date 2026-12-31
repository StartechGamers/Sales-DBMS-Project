import React, { useState } from 'react';
import { apiClient } from '../api/client.js';

export function UsernamePrompt({ email, onSaved, onSkip }) {
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    const clean = username.trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(clean)) {
      setError('Use 3–32 characters: letters, numbers, dots, underscores, or hyphens.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.setUsername(clean);
      onSaved(res.user);
    } catch (err) {
      setError(err.message || 'Could not save username.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        background: 'var(--ground)'
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: 400,
          padding: 28,
          borderRadius: 'var(--radius-sheet)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <img
            src="/angsana-logo.png"
            alt="Angsana Resort"
            width="36"
            height="36"
            style={{ borderRadius: 6, objectFit: 'contain' }}
          />
          <div>
            <h1 style={{ fontSize: '1.125rem', margin: 0 }}>Create your username</h1>
            <p className="muted" style={{ margin: 0 }}>
              Use it instead of {email || 'your email'} next time you sign in.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && <div className="form-error">{error}</div>}

          <label className="field-label">
            Username
            <input
              type="text"
              required
              autoFocus
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. sarah.sales"
            />
          </label>

          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <button type="submit" className="btn btn-primary" disabled={busy} style={{ flex: 1, height: 36 }}>
              {busy ? 'Saving…' : 'Save username'}
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={onSkip} style={{ height: 36 }}>
              Skip for now
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
