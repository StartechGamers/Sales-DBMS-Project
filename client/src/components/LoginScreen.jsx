import React, { useState } from 'react';
import { apiClient } from '../api/client.js';
import { supabase } from '../api/supabase.js';

export function LoginScreen({ onSignedIn, initialError = '' }) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const trimmed = identifier.trim();
      let email = trimmed;
      if (!trimmed.includes('@')) {
        const resolved = await apiClient.resolveUsername(trimmed);
        email = resolved.email;
      }

      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email,
        password
      });
      if (authError) throw authError;
      if (data?.session) onSignedIn(data.session);
    } catch (err) {
      setError(err.message || 'Sign in failed. Check your email/username and password.');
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
          <img
            src="/angsana-logo.png"
            alt="Angsana Resort"
            width="36"
            height="36"
            style={{ borderRadius: 6, objectFit: 'contain' }}
          />
          <div>
            <h1 style={{ fontSize: '1.125rem', margin: 0 }}>Angsana Sales Desk</h1>
            <p className="muted" style={{ margin: 0 }}>Sign in to access the sales database</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && <div className="form-error">{error}</div>}

          <label className="field-label">
            Email or username
            <input
              type="text"
              required
              autoFocus
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="name@company.in or username"
            />
          </label>

          <label className="field-label">
            Password
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
            />
          </label>

          <button type="submit" className="btn btn-primary" disabled={busy} style={{ height: 38, marginTop: 4 }}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="muted" style={{ marginTop: 16, textAlign: 'center' }}>
          Accounts are invite-only. Contact your admin for access.
        </p>
      </div>
    </div>
  );
}
