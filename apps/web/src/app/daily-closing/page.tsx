'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ABAC_THRESHOLDS,
  INR_DENOMINATIONS,
  formatINR,
  getIstBusinessDate,
  rupeesToPaise,
  sumCashDenominations,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface LiveCashSummary {
  businessDate: string;
  cashSalesPaise: number;
  upiSalesPaise: number;
  cardSalesPaise: number;
  otherSalesPaise: number;
  cashRefundsPaise: number;
  drawerExpensesPaise: number;
}

interface DrawerExpenseRecord {
  id: string;
  businessDate: string;
  category: string;
  description: string;
  amountPaise: number;
  paidFromDrawer: boolean;
  receiptRef: string | null;
  createdAt: string;
  recordedByUser?: { fullName: string };
}

interface DailyClosingRecord {
  id: string;
  businessDate: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  openingFloatPaise: number;
  cashSalesPaise: number;
  upiSalesPaise: number;
  cardSalesPaise: number;
  cashRefundsPaise: number;
  drawerExpensesPaise: number;
  expectedCashPaise: number;
  countedCashPaise: number;
  variancePaise: number;
  notes: string | null;
  reviewNotes: string | null;
  submittedByUser?: { fullName: string };
  approvedByUser?: { fullName: string } | null;
}

const DEFAULT_DENOM_COUNTS: Record<string, number> = {
  '500': 0,
  '200': 0,
  '100': 0,
  '50': 0,
  '20': 0,
  '10': 0,
  '5': 0,
  '2': 0,
  '1': 0,
};

