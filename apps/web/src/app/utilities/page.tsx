'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  PAYMENT_METHODS,
  UTILITY_TYPES,
  formatINR,
  getIstBusinessDate,
  rupeesToPaise,
  type PaymentMethod,
  type UtilityBillStatus,
  type UtilityType,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { CHART_COLORS, ColumnBarChart, DonutChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface UtilityBillRecord {
  id: string;
  utilityType: UtilityType;
  providerName: string;
  billReference: string;
  billingMonth: string;
  dueDate: string;
  unitsConsumed: number | null;
  amountPaise: number;
  trailingAvgPaise: number;
  spikePct: number;
  isSpikeAlert: boolean;
  status: UtilityBillStatus;
  paymentMethod: PaymentMethod | null;
  paymentReference: string | null;
  recordedByUser: { fullName: string };
}

export default function UtilitiesPage() {
  const { activeBranchId } = useAuth();
  const [bills, setBills] = useState<UtilityBillRecord[]>([]);
  const [summary, setSummary] = useState({
    totalCount: 0,
    totalBilledPaise: 0,
    unpaidPaise: 0,
    spikeCount: 0,
  });
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [utilityType, setUtilityType] = useState<UtilityType>('ELECTRICITY');
  const [providerName, setProviderName] = useState('KSEB HT Commercial');
  const [billReference, setBillReference] = useState('');
  const [billingMonth, setBillingMonth] = useState(getIstBusinessDate().slice(0, 7));
  const [dueDate, setDueDate] = useState(getIstBusinessDate());
  const [unitsConsumed, setUnitsConsumed] = useState('4100');
  const [amountRupees, setAmountRupees] = useState('42000');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [payBill, setPayBill] = useState<UtilityBillRecord | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('BANK_TRANSFER');
  const [paymentRef, setPaymentRef] = useState('');
  const [paying, setPaying] = useState(false);

  const loadBills = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = typeFilter !== 'ALL' ? `?utilityType=${encodeURIComponent(typeFilter)}` : '';
      const res = await apiFetch<{
        bills: UtilityBillRecord[];
        summary: {
          totalCount: number;
          totalBilledPaise: number;
          unpaidPaise: number;
          spikeCount: number;
        };
      }>(`/utilities${qs}`);
      setBills(res.bills);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load utility bills.');
    } finally {
      setLoading(false);
    }
  }, [typeFilter]);

  useEffect(() => {
    loadBills();
  }, [loadBills, activeBranchId]);

  async function handleLogBill(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ bill: UtilityBillRecord }>('/utilities', {
        method: 'POST',
        body: JSON.stringify({
          utilityType,
          providerName: providerName.trim(),
          billReference: billReference.trim(),
          billingMonth,
          dueDate,
          ...(unitsConsumed.trim() ? { unitsConsumed: Number.parseInt(unitsConsumed, 10) } : {}),
          amountPaise: rupeesToPaise(amountRupees.trim() || '0'),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        }),
      });
      setAddOpen(false);
      setBillReference('');
      setNotes('');
      setBanner(
        res.bill.isSpikeAlert
          ? `Logged ${res.bill.billReference} — SPIKE ALERT (+${res.bill.spikePct}% vs trailing avg ${formatINR(res.bill.trailingAvgPaise)})!`
          : `Logged utility bill ${res.bill.billReference} (${formatINR(res.bill.amountPaise)}).`,
      );
      await loadBills();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log utility bill.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePayBill(e: React.FormEvent) {
    e.preventDefault();
    if (!payBill) return;
    setError(null);
    setBanner(null);
    setPaying(true);
    try {
      await apiFetch(`/utilities/${payBill.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod,
          ...(paymentRef.trim() ? { paymentReference: paymentRef.trim() } : {}),
        }),
      });
      setPayBill(null);
      setPaymentRef('');
      setBanner(`Marked utility bill ${payBill.billReference} as PAID.`);
      await loadBills();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark utility bill paid.');
    } finally {
      setPaying(false);
    }
  }

  const utilTypeTotals = new Map<string, { amountPaise: number; count: number }>();
  for (const b of bills) {
    const cur = utilTypeTotals.get(b.utilityType) ?? { amountPaise: 0, count: 0 };
    cur.amountPaise += b.amountPaise;
    cur.count += 1;
    utilTypeTotals.set(b.utilityType, cur);
  }
  const utilitySlices = Array.from(utilTypeTotals.entries())
    .sort((a, b) => b[1].amountPaise - a[1].amountPaise)
    .map(([uType, info], idx) => ({
      id: uType,
      label: uType.replace(/_/g, ' '),
      value: info.amountPaise,
      formattedValue: formatINR(info.amountPaise),
      sub: `${info.count} bill${info.count === 1 ? '' : 's'}`,
      color: CHART_COLORS[idx % CHART_COLORS.length]!,
    }));

  const recentUtilityBars = [...bills]
    .slice(0, 8)
    .reverse()
    .map((b) => ({
      label: `${b.utilityType.slice(0, 4)} ${b.billingMonth.slice(5)}`,
      value: b.amountPaise,
      formattedValue: formatINR(b.amountPaise),
      sub: b.isSpikeAlert ? `SPIKE +${b.spikePct}%` : b.providerName,
      color: b.isSpikeAlert ? '#c63737' : '#226ed8',
    }));

  return (
    <ErpShell breadcrumb="Billing & Finance · Utility Bills & Spike Alerts">
      <div className="heading">
        <div>
          <div className="eyebrow">CONSUMPTION TRACKING &amp; ANOMALY ALERTS</div>
          <h1>Utility Bills &amp; Spike Alerts</h1>
          <p>
            Automatically compares each electricity, commercial LPG/PNG, water, or diesel bill
            against the trailing 3-cycle average and flags &gt; 20% usage spikes.
          </p>
        </div>

        <div className="actions">
          <Link href="/expenses" className="btn">
            Operating Expenses
          </Link>
          <button type="button" className="btn primary" onClick={() => setAddOpen(true)}>
            ＋ Log Utility Bill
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
          <div className="label">Total Utility Spend</div>
          <div className="val">{formatINR(summary.totalBilledPaise)}</div>
          <div className="sub">{summary.totalCount} recorded utility cycles</div>
        </div>
        <div className="kpi">
          <div className="label">Unpaid Bills Due</div>
          <div className="val" style={{ color: summary.unpaidPaise > 0 ? '#b77400' : '#147a56' }}>
            {formatINR(summary.unpaidPaise)}
          </div>
          <div className="sub">Pending settlement</div>
        </div>
        <div className="kpi">
          <div className="label">Spike Alerts (&gt; 20%)</div>
          <div className="val" style={{ color: summary.spikeCount > 0 ? '#c63d3d' : '#147a56' }}>
            {summary.spikeCount}
          </div>
          <div className="sub">Investigate chillers / HVAC / gas leaks</div>
        </div>
        <div className="kpi">
          <div className="label">Tracked Meters</div>
          <div className="val">{UTILITY_TYPES.length}</div>
          <div className="sub">Power, LPG, PNG, Water, Net, DG Fuel</div>
        </div>
      </div>

      <div className="charts-grid">
        <section className="panel">
          <DonutChart
            title="Utility Spend Breakdown"
            subtitle="Share across electricity, LPG/PNG, water & generator fuel"
            slices={utilitySlices}
            centerValue={formatINR(summary.totalBilledPaise)}
            centerLabel="Total Spend"
            emptyLabel="Log utility bills to visualize energy & gas spend mix."
          />
        </section>
        <section className="panel">
          <ColumnBarChart
            title="Recent Utility Cycles & Spike Alerts"
            subtitle="Bills exceeding 20% over trailing average highlight in red"
            data={recentUtilityBars}
            defaultColor="#226ed8"
            height={196}
            emptyLabel="Recorded utility billing cycles will graph here."
          />
        </section>
      </div>

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 id="util-table-heading">Utility Register ({bills.length})</h2>
            <p>Duplicate provider bill references are blocked per branch</p>
          </div>
          <select
            aria-label="Filter utility bills by type"
            className="input"
            style={{ width: 200 }}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="ALL">All Utilities</option>
            {UTILITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <p>Loading utility bills…</p>
        ) : (
          <div tabIndex={0} role="region" aria-labelledby="util-table-heading" className="table-wrapper">
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Bill Ref &amp; Type</th>
                  <th>Provider &amp; Month</th>
                  <th>Units</th>
                  <th>Amount</th>
                  <th>vs 3-Bill Avg</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {bills.map((b) => (
                  <tr key={b.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{b.billReference}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                          {b.utilityType}
                        </div>
                      </div>
                    </th>
                    <td data-label="Provider & Month">
                      <span>
                        {b.providerName} · {b.billingMonth}
                      </span>
                    </td>
                    <td data-label="Units">{b.unitsConsumed ?? '—'}</td>
                    <td data-label="Amount">
                      <b>{formatINR(b.amountPaise)}</b>
                    </td>
                    <td data-label="vs 3-Bill Avg">
                      {b.isSpikeAlert ? (
                        <span className="status danger">
                          SPIKE +{b.spikePct}% (Avg {formatINR(b.trailingAvgPaise)})
                        </span>
                      ) : (
                        <span>
                          {b.spikePct >= 0 ? '+' : ''}
                          {b.spikePct}%
                        </span>
                      )}
                    </td>
                    <td data-label="Status">
                      <span className={`status ${b.status === 'PENDING' ? 'warn' : ''}`}>
                        {b.status}
                      </span>
                    </td>
                    <td data-label="Action">
                      {b.status !== 'PAID' ? (
                        <button
                          type="button"
                          className="btn primary"
                          style={{ height: 28, fontSize: 11 }}
                          onClick={() => setPayBill(b)}
                        >
                          Mark Paid
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {b.paymentReference ?? b.paymentMethod ?? 'Paid'}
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

      <ModalDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        eyebrow="UTILITY METERING"
        title="Log Utility Bill"
      >
        <form onSubmit={handleLogBill}>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="ut-type">Utility Type</label>
              <select
                id="ut-type"
                className="input"
                value={utilityType}
                onChange={(e) => setUtilityType(e.target.value as UtilityType)}
              >
                {UTILITY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="ut-month">Billing Month (YYYY-MM)</label>
              <input
                id="ut-month"
                className="input"
                required
                value={billingMonth}
                onChange={(e) => setBillingMonth(e.target.value)}
              />
            </div>
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="ut-prov">Provider Name</label>
              <input
                id="ut-prov"
                className="input"
                required
                value={providerName}
                onChange={(e) => setProviderName(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="ut-ref">Bill Reference #</label>
              <input
                id="ut-ref"
                className="input"
                required
                value={billReference}
                onChange={(e) => setBillReference(e.target.value)}
              />
            </div>
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="ut-amt">Amount (₹)</label>
              <input
                id="ut-amt"
                className="input"
                required
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="ut-units">Units Consumed (Optional)</label>
              <input
                id="ut-units"
                type="number"
                className="input"
                value={unitsConsumed}
                onChange={(e) => setUnitsConsumed(e.target.value)}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="ut-due">Due Date</label>
            <input
              id="ut-due"
              type="date"
              className="input"
              required
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="ut-notes">Notes</label>
            <input
              id="ut-notes"
              className="input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Saving…' : 'Record Utility Bill'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(payBill)}
        onClose={() => setPayBill(null)}
        eyebrow="SETTLE UTILITY"
        title={payBill ? `Pay ${payBill.billReference}` : 'Pay Utility Bill'}
        subtitle={payBill ? `${payBill.providerName} · ${formatINR(payBill.amountPaise)}` : ''}
      >
        {payBill ? (
          <form onSubmit={handlePayBill}>
            <div className="form-field">
              <label htmlFor="ut-pay-method">Payment Method</label>
              <select
                id="ut-pay-method"
                className="input"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="ut-pay-ref">Transaction / NEFT Reference</label>
              <input
                id="ut-pay-ref"
                className="input"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setPayBill(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={paying}>
                {paying ? 'Settling…' : 'Mark Bill Paid'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}
