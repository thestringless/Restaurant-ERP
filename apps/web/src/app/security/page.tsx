'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ErpShell } from '../../components/ErpShell';
import { EmptyState } from '../../components/UiHelpers';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface TerminalRow {
  id: string;
  branchId: string;
  name: string;
  deviceCode: string;
  isActive: boolean;
  lastSeenAt: string | null;
  branch: { code: string; name: string };
}

interface AbacResult {
  allowed: boolean;
  requiresDualControl: boolean;
  requiredApproverRole?: string;
  reason: string;
  evaluatedForRole: string;
  verifiedApproverName: string | null;
}

export default function SecurityCenterPage() {
  const { user, branches, activeBranchId, can, refreshProfile } = useAuth();

  // TOTP MFA state
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpAuthUri: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaMsg, setMfaMsg] = useState<string | null>(null);
  const [mfaError, setMfaError] = useState<string | null>(null);

  // Terminal registration state
  const [terminals, setTerminals] = useState<TerminalRow[]>([]);
  const [termName, setTermName] = useState('');
  const [termCode, setTermCode] = useState('');
  const [termBranchId, setTermBranchId] = useState('');
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [termError, setTermError] = useState<string | null>(null);

  // ABAC policy simulator
  const [policy, setPolicy] = useState<'POS_DISCOUNT' | 'PO_APPROVAL' | 'CASH_CLOSING_VARIANCE'>(
    'POS_DISCOUNT',
  );
  const [discountPct, setDiscountPct] = useState('12');
  const [poRupees, setPoRupees] = useState('35000');
  const [varianceRupees, setVarianceRupees] = useState('250');
  const [managerPin, setManagerPin] = useState('');
  const [abacResult, setAbacResult] = useState<AbacResult | null>(null);

  const loadTerminals = useCallback(async () => {
    if (!can('terminal:manage')) return;
    try {
      const res = await apiFetch<{ terminals: TerminalRow[] }>('/auth/terminals');
      setTerminals(res.terminals);
    } catch {
      setTerminals([]);
    }
  }, [can]);

  useEffect(() => {
    loadTerminals();
  }, [loadTerminals]);

  useEffect(() => {
    if (!termBranchId && (activeBranchId || branches[0]?.id)) {
      setTermBranchId(activeBranchId || branches[0]?.id || '');
    }
  }, [activeBranchId, branches, termBranchId]);

  async function startMfaSetup() {
    setMfaError(null);
    setMfaMsg(null);
    try {
      const res = await apiFetch<{ secret: string; otpAuthUri: string }>('/auth/mfa/setup', {
        method: 'POST',
      });
      setMfaSetup(res);
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : 'Unable to start MFA setup.');
    }
  }

  async function confirmEnableMfa(e: React.FormEvent) {
    e.preventDefault();
    setMfaError(null);
    setMfaMsg(null);
    try {
      await apiFetch('/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCode }),
      });
      setMfaSetup(null);
      setMfaCode('');
      setMfaMsg('TOTP MFA is now enabled on your account.');
      await refreshProfile();
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : 'Invalid TOTP code.');
    }
  }

  async function handleRegisterTerminal(e: React.FormEvent) {
    e.preventDefault();
    setTermError(null);
    setIssuedToken(null);
    try {
      const res = await apiFetch<{ rawTerminalToken: string }>('/auth/terminals/register', {
        method: 'POST',
        body: JSON.stringify({
          branchId: termBranchId,
          name: termName,
          deviceCode: termCode,
        }),
      });
      setIssuedToken(res.rawTerminalToken);
      setTermName('');
      setTermCode('');
      await loadTerminals();
    } catch (err) {
      setTermError(err instanceof Error ? err.message : 'Failed to register POS terminal.');
    }
  }

  async function runAbacCheck(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch<AbacResult>('/auth/abac-check', {
      method: 'POST',
      body: JSON.stringify({
        policy,
        discountBps: Math.round(Number(discountPct || 0) * 100),
        totalPaise: Math.round(Number(poRupees || 0) * 100),
        absVariancePaise: Math.round(Number(varianceRupees || 0) * 100),
        ...(managerPin.trim() ? { managerPin: managerPin.trim() } : {}),
      }),
    });
    setAbacResult(res);
  }

  return (
    <ErpShell breadcrumb="Security & MFA">
      <div className="heading">
        <div>
          <div className="eyebrow">DEFENSE-IN-DEPTH CONTROLS</div>
          <h1>Security Center, MFA &amp; Terminals</h1>
          <p>
            Configure TOTP MFA, register branch-bound POS terminals, and validate ABAC dual-control
            policies.
          </p>
        </div>
      </div>

      <div className="bottom" style={{ marginBottom: 14 }}>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>TOTP Multi-Factor Authentication</h2>
              <p>RFC 6238 HMAC-SHA1 encrypted at rest via AES-256-GCM envelope.</p>
            </div>
            <span className={`status ${user?.mfaEnabled ? '' : 'warn'}`}>
              {user?.mfaEnabled ? 'Enabled' : 'Not enabled'}
            </span>
          </div>

          <div style={{ marginTop: 16 }}>
            {mfaError ? <div className="error-box">{mfaError}</div> : null}
            {mfaMsg ? <div className="success-box">{mfaMsg}</div> : null}

            {!mfaSetup ? (
              <button type="button" className="btn primary" onClick={startMfaSetup}>
                {user?.mfaEnabled ? 'Rotate TOTP Authenticator Secret' : 'Set up TOTP Authenticator'}
              </button>
            ) : (
              <form onSubmit={confirmEnableMfa}>
                <div className="form-field">
                  <label htmlFor="mfa-secret">Authenticator Manual Setup Key (Base32)</label>
                  <input
                    id="mfa-secret"
                    readOnly
                    className="input mono"
                    value={mfaSetup.secret}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="mfa-uri">otpauth URI</label>
                  <input
                    id="mfa-uri"
                    readOnly
                    className="input mono"
                    value={mfaSetup.otpAuthUri}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="mfa-confirm">Enter 6-digit code to activate</label>
                  <input
                    id="mfa-confirm"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    required
                    className="input"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                  />
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn" onClick={() => setMfaSetup(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn primary">
                    Verify &amp; Enable MFA
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>ABAC Dual-Control Policy Simulator</h2>
              <p>Test role thresholds &amp; live Branch Manager PIN override verification.</p>
            </div>
          </div>

          <form onSubmit={runAbacCheck} style={{ marginTop: 16 }}>
            <div className="form-field">
              <label htmlFor="abac-policy">Policy rule</label>
              <select
                id="abac-policy"
                className="input"
                value={policy}
                onChange={(e) =>
                  setPolicy(
                    e.target.value as 'POS_DISCOUNT' | 'PO_APPROVAL' | 'CASH_CLOSING_VARIANCE',
                  )
                }
              >
                <option value="POS_DISCOUNT">POS Discount (Cashier cap 5%)</option>
                <option value="PO_APPROVAL">Purchase Order Approval (Mgr cap ₹25,000)</option>
                <option value="CASH_CLOSING_VARIANCE">Cash Closing Variance (Cap ₹100)</option>
              </select>
            </div>

            {policy === 'POS_DISCOUNT' ? (
              <div className="form-field">
                <label htmlFor="abac-val">Discount (%)</label>
                <input
                  id="abac-val"
                  type="number"
                  className="input"
                  value={discountPct}
                  onChange={(e) => setDiscountPct(e.target.value)}
                />
              </div>
            ) : policy === 'PO_APPROVAL' ? (
              <div className="form-field">
                <label htmlFor="abac-val">Purchase Order Total (₹)</label>
                <input
                  id="abac-val"
                  type="number"
                  className="input"
                  value={poRupees}
                  onChange={(e) => setPoRupees(e.target.value)}
                />
              </div>
            ) : (
              <div className="form-field">
                <label htmlFor="abac-val">Cash Variance (₹)</label>
                <input
                  id="abac-val"
                  type="number"
                  className="input"
                  value={varianceRupees}
                  onChange={(e) => setVarianceRupees(e.target.value)}
                />
              </div>
            )}

            <div className="form-field">
              <label htmlFor="abac-pin">Manager override PIN (optional, e.g. 223344)</label>
              <input
                id="abac-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                className="input"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, ''))}
                placeholder="6-digit Manager PIN"
              />
            </div>

            <button type="submit" className="btn primary">
              Evaluate Policy
            </button>

            {abacResult ? (
              <div
                className={abacResult.allowed ? 'success-box' : 'error-box'}
                style={{ marginTop: 14, marginBottom: 0 }}
              >
                <strong>{abacResult.allowed ? 'ALLOWED' : 'BLOCKED'}</strong> ({abacResult.evaluatedForRole}
                ): {abacResult.reason}
                {abacResult.verifiedApproverName
                  ? ` · Approved by ${abacResult.verifiedApproverName}`
                  : ''}
              </div>
            ) : null}
          </form>
        </section>
      </div>

      {can('terminal:manage') ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 id="terminals-heading">Registered POS Terminals ({terminals.length})</h2>
              <p>Shared POS/Waiter tablets require a registered device token + 6-digit staff PIN.</p>
            </div>
          </div>

          {termError ? (
            <div className="error-box" style={{ marginTop: 12 }}>
              {termError}
            </div>
          ) : null}
          {issuedToken ? (
            <div className="success-box" style={{ marginTop: 12 }}>
              <strong>One-time terminal device token (copy now — stored as SHA-256 hash):</strong>
              <div className="mono" style={{ marginTop: 4 }}>
                {issuedToken}
              </div>
            </div>
          ) : null}

          <form
            onSubmit={handleRegisterTerminal}
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr auto',
              gap: 10,
              alignItems: 'end',
              marginTop: 14,
            }}
          >
            <div className="form-field" style={{ marginBottom: 0 }}>
              <label htmlFor="term-branch">Branch</label>
              <select
                id="term-branch"
                className="input"
                value={termBranchId}
                onChange={(e) => setTermBranchId(e.target.value)}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field" style={{ marginBottom: 0 }}>
              <label htmlFor="term-name">Terminal name</label>
              <input
                id="term-name"
                className="input"
                required
                value={termName}
                onChange={(e) => setTermName(e.target.value)}
                placeholder="Billing Counter 2"
              />
            </div>
            <div className="form-field" style={{ marginBottom: 0 }}>
              <label htmlFor="term-code">Device code</label>
              <input
                id="term-code"
                className="input"
                required
                value={termCode}
                onChange={(e) => setTermCode(e.target.value.toUpperCase())}
                placeholder="TSR-POS-02"
              />
            </div>
            <button type="submit" className="btn primary" style={{ height: 40 }}>
              Register Terminal
            </button>
          </form>

          {terminals.length === 0 ? (
            <EmptyState
              icon="⌘"
              title="No POS terminals registered yet"
              description="Register a billing counter or waiter tablet above to issue its one-time device token."
            />
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="terminals-heading"
              className="table-wrapper"
              style={{ marginTop: 14 }}
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th scope="col">Device Code</th>
                    <th scope="col">Terminal Name</th>
                    <th scope="col">Branch</th>
                    <th scope="col">Last Seen</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {terminals.map((t) => (
                    <tr key={t.id}>
                      <th scope="row" className="id mono">
                        {t.deviceCode}
                      </th>
                      <td data-label="Terminal Name">{t.name}</td>
                      <td data-label="Branch">
                        {t.branch.name} ({t.branch.code})
                      </td>
                      <td data-label="Last Seen">
                        {t.lastSeenAt ? new Date(t.lastSeenAt).toLocaleString() : 'Never'}
                      </td>
                      <td data-label="Status">
                        <span className={`status ${t.isActive ? '' : 'danger'}`}>
                          {t.isActive ? 'Active' : 'Revoked'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </ErpShell>
  );
}
