'use client';

import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth-context';
import { useThemePreference, useUiProtocols } from '../../components/UiHelpers';

export default function LoginPage() {
  const router = useRouter();
  const { status, loginWithPassword, completeMfaChallenge, loginWithTerminalPin } = useAuth();
  useUiProtocols('Sign In');
  useThemePreference();

  const [mode, setMode] = useState<'password' | 'pin'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const [branchId, setBranchId] = useState('20000000-0000-4000-8000-000000000001');
  const [terminalToken, setTerminalToken] = useState('');
  const [pin, setPin] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'authenticated') {
      router.replace('/');
    }
  }, [status, router]);

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await loginWithPassword(email, password);
      if (res.mfaRequired) {
        setMfaChallengeToken(res.mfaChallengeToken);
      } else {
        router.replace('/');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMfaSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaChallengeToken) return;
    setError(null);
    setSubmitting(true);
    try {
      await completeMfaChallenge(mfaChallengeToken, totpCode);
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid authenticator code.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await loginWithTerminalPin(branchId, pin, terminalToken);
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Terminal PIN sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="login-heading">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <div className="logo">cc</div>
          <div>
            <div className="cc-eyebrow">CHICK CITY RESTAURANT OS</div>
            <h1
              id="login-heading"
              style={{
                fontFamily: 'var(--font-manrope)',
                fontSize: 21,
                fontWeight: 800,
                margin: '4px 0 0',
                color: 'var(--ink)',
              }}
            >
              {mfaChallengeToken ? 'Verify Authenticator Code' : 'Sign in to Chick City ERP'}
            </h1>
          </div>
        </div>

        {!mfaChallengeToken ? (
          <div className="tabs" role="tablist" aria-label="Sign in method">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'password'}
              className={`tab-btn ${mode === 'password' ? 'active' : ''}`}
              onClick={() => {
                setError(null);
                setMode('password');
              }}
            >
              Work Email & Password
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'pin'}
              className={`tab-btn ${mode === 'pin' ? 'active' : ''}`}
              onClick={() => {
                setError(null);
                setMode('pin');
              }}
            >
              POS Terminal PIN
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="error-box" role="alert">
            {error}
          </div>
        ) : null}

        {mfaChallengeToken ? (
          <form onSubmit={handleMfaSubmit}>
            <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 0 }}>
              Enter the 6-digit verification code from your TOTP authenticator app.
            </p>
            <div className="form-field">
              <label htmlFor="totp-code">6-digit authenticator code</label>
              <input
                id="totp-code"
                name="totpCode"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                enterKeyHint="done"
                required
                className="input"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
              />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setMfaChallengeToken(null);
                  setTotpCode('');
                  setError(null);
                }}
              >
                Back
              </button>
              <button type="submit" className="btn primary" style={{ flex: 1 }} disabled={submitting}>
                {submitting ? 'Verifying…' : 'Verify & Sign In'}
              </button>
            </div>
          </form>
        ) : mode === 'password' ? (
          <form onSubmit={handlePasswordSubmit}>
            <div className="form-field">
              <label htmlFor="email">Work email</label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                required
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@chickcity.in"
              />
            </div>

            <div className="form-field">
              <label htmlFor="current-password">Password</label>
              <div className="password-wrap">
                <input
                  id="current-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  enterKeyHint="done"
                  required
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  className="show-pw-btn"
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="btn primary"
              style={{ width: '100%', height: 40, marginTop: 4 }}
              disabled={submitting}
            >
              {submitting ? 'Signing in…' : 'Sign In'}
            </button>
          </form>
        ) : (
          <form onSubmit={handlePinSubmit}>
            <div className="form-field">
              <label htmlFor="pin-branch">Branch</label>
              <select
                id="pin-branch"
                name="branchId"
                className="input"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
              >
                <option value="20000000-0000-4000-8000-000000000001">
                  Thrissur Main Branch (TSR)
                </option>
                <option value="20000000-0000-4000-8000-000000000002">Kochi Branch (COK)</option>
                <option value="20000000-0000-4000-8000-000000000003">Calicut Branch (CLT)</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="terminal-token">Registered terminal device token</label>
              <input
                id="terminal-token"
                name="terminalToken"
                type="password"
                autoComplete="off"
                enterKeyHint="next"
                required
                className="input"
                value={terminalToken}
                onChange={(e) => setTerminalToken(e.target.value)}
                placeholder="Paste device token from Security Center"
              />
            </div>

            <div className="form-field">
              <label htmlFor="staff-pin">6-digit staff PIN</label>
              <input
                id="staff-pin"
                name="pin"
                type="password"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                autoComplete="off"
                enterKeyHint="done"
                required
                className="input"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                placeholder="••••••"
              />
            </div>

            <button
              type="submit"
              className="btn primary"
              style={{ width: '100%', height: 40, marginTop: 4 }}
              disabled={submitting}
            >
              {submitting ? 'Authenticating terminal…' : 'Sign In with PIN'}
            </button>
          </form>
        )}

        {process.env.NODE_ENV !== 'production' ? (
          <details style={{ marginTop: 18, fontSize: 11.5, color: '#66778d' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
              Demo outlet accounts (local preview)
            </summary>
            <div style={{ marginTop: 8, lineHeight: 1.6 }}>
              <div>
                <strong>Owner:</strong> <code>owner@chickcity.in</code> /{' '}
                <code>ChickCity#Owner2026</code> (PIN <code>112233</code>)
              </div>
              <div>
                <strong>Thrissur Mgr:</strong> <code>manager.tsr@chickcity.in</code> /{' '}
                <code>ChickCity#Mgr2026</code> (PIN <code>223344</code>)
              </div>
              <div>
                <strong>Thrissur Cashier:</strong> <code>cashier.tsr@chickcity.in</code> /{' '}
                <code>ChickCity#Cash2026</code> (PIN <code>445566</code>)
              </div>
            </div>
          </details>
        ) : null}
      </section>
    </main>
  );
}