export default function DailyClosingPage() {
  const { activeBranchId, user, can } = useAuth();
  const [businessDate, setBusinessDate] = useState(getIstBusinessDate());
  const [liveSummary, setLiveSummary] = useState<LiveCashSummary | null>(null);
  const [drawerExpenses, setDrawerExpenses] = useState<DrawerExpenseRecord[]>([]);
  const [closings, setClosings] = useState<DailyClosingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Closing submit form state
  const [openingFloatRupees, setOpeningFloatRupees] = useState('5000');
  const [denominations, setDenominations] = useState<Record<string, number>>(DEFAULT_DENOM_COUNTS);
  const [coinsRupees, setCoinsRupees] = useState('0');
  const [closingNotes, setClosingNotes] = useState('');
  const [submittingClosing, setSubmittingClosing] = useState(false);

  // Drawer Expense modal state
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expCategory, setExpCategory] = useState('Ice & Kitchen Supplies');
  const [expDesc, setExpDesc] = useState('');
  const [expRupees, setExpRupees] = useState('');
  const [expRef, setExpRef] = useState('');
  const [expPaidFromDrawer, setExpPaidFromDrawer] = useState(true);
  const [savingExpense, setSavingExpense] = useState(false);

  // Review modal state
  const [reviewClosing, setReviewClosing] = useState<DailyClosingRecord | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewPin, setReviewPin] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        businessDate: string;
        liveSummary: LiveCashSummary;
        drawerExpenses: DrawerExpenseRecord[];
        closings: DailyClosingRecord[];
      }>(`/closings?businessDate=${encodeURIComponent(businessDate)}`);
      setLiveSummary(res.liveSummary);
      setDrawerExpenses(res.drawerExpenses);
      setClosings(res.closings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load daily closing ledger.');
    } finally {
      setLoading(false);
    }
  }, [businessDate]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, activeBranchId]);

  let openingFloatPaise = 0;
  try {
    openingFloatPaise = Math.max(0, rupeesToPaise(openingFloatRupees.trim() || '0'));
  } catch {
    openingFloatPaise = 0;
  }

  let coinsPaise = 0;
  try {
    coinsPaise = Math.max(0, rupeesToPaise(coinsRupees.trim() || '0'));
  } catch {
    coinsPaise = 0;
  }

  const countedCashPaise = sumCashDenominations(denominations, coinsPaise);
  const expectedCashPaise = liveSummary
    ? openingFloatPaise +
      liveSummary.cashSalesPaise -
      liveSummary.cashRefundsPaise -
      liveSummary.drawerExpensesPaise
    : openingFloatPaise;
  const variancePaise = countedCashPaise - expectedCashPaise;
  const currentDateClosing = closings.find((c) => c.businessDate === businessDate);
  const isDateLocked =
    currentDateClosing?.status === 'APPROVED' || currentDateClosing?.status === 'SUBMITTED';

  async function handleSubmitClosing(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSubmittingClosing(true);

    try {
      const res = await apiFetch<{ closing: DailyClosingRecord }>('/closings/submit', {
        method: 'POST',
        body: JSON.stringify({
          businessDate,
          openingFloatPaise,
          denominations,
          coinsPaise,
          notes: closingNotes.trim() || undefined,
        }),
      });
      setBanner(
        `Submitted Daily Closing for ${res.closing.businessDate} (Variance: ${formatINR(res.closing.variancePaise)}).`,
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit daily closing.');
    } finally {
      setSubmittingClosing(false);
    }
  }

  async function handleAddDrawerExpense(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSavingExpense(true);

    try {
      await apiFetch('/closings/drawer-expenses', {
        method: 'POST',
        body: JSON.stringify({
          businessDate,
          category: expCategory.trim(),
          description: expDesc.trim(),
          amountPaise: rupeesToPaise(expRupees.trim()),
          paidFromDrawer: expPaidFromDrawer,
          ...(expRef.trim() ? { receiptRef: expRef.trim() } : {}),
        }),
      });
      setExpenseModalOpen(false);
      setExpDesc('');
      setExpRupees('');
      setExpRef('');
      setBanner(`Recorded petty cash drawer expense for ${businessDate}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record drawer expense.');
    } finally {
      setSavingExpense(false);
    }
  }

  async function handleReviewClosing(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewClosing) return;
    setError(null);
    setBanner(null);
    setSubmittingReview(true);

    try {
      const res = await apiFetch<{ closing: DailyClosingRecord }>(
        `/closings/${reviewClosing.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision: reviewDecision,
            ...(reviewNotes.trim() ? { reviewNotes: reviewNotes.trim() } : {}),
            ...(reviewPin.trim() ? { managerPin: reviewPin.trim() } : {}),
          }),
        },
      );
      setReviewClosing(null);
      setReviewNotes('');
      setReviewPin('');
      setBanner(
        `Daily Closing for ${res.closing.businessDate} marked ${res.closing.status}.`,
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to review daily closing.');
    } finally {
      setSubmittingReview(false);
    }
  }

  const reviewNeedsPin =
    reviewClosing &&
    reviewDecision === 'APPROVED' &&
    user?.activeRole === 'ACCOUNTANT' &&
    Math.abs(reviewClosing.variancePaise) > ABAC_THRESHOLDS.MAX_SELF_CLOSING_VARIANCE_PAISE;

  return (
    <ErpShell breadcrumb="Billing & Finance · Daily Closing">
      <div className="heading">
        <div>
          <div className="eyebrow">CASH DRAWER RECONCILIATION &amp; IMMUTABLE SIGN-OFF</div>
          <h1>Daily Cash Closing</h1>
          <p>
            Expected Cash = Opening Float + Cash Sales − Cash Refunds − Drawer Expenses. Approved
            closings are permanently archived and locked.
          </p>
        </div>

        <div className="actions">
          <input
            aria-label="Business Date"
            type="date"
            className="input"
            style={{ width: 155 }}
            value={businessDate}
            onChange={(e) => setBusinessDate(e.target.value)}
          />
          {can('closing:submit') && currentDateClosing?.status !== 'APPROVED' ? (
            <button type="button" className="btn" onClick={() => setExpenseModalOpen(true)}>
              ＋ Drawer Expense
            </button>
          ) : null}
          <Link href="/billing" className="btn">
            Billing Register
          </Link>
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
          <div className="label">Cash Sales (IST Day)</div>
          <div className="val" style={{ color: '#147a56' }}>
            {formatINR(liveSummary?.cashSalesPaise ?? 0)}
          </div>
          <div className="sub">
            UPI {formatINR(liveSummary?.upiSalesPaise ?? 0)} · Card{' '}
            {formatINR(liveSummary?.cardSalesPaise ?? 0)}
          </div>
        </div>
        <div className="kpi">
          <div className="label">Cash Refunds &amp; Payouts</div>
          <div className="val" style={{ color: '#c63d3d' }}>
            −{formatINR((liveSummary?.cashRefundsPaise ?? 0) + (liveSummary?.drawerExpensesPaise ?? 0))}
          </div>
          <div className="sub">
            Refunds {formatINR(liveSummary?.cashRefundsPaise ?? 0)} · Expenses{' '}
            {formatINR(liveSummary?.drawerExpensesPaise ?? 0)}
          </div>
        </div>
        <div className="kpi">
          <div className="label">Expected Drawer Cash</div>
          <div className="val">{formatINR(expectedCashPaise)}</div>
          <div className="sub">Includes {formatINR(openingFloatPaise)} opening float</div>
        </div>
        <div className="kpi">
          <div className="label">Counted vs Expected Variance</div>
          <div
            className="val"
            style={{
              color:
                variancePaise === 0
                  ? '#147a56'
                  : Math.abs(variancePaise) > ABAC_THRESHOLDS.MAX_SELF_CLOSING_VARIANCE_PAISE
                    ? '#c63d3d'
                    : '#b77400',
            }}
          >
            {variancePaise >= 0 ? '+' : '−'}
            {formatINR(Math.abs(variancePaise))}
          </div>
          <div className="sub">Counted total: {formatINR(countedCashPaise)}</div>
        </div>
      </div>

      <div className="grid-2" style={{ gap: 16, marginBottom: 16 }}>
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2>INR Cash Denomination Counter ({businessDate})</h2>
              <p>
                {currentDateClosing
                  ? `Status for ${businessDate}: ${currentDateClosing.status}`
                  : 'Enter note counts to submit shift closing'}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitClosing}>
            <div className="grid-2" style={{ gap: 10, marginBottom: 12 }}>
              <div className="form-field">
                <label htmlFor="close-float">Opening Float (₹)</label>
                <input
                  id="close-float"
                  className="input"
                  disabled={isDateLocked}
                  value={openingFloatRupees}
                  onChange={(e) => setOpeningFloatRupees(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="close-coins">Loose Coins (₹)</label>
                <input
                  id="close-coins"
                  className="input"
                  disabled={isDateLocked}
                  value={coinsRupees}
                  onChange={(e) => setCoinsRupees(e.target.value)}
                />
              </div>
            </div>

            <div className="denom-grid" style={{ marginBottom: 12 }}>
              {INR_DENOMINATIONS.map((denom) => {
                const key = String(denom);
                const qty = denominations[key] ?? 0;
                return (
                  <div key={key} className="denom-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <b>₹{denom}</b>
                      <span style={{ color: 'var(--muted)' }}>{formatINR(denom * 100 * qty)}</span>
                    </div>
                    <input
                      aria-label={`Quantity of ₹${denom} notes`}
                      type="number"
                      min={0}
                      max={100000}
                      disabled={isDateLocked}
                      className="input"
                      value={qty}
                      onChange={(e) =>
                        setDenominations((prev) => ({
                          ...prev,
                          [key]: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                        }))
                      }
                    />
                  </div>
                );
              })}
            </div>

            <div className="form-field">
              <label htmlFor="close-notes">Shift Handover Notes</label>
              <input
                id="close-notes"
                className="input"
                disabled={isDateLocked}
                value={closingNotes}
                onChange={(e) => setClosingNotes(e.target.value)}
                placeholder="Explain any excess or shortage"
              />
            </div>

            {Math.abs(variancePaise) > ABAC_THRESHOLDS.MAX_SELF_CLOSING_VARIANCE_PAISE ? (
              <div className="error-box" style={{ marginTop: 10 }}>
                Variance exceeds ₹100 self-closing tolerance. Manager or Owner review is required.
              </div>
            ) : null}

            <button
              type="submit"
              className="btn primary"
              style={{ width: '100%', height: 40, marginTop: 12 }}
              disabled={isDateLocked || submittingClosing || !can('closing:submit')}
            >
              {currentDateClosing?.status === 'APPROVED'
                ? 'Closing Approved & Permanently Locked'
                : currentDateClosing?.status === 'SUBMITTED'
                  ? 'Awaiting Manager Review'
                  : submittingClosing
                    ? 'Submitting…'
                    : 'Submit Daily Closing for Review'}
            </button>
          </form>
        </section>

        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="drawer-exp-heading">Drawer Expenses ({drawerExpenses.length})</h2>
              <p>Petty-cash payouts deducted from {businessDate} expected cash</p>
            </div>
          </div>

          {drawerExpenses.length === 0 ? (
            <p>No drawer payouts recorded on {businessDate}.</p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="drawer-exp-heading"
              className="table-wrapper"
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Description</th>
                    <th>Amount</th>
                    <th>Recorded By</th>
                  </tr>
                </thead>
                <tbody>
                  {drawerExpenses.map((exp) => (
                    <tr key={exp.id}>
                      <th scope="row">{exp.category}</th>
                      <td data-label="Description">
                        <span>
                          {exp.description}
                          {exp.receiptRef ? ` (${exp.receiptRef})` : ''}
                        </span>
                      </td>
                      <td data-label="Amount">
                        <b>{formatINR(exp.amountPaise)}</b>
                      </td>
                      <td data-label="Recorded By">{exp.recordedByUser?.fullName ?? 'Staff'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12 }}>
          <div>
            <h2 id="closing-history-heading">Daily Closing History ({closings.length})</h2>
            <p>Approve submitted drawer counts to cryptographically seal the day</p>
          </div>
        </div>

        {loading ? (
          <p>Loading closing records…</p>
        ) : closings.length === 0 ? (
          <p>No daily closings submitted yet.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="closing-history-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Business Date</th>
                  <th>Cash / UPI / Card</th>
                  <th>Expected Cash</th>
                  <th>Counted Cash</th>
                  <th>Variance</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {closings.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      <span className="id">{c.businessDate}</span>
                    </th>
                    <td data-label="Cash / UPI / Card">
                      <span>
                        {formatINR(c.cashSalesPaise)} / {formatINR(c.upiSalesPaise)} /{' '}
                        {formatINR(c.cardSalesPaise)}
                      </span>
                    </td>
                    <td data-label="Expected Cash">{formatINR(c.expectedCashPaise)}</td>
                    <td data-label="Counted Cash">{formatINR(c.countedCashPaise)}</td>
                    <td data-label="Variance">
                      <b style={{ color: c.variancePaise === 0 ? '#147a56' : '#c63d3d' }}>
                        {c.variancePaise >= 0 ? '+' : '−'}
                        {formatINR(Math.abs(c.variancePaise))}
                      </b>
                    </td>
                    <td data-label="Status">
                      <span
                        className={`status ${
                          c.status === 'REJECTED'
                            ? 'danger'
                            : c.status === 'SUBMITTED'
                              ? 'warn'
                              : ''
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td data-label="Action">
                      {c.status === 'SUBMITTED' && can('closing:approve') ? (
                        <button
                          type="button"
                          className="btn primary"
                          style={{ height: 28, fontSize: 11 }}
                          onClick={() => {
                            setReviewClosing(c);
                            setReviewDecision('APPROVED');
                          }}
                        >
                          Review
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {c.approvedByUser ? `By ${c.approvedByUser.fullName}` : '—'}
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
        open={expenseModalOpen}
        onClose={() => setExpenseModalOpen(false)}
        eyebrow="PETTY CASH DRAWER"
        title={`Add Drawer Expense (${businessDate})`}
      >
        <form onSubmit={handleAddDrawerExpense}>
          <div className="form-field">
            <label htmlFor="exp-cat">Category</label>
            <input
              id="exp-cat"
              className="input"
              required
              value={expCategory}
              onChange={(e) => setExpCategory(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="exp-desc">Description</label>
            <input
              id="exp-desc"
              className="input"
              required
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              placeholder="e.g. Ice block / coriander bunch"
            />
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="exp-amt">Amount (₹)</label>
              <input
                id="exp-amt"
                className="input"
                required
                value={expRupees}
                onChange={(e) => setExpRupees(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="exp-ref">Receipt Ref (Optional)</label>
              <input
                id="exp-ref"
                className="input"
                value={expRef}
                onChange={(e) => setExpRef(e.target.value)}
              />
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginTop: 8 }}>
            <input
              type="checkbox"
              checked={expPaidFromDrawer}
              onChange={(e) => setExpPaidFromDrawer(e.target.checked)}
            />
            Paid directly from cash drawer (deduct from expected cash)
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setExpenseModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingExpense}>
              {savingExpense ? 'Saving…' : 'Save Expense'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(reviewClosing)}
        onClose={() => setReviewClosing(null)}
        eyebrow="MANAGER SIGN-OFF"
        title={reviewClosing ? `Review ${reviewClosing.businessDate}` : 'Review Closing'}
        subtitle="Approving permanently locks this business date against further edits."
      >
        {reviewClosing ? (
          <form onSubmit={handleReviewClosing}>
            <div className="line">
              <span>Expected Cash</span>
              <b>{formatINR(reviewClosing.expectedCashPaise)}</b>
            </div>
            <div className="line">
              <span>Counted Cash</span>
              <b>{formatINR(reviewClosing.countedCashPaise)}</b>
            </div>
            <div className="line">
              <span>Variance</span>
              <b style={{ color: reviewClosing.variancePaise === 0 ? '#147a56' : '#c63d3d' }}>
                {reviewClosing.variancePaise >= 0 ? '+' : '−'}
                {formatINR(Math.abs(reviewClosing.variancePaise))}
              </b>
            </div>

            <div className="form-field" style={{ marginTop: 10 }}>
              <label htmlFor="rev-dec">Decision</label>
              <select
                id="rev-dec"
                className="input"
                value={reviewDecision}
                onChange={(e) => setReviewDecision(e.target.value as 'APPROVED' | 'REJECTED')}
              >
                <option value="APPROVED">Approve &amp; Lock Day</option>
                <option value="REJECTED">Reject (Return for Recount)</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="rev-notes">Review Notes</label>
              <input
                id="rev-notes"
                className="input"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
              />
            </div>

            {reviewNeedsPin ? (
              <div className="form-field" style={{ background: 'var(--amber-soft)', padding: 10, borderRadius: 8 }}>
                <label htmlFor="rev-pin" style={{ color: '#8a5600' }}>
                  Manager/Owner PIN Override Required (Variance &gt; ₹100)
                </label>
                <input
                  id="rev-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  className="input"
                  value={reviewPin}
                  onChange={(e) => setReviewPin(e.target.value)}
                />
              </div>
            ) : null}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setReviewClosing(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submittingReview}>
                {submittingReview ? 'Saving…' : 'Confirm Decision'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}
