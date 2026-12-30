import React, { useState } from 'react';
import { supabase } from '../api/supabase.js';

export function LoginScreen({ onSignedIn }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
      });
      if (authError) throw authError;
      if (data?.session) onSignedIn(data.session);
    } catch (err) {
      setError(err.message || 'Sign in failed. Check your email and password.');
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
            Email
            <input
              type="email"
              required
              autoFocus
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.in"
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
