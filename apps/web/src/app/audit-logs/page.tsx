'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ErpShell } from '../../components/ErpShell';
import { EmptyState, TableSkeleton } from '../../components/UiHelpers';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface AuditRow {
  id: string;
  seq: number;
  action: string;
  entityType: string;
  entityId: string | null;
  actorRole: string | null;
  actorUser: { fullName: string; email: string } | null;
  branch: { code: string; name: string } | null;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

interface VerifyResult {
  valid: boolean;
  checkedCount: number;
  firstSeq: number | null;
  lastSeq: number | null;
  brokenAtId?: string;
  reason?: string;
  verifiedAt: string;
}

export default function AuditLogsPage() {
  const { can, activeBranchId } = useAuth();
  const [items, setItems] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);
  const [actionFilter, setActionFilter] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = actionFilter.trim()
        ? `?action=${encodeURIComponent(actionFilter.trim())}&limit=50`
        : '?limit=50';
      const data = await apiFetch<{ items: AuditRow[] }>(`/audit-logs${qs}`);
      setItems(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [actionFilter]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs, activeBranchId]);

  async function handleVerifyChain() {
    setVerifying(true);
    setError(null);
    try {
      const result = await apiFetch<VerifyResult>('/audit-logs/verify', { method: 'POST' });
      setVerifyResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hash-chain verification failed.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <ErpShell breadcrumb="Audit Logs">
      <div className="heading">
        <div>
          <div className="eyebrow">IMMUTABLE APPEND-ONLY LEDGER</div>
          <h1>Tamper-Evident Audit Logs</h1>
          <p>
            Cryptographically chained operational and financial audit trail across all outlets.
          </p>
        </div>

        <div className="actions">
          <input
            aria-label="Filter by action code"
            className="input"
            style={{ width: 220, height: 37 }}
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            placeholder="Filter action (e.g. AUTH_LOGIN_SUCCESS)"
          />
          {can('audit:verify') ? (
            <button
              type="button"
              className="btn primary"
              disabled={verifying}
              onClick={handleVerifyChain}
            >
              {verifying ? 'Verifying…' : 'Verify Hash Chain Integrity'}
            </button>
          ) : null}
        </div>
      </div>

      {error ? <div className="error-box">{error}</div> : null}

      {verifyResult ? (
        <div className={verifyResult.valid ? 'success-box' : 'error-box'} role="status">
          {verifyResult.valid ? (
            <>
              <strong>Hash chain intact:</strong> Verified {verifyResult.checkedCount} sequential
              audit entries (seq {verifyResult.firstSeq} → {verifyResult.lastSeq}) at{' '}
              {new Date(verifyResult.verifiedAt).toLocaleTimeString()}.
            </>
          ) : (
            <>
              <strong>Tampering detected!</strong> {verifyResult.reason} (entry{' '}
              <code>{verifyResult.brokenAtId}</code>)
            </>
          )}
        </div>
      ) : null}

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12 }}>
          <div>
            <h2 id="audit-logs-heading">Latest events ({items.length})</h2>
            <p>Each entry commits prevHash || canonical payload into entryHash.</p>
          </div>
          <button type="button" className="btn" onClick={loadLogs}>
            Refresh
          </button>
        </div>

        {loading ? (
          <TableSkeleton rows={6} label="Loading audit log entries" />
        ) : items.length === 0 ? (
          <EmptyState
            icon="⛨"
            title="No matching audit entries"
            description="Adjust or clear your action filter to view the full tamper-evident activity ledger."
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="audit-logs-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th scope="col">Seq</th>
                  <th scope="col">Action</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Branch</th>
                  <th scope="col">Entity</th>
                  <th scope="col">Entry Hash</th>
                  <th scope="col">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className="id">
                      #{row.seq}
                    </th>
                    <td data-label="Action">
                      <span
                        className={`status ${
                          row.action.includes('FAILED') ||
                          row.action.includes('REUSE') ||
                          row.action.includes('LOCKED')
                            ? 'danger'
                            : 'info'
                        }`}
                      >
                        {row.action}
                      </span>
                    </td>
                    <td data-label="Actor">{row.actorUser?.fullName ?? 'System'}</td>
                    <td data-label="Branch">{row.branch?.code ?? 'ORG'}</td>
                    <td data-label="Entity" className="mono">
                      {row.entityType}
                      {row.entityId ? `:${row.entityId.slice(0, 8)}` : ''}
                    </td>
                    <td data-label="Entry Hash" className="mono" title={row.entryHash}>
                      {row.entryHash.slice(0, 14)}…
                    </td>
                    <td data-label="Timestamp">{new Date(row.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </ErpShell>
  );
}
