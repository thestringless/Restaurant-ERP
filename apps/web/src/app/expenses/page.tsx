'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_MANAGER_APPROVAL_LIMIT_PAISE,
  PAYMENT_METHODS,
  formatINR,
  getIstBusinessDate,
  rupeesToPaise,
  type ExpenseCategory,
  type ExpenseStatus,
  type PaymentMethod,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { CHART_COLORS, DonutChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface ExpenseRecord {
  id: string;
  expenseNumber: string;
  financialYear: string;
  category: ExpenseCategory;
  status: ExpenseStatus;
  vendorName: string;
  description: string;
  expenseDate: string;
  amountPaise: number;
  taxPaise: number;
  totalPaise: number;
  paymentMethod: PaymentMethod | null;
  receiptRef: string | null;
  reviewNotes: string | null;
  createdByUser: { fullName: string };
  approvedByUser: { fullName: string } | null;
}

export default function ExpensesPage() {
  const { activeBranchId, user, can } = useAuth();
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [summary, setSummary] = useState({
    totalCount: 0,
    pendingPaise: 0,
    approvedUnpaidPaise: 0,
    paidPaise: 0,
  });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [category, setCategory] = useState<ExpenseCategory>('CLEANING_HYGIENE');
  const [vendorName, setVendorName] = useState('');
  const [description, setDescription] = useState('');
  const [expenseDate, setExpenseDate] = useState(getIstBusinessDate());
  const [amountRupees, setAmountRupees] = useState('1500');
  const [taxRupees, setTaxRupees] = useState('0');
  const [receiptRef, setReceiptRef] = useState('');
  const [saving, setSaving] = useState(false);

  const [reviewExp, setReviewExp] = useState<ExpenseRecord | null>(null);
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED' | 'PAID'>('APPROVED');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('BANK_TRANSFER');
  const [reviewNotes, setReviewNotes] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = statusFilter !== 'ALL' ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiFetch<{
        expenses: ExpenseRecord[];
        summary: {
          totalCount: number;
          pendingPaise: number;
          approvedUnpaidPaise: number;
          paidPaise: number;
        };
      }>(`/expenses${qs}`);
      setExpenses(res.expenses);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load operating expenses.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses, activeBranchId]);

  async function handleCreateExpense(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ expense: ExpenseRecord }>('/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category,
          vendorName: vendorName.trim(),
          description: description.trim(),
          expenseDate,
          amountPaise: rupeesToPaise(amountRupees.trim() || '0'),
          taxPaise: rupeesToPaise(taxRupees.trim() || '0'),
          ...(receiptRef.trim() ? { receiptRef: receiptRef.trim() } : {}),
        }),
      });
      setCreateOpen(false);
      setVendorName('');
      setDescription('');
      setReceiptRef('');
      setBanner(
        `Submitted expense ${res.expense.expenseNumber} (${formatINR(res.expense.totalPaise)}) for approval.`,
      );
      await loadExpenses();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create operating expense.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReviewExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewExp) return;
    setError(null);
    setBanner(null);
    setSubmittingReview(true);
    try {
      const res = await apiFetch<{ expense: ExpenseRecord }>(
        `/expenses/${reviewExp.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision,
            ...(decision === 'PAID' ? { paymentMethod: payMethod } : {}),
            ...(reviewNotes.trim() ? { notes: reviewNotes.trim() } : {}),
          }),
        },
      );
      setReviewExp(null);
      setReviewNotes('');
      setBanner(`Expense ${res.expense.expenseNumber} updated to ${res.expense.status}.`);
      await loadExpenses();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update operating expense.');
    } finally {
      setSubmittingReview(false);
    }
  }

  let previewTotal = 0;
  try {
    previewTotal = rupeesToPaise(amountRupees || '0') + rupeesToPaise(taxRupees || '0');
  } catch {
    previewTotal = 0;
  }

  const expCatTotals = new Map<string, { totalPaise: number; count: number }>();
  for (const exp of expenses) {
    if (exp.status === 'REJECTED') continue;
    const cur = expCatTotals.get(exp.category) ?? { totalPaise: 0, count: 0 };
    cur.totalPaise += exp.totalPaise;
    cur.count += 1;
    expCatTotals.set(exp.category, cur);
  }
  const expenseCategorySlices = Array.from(expCatTotals.entries())
    .sort((a, b) => b[1].totalPaise - a[1].totalPaise)
    .slice(0, 6)
    .map(([cat, info], idx) => ({
      id: cat,
      label: cat.replace(/_/g, ' '),
      value: info.totalPaise,
      formattedValue: formatINR(info.totalPaise),
      sub: `${info.count} bill${info.count === 1 ? '' : 's'}`,
      color: CHART_COLORS[idx % CHART_COLORS.length]!,
    }));
  const totalVisibleSpendPaise = Array.from(expCatTotals.values()).reduce(
    (s, v) => s + v.totalPaise,
    0,
  );

  const expensePipelineSlices = [
    {
      id: 'paid',
      label: 'Paid & Settled',
      value: summary.paidPaise,
      formattedValue: formatINR(summary.paidPaise),
      color: '#118a63',
    },
    {
      id: 'approved',
      label: 'Approved (Unpaid)',
      value: summary.approvedUnpaidPaise,
      formattedValue: formatINR(summary.approvedUnpaidPaise),
      color: '#226ed8',
    },
    {
      id: 'pending',
      label: 'Awaiting Approval',
      value: summary.pendingPaise,
      formattedValue: formatINR(summary.pendingPaise),
      color: '#e08e24',
    },
  ];

  return (
    <ErpShell breadcrumb="Billing & Finance · Operating Expenses">
      <div className="heading">
        <div>
          <div className="eyebrow">OPERATING OVERHEADS &amp; APPROVALS</div>
          <h1>Operating Expenses</h1>
          <p>
            Track branch overheads and vendor GST bills. Managers and Accountants approve up to
            ₹15,000; higher totals route to the Owner and lock permanently once paid.
          </p>
        </div>

        <div className="actions">
          <Link href="/utilities" className="btn">
            Utility Bills
          </Link>
          <Link href="/payroll" className="btn">
            Labour &amp; Payroll
          </Link>
          {can('expense:create') ? (
            <button type="button" className="btn primary" onClick={() => setCreateOpen(true)}>
              ＋ Record Expense
            </button>
          ) : null}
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
          <div className="label">Awaiting Approval</div>
          <div className="val" style={{ color: '#b77400' }}>
            {formatINR(summary.pendingPaise)}
          </div>
          <div className="sub">Pending Manager / Owner sign-off</div>
        </div>
        <div className="kpi">
          <div className="label">Approved Unpaid</div>
          <div className="val">{formatINR(summary.approvedUnpaidPaise)}</div>
          <div className="sub">Ready for bank / UPI payout</div>
        </div>
        <div className="kpi">
          <div className="label">Paid &amp; Locked</div>
          <div className="val" style={{ color: '#147a56' }}>
            {formatINR(summary.paidPaise)}
          </div>
          <div className="sub">Finalized &amp; archived ledger</div>
        </div>
        <div className="kpi">
          <div className="label">Manager Approval Cap</div>
          <div className="val">{formatINR(EXPENSE_MANAGER_APPROVAL_LIMIT_PAISE)}</div>
          <div className="sub">Higher bills escalate to Owner</div>
        </div>
      </div>

      <div className="charts-grid">
        <section className="panel">
          <DonutChart
            title="Expense Spend by Category"
            subtitle="Distribution of approved, pending & paid branch overheads"
            slices={expenseCategorySlices}
            centerValue={formatINR(totalVisibleSpendPaise)}
            centerLabel="Total Spend"
            emptyLabel="Record branch expenses to visualize spend categories."
          />
        </section>
        <section className="panel">
          <DonutChart
            title="Payout & Approval Pipeline"
            subtitle="Settled expenses vs awaiting approval or disbursement"
            slices={expensePipelineSlices}
            centerValue={formatINR(
              summary.paidPaise + summary.approvedUnpaidPaise + summary.pendingPaise,
            )}
            centerLabel="Pipeline"
            emptyLabel="Submitted bills will populate the approval pipeline."
          />
        </section>
      </div>

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 id="exp-table-heading">Branch Expenses ({expenses.length})</h2>
            <p>Settled bills are archived and locked against edits</p>
          </div>
          <select
            aria-label="Filter expenses by status"
            className="input"
            style={{ width: 190 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING_APPROVAL">Pending Approval</option>
            <option value="APPROVED">Approved (Unpaid)</option>
            <option value="PAID">Paid</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </div>

        {loading ? (
          <p>Loading operating expenses…</p>
        ) : expenses.length === 0 ? (
          <p>No operating expenses found for this branch filter.</p>
        ) : (
          <div tabIndex={0} role="region" aria-labelledby="exp-table-heading" className="table-wrapper">
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Expense #</th>
                  <th>Category</th>
                  <th>Vendor &amp; Description</th>
                  <th>Date</th>
                  <th>Total (Incl. Tax)</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {expenses.map((exp) => (
                  <tr key={exp.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{exp.expenseNumber}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                          {exp.createdByUser.fullName}
                        </div>
                      </div>
                    </th>
                    <td data-label="Category">{exp.category}</td>
                    <td data-label="Vendor & Description">
                      <div>
                        <b>{exp.vendorName}</b>
                        <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{exp.description}</div>
                      </div>
                    </td>
                    <td data-label="Date">{exp.expenseDate}</td>
                    <td data-label="Total (Incl. Tax)">
                      <b>{formatINR(exp.totalPaise)}</b>
                    </td>
                    <td data-label="Status">
                      <span
                        className={`status ${
                          exp.status === 'REJECTED'
                            ? 'danger'
                            : exp.status === 'PENDING_APPROVAL'
                              ? 'warn'
                              : ''
                        }`}
                      >
                        {exp.status}
                      </span>
                    </td>
                    <td data-label="Action">
                      {can('expense:approve') &&
                      (exp.status === 'PENDING_APPROVAL' || exp.status === 'APPROVED') ? (
                        <button
                          type="button"
                          className="btn primary"
                          style={{ height: 28, fontSize: 11 }}
                          onClick={() => {
                            setReviewExp(exp);
                            setDecision(exp.status === 'APPROVED' ? 'PAID' : 'APPROVED');
                          }}
                        >
                          {exp.status === 'APPROVED' ? 'Mark Paid' : 'Review'}
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {exp.approvedByUser ? `By ${exp.approvedByUser.fullName}` : '—'}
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
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        eyebrow="OPERATING OVERHEAD"
        title="Record Operating Expense"
        subtitle={`Estimated Total: ${formatINR(previewTotal)}${
          previewTotal > EXPENSE_MANAGER_APPROVAL_LIMIT_PAISE ? ' · Owner Approval Required' : ''
        }`}
      >
        <form onSubmit={handleCreateExpense}>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="exp-cat">Category</label>
              <select
                id="exp-cat"
                className="input"
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="exp-date">Expense Date</label>
              <input
                id="exp-date"
                type="date"
                className="input"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="exp-vendor">Vendor / Payee</label>
            <input
              id="exp-vendor"
              className="input"
              required
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="exp-desc">Description</label>
            <input
              id="exp-desc"
              className="input"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="exp-amt">Base Amount (₹)</label>
              <input
                id="exp-amt"
                className="input"
                required
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="exp-tax">Input Tax GST (₹)</label>
              <input
                id="exp-tax"
                className="input"
                value={taxRupees}
                onChange={(e) => setTaxRupees(e.target.value)}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="exp-ref">Receipt / Invoice Ref</label>
            <input
              id="exp-ref"
              className="input"
              value={receiptRef}
              onChange={(e) => setReceiptRef(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Submitting…' : 'Submit Expense'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(reviewExp)}
        onClose={() => setReviewExp(null)}
        eyebrow="APPROVAL & PAYOUT"
        title={reviewExp ? reviewExp.expenseNumber : 'Review Expense'}
        subtitle={
          reviewExp
            ? `${reviewExp.vendorName} · ${formatINR(reviewExp.totalPaise)}${
                reviewExp.totalPaise > EXPENSE_MANAGER_APPROVAL_LIMIT_PAISE &&
                user?.activeRole !== 'OWNER'
                  ? ' · Exceeds ₹15k Limit (Requires Owner Role)'
                  : ''
              }`
            : ''
        }
      >
        {reviewExp ? (
          <form onSubmit={handleReviewExpense}>
            <div className="form-field">
              <label htmlFor="rev-exp-dec">Action</label>
              <select
                id="rev-exp-dec"
                className="input"
                value={decision}
                onChange={(e) =>
                  setDecision(e.target.value as 'APPROVED' | 'REJECTED' | 'PAID')
                }
              >
                {reviewExp.status === 'PENDING_APPROVAL' ? (
                  <>
                    <option value="APPROVED">Approve Expense</option>
                    <option value="REJECTED">Reject Expense</option>
                  </>
                ) : (
                  <option value="PAID">Mark Paid &amp; Lock</option>
                )}
              </select>
            </div>
            {decision === 'PAID' ? (
              <div className="form-field">
                <label htmlFor="rev-exp-pay">Payment Method</label>
                <select
                  id="rev-exp-pay"
                  className="input"
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="form-field">
              <label htmlFor="rev-exp-notes">Notes</label>
              <input
                id="rev-exp-notes"
                className="input"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setReviewExp(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submittingReview}>
                {submittingReview ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}
