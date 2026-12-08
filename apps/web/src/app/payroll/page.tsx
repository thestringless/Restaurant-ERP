'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  computeNetPayrollPaise,
  formatINR,
  getIstBusinessDate,
  rupeesToPaise,
  type PayrollStatus,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface PayrollProfileRecord {
  id: string;
  userId: string;
  baseSalaryPaise: number;
  overtimeRatePerHourPaise: number;
  defaultShiftHours: number;
  isActive: boolean;
  user: { id: string; fullName: string; email: string };
}

interface PayrollRunRecord {
  id: string;
  payMonth: string;
  status: PayrollStatus;
  totalGrossPaise: number;
  totalNetPaise: number;
  paymentReference: string | null;
  createdByUser: { fullName: string };
  finalizedByUser: { fullName: string } | null;
  entries: Array<{
    id: string;
    userId: string;
    daysWorked: number;
    overtimeHours: number;
    grossPayPaise: number;
    netPayablePaise: number;
    user: { fullName: string };
  }>;
}

interface BranchStaffMember {
  userId: string;
  fullName: string;
  role: string;
}

interface PayrollRunDraftRow {
  userId: string;
  fullName: string;
  baseSalaryPaise: number;
  overtimeRatePerHourPaise: number;
  daysWorked: number;
  overtimeHours: number;
  bonusRupees: string;
  advancesRupees: string;
}

