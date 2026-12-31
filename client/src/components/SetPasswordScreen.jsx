import React, { useState } from 'react';
import { apiClient } from '../api/client.js';
import { supabase } from '../api/supabase.js';

export function SetPasswordScreen({ email, mode = 'invite', onComplete }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isInvite = mode === 'invite';

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    const cleanUsername = username.trim().toLowerCase();
    if (isInvite && cleanUsername && !/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      setError('Username must be 3–32 characters (letters, numbers, dots, underscores, or hyphens).');
      return;
    }

    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;

      if (isInvite && cleanUsername) {
        await apiClient.setUsername(cleanUsername);
      }

      if (window.location.hash || window.location.search.includes('code=')) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      onComplete();
    } catch (err) {
      setError(err.message || 'Could not save password. Please request a new link.');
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
            <h1 style={{ fontSize: '1.125rem', margin: 0 }}>
              {isInvite ? 'Accept invitation' : 'Reset password'}
            </h1>
            <p className="muted" style={{ margin: 0 }}>
              {email ? `Set up your account for ${email}` : 'Choose a password to continue'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && <div className="form-error">{error}</div>}

          {isInvite && (
            <label className="field-label">
              Username (optional)
              <input
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. sarah.sales"
              />
            </label>
          )}

          <label className="field-label">
            New password
            <input
              type="password"
              required
              autoFocus={!isInvite}
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
            />
          </label>

          <label className="field-label">
            Confirm password
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Re-enter your password"
            />
          </label>

          <button type="submit" className="btn btn-primary" disabled={busy} style={{ height: 38, marginTop: 4 }}>
            {busy ? 'Saving…' : isInvite ? 'Create account & enter' : 'Update password'}
          </button>
        </form>
      </div>
    </div>
  );
}