export default function PayrollPage() {
  const { activeBranchId } = useAuth();
  const [activeTab, setActiveTab] = useState<'RUNS' | 'PROFILES'>('RUNS');
  const [profiles, setProfiles] = useState<PayrollProfileRecord[]>([]);
  const [runs, setRuns] = useState<PayrollRunRecord[]>([]);
  const [branchStaff, setBranchStaff] = useState<BranchStaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Profile modal
  const [profileOpen, setProfileOpen] = useState(false);
  const [profUserId, setProfUserId] = useState('');
  const [profBaseRupees, setProfBaseRupees] = useState('24000');
  const [profOtRupees, setProfOtRupees] = useState('150');
  const [profShiftHours, setProfShiftHours] = useState('9');
  const [savingProf, setSavingProf] = useState(false);

  // Run modal
  const [runOpen, setRunOpen] = useState(false);
  const [payMonth, setPayMonth] = useState(getIstBusinessDate().slice(0, 7));
  const [runNotes, setRunNotes] = useState('');
  const [runDrafts, setRunDrafts] = useState<PayrollRunDraftRow[]>([]);
  const [savingRun, setSavingRun] = useState(false);

  // Pay run reference modal
  const [payRun, setPayRun] = useState<PayrollRunRecord | null>(null);
  const [payRef, setPayRef] = useState('');
  const [transitioning, setTransitioning] = useState(false);

  const loadPayroll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        profiles: PayrollProfileRecord[];
        runs: PayrollRunRecord[];
        branchStaff: BranchStaffMember[];
      }>('/payroll');
      setProfiles(res.profiles);
      setRuns(res.runs);
      setBranchStaff(res.branchStaff);
      if (res.branchStaff.length > 0 && !profUserId) {
        setProfUserId(res.branchStaff[0]!.userId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load branch payroll.');
    } finally {
      setLoading(false);
    }
  }, [profUserId]);

  useEffect(() => {
    loadPayroll();
  }, [loadPayroll, activeBranchId]);

  function openNewRunModal() {
    const activeProfs = profiles.filter((p) => p.isActive);
    setRunDrafts(
      activeProfs.map((p) => ({
        userId: p.userId,
        fullName: p.user.fullName,
        baseSalaryPaise: p.baseSalaryPaise,
        overtimeRatePerHourPaise: p.overtimeRatePerHourPaise,
        daysWorked: 26,
        overtimeHours: 0,
        bonusRupees: '0',
        advancesRupees: '0',
      })),
    );
    setRunOpen(true);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profUserId) return;
    setError(null);
    setBanner(null);
    setSavingProf(true);
    try {
      await apiFetch('/payroll/profiles', {
        method: 'PUT',
        body: JSON.stringify({
          userId: profUserId,
          baseSalaryPaise: rupeesToPaise(profBaseRupees || '0'),
          overtimeRatePerHourPaise: rupeesToPaise(profOtRupees || '0'),
          defaultShiftHours: Number.parseInt(profShiftHours, 10) || 9,
          isActive: true,
        }),
      });
      setProfileOpen(false);
      setBanner('Updated staff salary & overtime schedule.');
      await loadPayroll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save payroll profile.');
    } finally {
      setSavingProf(false);
    }
  }

  async function handleCreateRun(e: React.FormEvent) {
    e.preventDefault();
    if (runDrafts.length === 0) return;
    setError(null);
    setBanner(null);
    setSavingRun(true);
    try {
      const res = await apiFetch<{ run: PayrollRunRecord }>('/payroll/runs', {
        method: 'POST',
        body: JSON.stringify({
          payMonth,
          ...(runNotes.trim() ? { notes: runNotes.trim() } : {}),
          entries: runDrafts.map((d) => ({
            userId: d.userId,
            daysWorked: d.daysWorked,
            overtimeHours: d.overtimeHours,
            bonusPaise: rupeesToPaise(d.bonusRupees || '0'),
            advancesDeductedPaise: rupeesToPaise(d.advancesRupees || '0'),
            otherDeductionsPaise: 0,
          })),
        }),
      });
      setRunOpen(false);
      setBanner(
        `Generated Payroll Run ${res.run.payMonth} (Net Payable: ${formatINR(res.run.totalNetPaise)}).`,
      );
      await loadPayroll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate payroll run.');
    } finally {
      setSavingRun(false);
    }
  }

  async function handleFinalizeRun(runId: string) {
    setError(null);
    setBanner(null);
    try {
      const res = await apiFetch<{ run: PayrollRunRecord }>(`/payroll/runs/${runId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ status: 'FINALIZED' }),
      });
      setBanner(`Finalized Payroll Run ${res.run.payMonth}; ready for disbursement.`);
      await loadPayroll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finalize payroll run.');
    }
  }

  async function handleMarkPaid(e: React.FormEvent) {
    e.preventDefault();
    if (!payRun) return;
    setError(null);
    setBanner(null);
    setTransitioning(true);
    try {
      const res = await apiFetch<{ run: PayrollRunRecord }>(
        `/payroll/runs/${payRun.id}/transition`,
        {
          method: 'POST',
          body: JSON.stringify({
            status: 'PAID',
            ...(payRef.trim() ? { paymentReference: payRef.trim() } : {}),
          }),
        },
      );
      setPayRun(null);
      setPayRef('');
      setBanner(`Disbursed & permanently locked Payroll Run ${res.run.payMonth}.`);
      await loadPayroll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark payroll run paid.');
    } finally {
      setTransitioning(false);
    }
  }

  const previewRunNet = runDrafts.reduce((acc, d) => {
    let bonusPaise = 0;
    let advPaise = 0;
    try {
      bonusPaise = rupeesToPaise(d.bonusRupees || '0');
      advPaise = rupeesToPaise(d.advancesRupees || '0');
    } catch {
      bonusPaise = 0;
    }
    return (
      acc +
      computeNetPayrollPaise({
        baseSalaryPaise: d.baseSalaryPaise,
        overtimeHours: d.overtimeHours,
        overtimeRatePerHourPaise: d.overtimeRatePerHourPaise,
        bonusPaise,
        advancesDeductedPaise: advPaise,
      }).netPayablePaise
    );
  }, 0);

  const monthlyBaselinePaise = profiles.reduce((acc, p) => acc + p.baseSalaryPaise, 0);
  const totalPaidPaise = runs
    .filter((r) => r.status === 'PAID')
    .reduce((acc, r) => acc + r.totalNetPaise, 0);

  return (
    <ErpShell breadcrumb="Billing & Finance · Labour & Payroll">
      <div className="heading">
        <div>
          <div className="eyebrow">SHIFT WAGES, OVERTIME &amp; PAYROLL DISBURSEMENT</div>
          <h1>Labour &amp; Payroll</h1>
          <p>
            Maintains staff salary schedules, verified overtime &amp; advance deductions, and
            locked monthly wage runs.
          </p>
        </div>

        <div className="actions">
          <Link href="/expenses" className="btn">
            Operating Expenses
          </Link>
          <button type="button" className="btn" onClick={() => setProfileOpen(true)}>
            ＋ Staff Salary Profile
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={profiles.length === 0}
            onClick={openNewRunModal}
          >
            ＋ Run Monthly Payroll
          </button>
        </div>
      </div>

      {banner ? (
        <div className="success-box" role="status">
          {banner}
        </div>
      ) : null}
      {error ? <div className="error-box">{error}</div> : null}

      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="kpi">
          <div className="label">Active Salary Profiles</div>
          <div className="val">{profiles.length}</div>
          <div className="sub">Configured branch staff pay scales</div>
        </div>
        <div className="kpi">
          <div className="label">Monthly Base Payroll</div>
          <div className="val">{formatINR(monthlyBaselinePaise)}</div>
          <div className="sub">Excluding overtime &amp; bonuses</div>
        </div>
        <div className="kpi">
          <div className="label">Disbursed Runs (YTD)</div>
          <div className="val" style={{ color: '#147a56' }}>
            {formatINR(totalPaidPaise)}
          </div>
          <div className="sub">Finalized &amp; immutable in DB</div>
        </div>
        <div className="kpi">
          <div className="label">Payroll Cycles</div>
          <div className="val">{runs.length}</div>
          <div className="sub">DRAFT → FINALIZED → PAID</div>
        </div>
      </div>

      <div className="cc-tablist" role="tablist" aria-label="Payroll views">
        {(
          [
            ['RUNS', 'Payroll Runs'],
            ['PROFILES', 'Staff Salary Profiles'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            role="tab"
            aria-selected={activeTab === val}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              setActiveTab(val);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'RUNS' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="payroll-runs-heading">Monthly Payroll Runs ({runs.length})</h2>
              <p>Finalized totals are locked; Paid payroll runs cannot be edited or deleted</p>
            </div>
          </div>
          {loading ? (
            <p>Loading payroll runs…</p>
          ) : runs.length === 0 ? (
            <p>No monthly payroll runs created yet.</p>
          ) : (
            <div tabIndex={0} role="region" aria-labelledby="payroll-runs-heading" className="table-wrapper">
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>Pay Month</th>
                    <th>Headcount</th>
                    <th>Gross Wages</th>
                    <th>Net Payable</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">
                        <span className="id">{r.payMonth}</span>
                      </th>
                      <td data-label="Headcount">{r.entries.length} staff</td>
                      <td data-label="Gross Wages">{formatINR(r.totalGrossPaise)}</td>
                      <td data-label="Net Payable">
                        <b>{formatINR(r.totalNetPaise)}</b>
                      </td>
                      <td data-label="Status">
                        <span className={`status ${r.status === 'DRAFT' ? 'warn' : ''}`}>
                          {r.status}
                        </span>
                      </td>
                      <td data-label="Action">
                        {r.status === 'DRAFT' ? (
                          <button
                            type="button"
                            className="btn primary"
                            style={{ height: 28, fontSize: 11 }}
                            onClick={() => handleFinalizeRun(r.id)}
                          >
                            Finalize
                          </button>
                        ) : r.status === 'FINALIZED' ? (
                          <button
                            type="button"
                            className="btn primary"
                            style={{ height: 28, fontSize: 11 }}
                            onClick={() => setPayRun(r)}
                          >
                            Mark Paid
                          </button>
                        ) : (
                          <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                            {r.paymentReference ?? 'Paid'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {activeTab === 'PROFILES' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="payroll-prof-heading">Staff Salary Schedules ({profiles.length})</h2>
              <p>Server computes payroll solely from persisted salary profiles</p>
            </div>
          </div>
          <div tabIndex={0} role="region" aria-labelledby="payroll-prof-heading" className="table-wrapper">
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Staff Member</th>
                  <th>Monthly Base Salary</th>
                  <th>Overtime Rate / Hr</th>
                  <th>Shift Hours</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">
                      <div>
                        <div>{p.user.fullName}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                          {p.user.email}
                        </div>
                      </div>
                    </th>
                    <td data-label="Monthly Base Salary">
                      <b>{formatINR(p.baseSalaryPaise)}</b>
                    </td>
                    <td data-label="Overtime Rate / Hr">
                      {formatINR(p.overtimeRatePerHourPaise)} / hr
                    </td>
                    <td data-label="Shift Hours">{p.defaultShiftHours} hrs</td>
                    <td data-label="Action">
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 28, fontSize: 11 }}
                        onClick={() => {
                          setProfUserId(p.userId);
                          setProfBaseRupees((p.baseSalaryPaise / 100).toFixed(0));
                          setProfOtRupees((p.overtimeRatePerHourPaise / 100).toFixed(0));
                          setProfShiftHours(String(p.defaultShiftHours));
                          setProfileOpen(true);
                        }}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <ModalDialog
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        eyebrow="SALARY SCHEDULE"
        title="Configure Staff Payroll Profile"
      >
        <form onSubmit={handleSaveProfile}>
          <div className="form-field">
            <label htmlFor="pp-staff">Branch Staff Member</label>
            <select
              id="pp-staff"
              className="input"
              value={profUserId}
              onChange={(e) => setProfUserId(e.target.value)}
            >
              {branchStaff.map((s) => (
                <option key={s.userId} value={s.userId}>
                  {s.fullName} ({s.role})
                </option>
              ))}
            </select>
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="pp-base">Monthly Base Salary (₹)</label>
              <input
                id="pp-base"
                className="input"
                required
                value={profBaseRupees}
                onChange={(e) => setProfBaseRupees(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="pp-ot">Overtime Rate / Hour (₹)</label>
              <input
                id="pp-ot"
                className="input"
                required
                value={profOtRupees}
                onChange={(e) => setProfOtRupees(e.target.value)}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="pp-hrs">Standard Shift Duration (Hours)</label>
            <input
              id="pp-hrs"
              type="number"
              className="input"
              value={profShiftHours}
              onChange={(e) => setProfShiftHours(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setProfileOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingProf}>
              {savingProf ? 'Saving…' : 'Save Profile'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={runOpen}
        onClose={() => setRunOpen(false)}
        eyebrow="MONTHLY PAYROLL ENGINE"
        title="Create Monthly Payroll Run"
        subtitle={`Preview Net Payable: ${formatINR(previewRunNet)}`}
        maxWidthPx={680}
      >
        <form onSubmit={handleCreateRun}>
          <div className="grid-2" style={{ gap: 10, marginBottom: 10 }}>
            <div className="form-field">
              <label htmlFor="pr-month">Pay Month (YYYY-MM)</label>
              <input
                id="pr-month"
                className="input"
                required
                value={payMonth}
                onChange={(e) => setPayMonth(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="pr-notes">Cycle Notes</label>
              <input
                id="pr-notes"
                className="input"
                value={runNotes}
                onChange={(e) => setRunNotes(e.target.value)}
              />
            </div>
          </div>

          <div style={{ maxHeight: 280, overflowY: 'auto', display: 'grid', gap: 8 }}>
            {runDrafts.map((row) => (
              <div
                key={row.userId}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 70px 70px 90px 90px',
                  gap: 6,
                  alignItems: 'center',
                }}
              >
                <div style={{ fontSize: 12 }}>
                  <b>{row.fullName}</b>
                  <div style={{ color: 'var(--muted)' }}>{formatINR(row.baseSalaryPaise)}</div>
                </div>
                <input
                  aria-label={`Days worked for ${row.fullName}`}
                  type="number"
                  min={0}
                  max={31}
                  className="input"
                  value={row.daysWorked}
                  onChange={(e) =>
                    setRunDrafts((prev) =>
                      prev.map((d) =>
                        d.userId === row.userId
                          ? { ...d, daysWorked: Number.parseInt(e.target.value || '0', 10) || 0 }
                          : d,
                      ),
                    )
                  }
                />
                <input
                  aria-label={`Overtime hours for ${row.fullName}`}
                  type="number"
                  min={0}
                  className="input"
                  value={row.overtimeHours}
                  onChange={(e) =>
                    setRunDrafts((prev) =>
                      prev.map((d) =>
                        d.userId === row.userId
                          ? { ...d, overtimeHours: Number.parseInt(e.target.value || '0', 10) || 0 }
                          : d,
                      ),
                    )
                  }
                />
                <input
                  aria-label={`Bonus rupees for ${row.fullName}`}
                  className="input"
                  value={row.bonusRupees}
                  onChange={(e) =>
                    setRunDrafts((prev) =>
                      prev.map((d) =>
                        d.userId === row.userId ? { ...d, bonusRupees: e.target.value } : d,
                      ),
                    )
                  }
                  placeholder="Bonus ₹"
                />
                <input
                  aria-label={`Advances deducted rupees for ${row.fullName}`}
                  className="input"
                  value={row.advancesRupees}
                  onChange={(e) =>
                    setRunDrafts((prev) =>
                      prev.map((d) =>
                        d.userId === row.userId ? { ...d, advancesRupees: e.target.value } : d,
                      ),
                    )
                  }
                  placeholder="Adv ₹"
                />
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setRunOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingRun}>
              {savingRun ? 'Generating…' : 'Create Draft Run'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(payRun)}
        onClose={() => setPayRun(null)}
        eyebrow="PAYROLL DISBURSEMENT"
        title={payRun ? `Disburse Payroll ${payRun.payMonth}` : 'Mark Paid'}
        subtitle={
          payRun
            ? `Total Net Payable: ${formatINR(payRun.totalNetPaise)}. Locking prevents further edits.`
            : ''
        }
      >
        {payRun ? (
          <form onSubmit={handleMarkPaid}>
            <div className="form-field">
              <label htmlFor="pr-pay-ref">Bank Batch / NEFT Reference</label>
              <input
                id="pr-pay-ref"
                className="input"
                required
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setPayRun(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={transitioning}>
                {transitioning ? 'Disbursing…' : 'Mark Paid & Lock'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}
