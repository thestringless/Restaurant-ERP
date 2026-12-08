'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  PAYMENT_METHODS,
  formatINR,
  rupeesToPaise,
  type CreditNoteType,
  type PaymentMethod,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface CreditNoteRecord {
  id: string;
  creditNoteNumber: string;
  financialYear: string;
  type: CreditNoteType;
  refundMethod: PaymentMethod;
  subtotalReversalPaise: number;
  cgstReversalPaise: number;
  sgstReversalPaise: number;
  igstReversalPaise: number;
  totalAmountPaise: number;
  reason: string;
  issuedAt: string;
  invoice: { id: string; invoiceNumber: string; payablePaise: number; paidPaise: number; status: string };
  issuedByUser?: { fullName: string };
  approvedByUser?: { fullName: string } | null;
}

interface EligibleInvoice {
  id: string;
  invoiceNumber: string;
  status: string;
  payablePaise: number;
  paidPaise: number;
  refundedPaise: number;
}

export default function RefundsPage() {
  const { activeBranchId, user, can } = useAuth();
  const [creditNotes, setCreditNotes] = useState<CreditNoteRecord[]>([]);
  const [invoices, setInvoices] = useState<EligibleInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [cnType, setCnType] = useState<CreditNoteType>('PARTIAL_REFUND');
  const [amountRupees, setAmountRupees] = useState('100');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('CASH');
  const [reason, setReason] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cnRes, invRes] = await Promise.all([
        apiFetch<{ creditNotes: CreditNoteRecord[] }>('/billing/credit-notes'),
        apiFetch<{ invoices: EligibleInvoice[] }>('/billing/invoices'),
      ]);
      const openInvoices = invRes.invoices.filter((i) => i.status !== 'VOIDED');
      setCreditNotes(cnRes.creditNotes);
      setInvoices(openInvoices);
      if (openInvoices.length > 0 && !selectedInvoiceId) {
        setSelectedInvoiceId(openInvoices[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load credit notes ledger.');
    } finally {
      setLoading(false);
    }
  }, [selectedInvoiceId]);

  useEffect(() => {
    loadData();
  }, [loadData, activeBranchId]);

  const requiresPin = user?.activeRole === 'CASHIER';

  async function handleIssueCreditNote(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedInvoiceId) return;
    setError(null);
    setBanner(null);
    setSubmitting(true);

    try {
      const amountPaise =
        cnType === 'PARTIAL_REFUND' ? rupeesToPaise(amountRupees.trim() || '0') : undefined;

      const res = await apiFetch<{ creditNote: CreditNoteRecord }>('/billing/credit-notes', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: selectedInvoiceId,
          type: cnType,
          ...(amountPaise ? { amountPaise } : {}),
          refundMethod,
          reason: reason.trim(),
          ...(managerPin.trim() ? { managerPin: managerPin.trim() } : {}),
        }),
      });

      setModalOpen(false);
      setReason('');
      setManagerPin('');
      setBanner(
        `Issued immutable Credit Note ${res.creditNote.creditNoteNumber} (${formatINR(res.creditNote.totalAmountPaise)}).`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to issue credit note.');
    } finally {
      setSubmitting(false);
    }
  }

  const totalReversedPaise = creditNotes.reduce((acc, c) => acc + c.totalAmountPaise, 0);
  const totalTaxReversalPaise = creditNotes.reduce(
    (acc, c) => acc + c.cgstReversalPaise + c.sgstReversalPaise + c.igstReversalPaise,
    0,
  );
  const fullVoidsCount = creditNotes.filter((c) => c.type === 'FULL_VOID').length;

  return (
    <ErpShell breadcrumb="Billing & Finance · Refunds & Credit Notes">
      <div className="heading">
        <div>
          <div className="eyebrow">IMMUTABLE CREDIT NOTES &amp; VOID CONTROL</div>
          <h1>Refunds &amp; Voids</h1>
          <p>
            Append-only GST Credit Notes requiring mandatory reason codes and Manager/Owner
            dual-control PIN authorization.
          </p>
        </div>

        <div className="actions">
          <Link href="/billing" className="btn">
            Billing Register
          </Link>
          {can('invoice:create') && invoices.length > 0 ? (
            <button type="button" className="btn primary" onClick={() => setModalOpen(true)}>
              ＋ Issue Credit Note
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
          <div className="label">Total Credit Notes</div>
          <div className="val">{creditNotes.length}</div>
          <div className="sub">Immutable append-only ledger rows</div>
        </div>
        <div className="kpi">
          <div className="label">Total Reversed Value</div>
          <div className="val" style={{ color: '#c63d3d' }}>
            {formatINR(totalReversedPaise)}
          </div>
          <div className="sub">Includes proportional tax adjustment</div>
        </div>
        <div className="kpi">
          <div className="label">GST Reversed</div>
          <div className="val">{formatINR(totalTaxReversalPaise)}</div>
          <div className="sub">CGST + SGST + IGST reversals</div>
        </div>
        <div className="kpi">
          <div className="label">Full Invoice Voids</div>
          <div className="val">{fullVoidsCount}</div>
          <div className="sub">Remaining are partial refunds</div>
        </div>
      </div>

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12 }}>
          <div>
            <h2 id="credit-notes-heading">Credit Note Ledger ({creditNotes.length})</h2>
            <p>Issued credit notes are permanently archived for GST filing compliance</p>
          </div>
        </div>

        {loading ? (
          <p>Loading credit notes…</p>
        ) : creditNotes.length === 0 ? (
          <p>No credit notes or invoice voids recorded in this branch.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="credit-notes-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Credit Note #</th>
                  <th>Original Invoice</th>
                  <th>Type</th>
                  <th>Refund Method</th>
                  <th>GST Reversed</th>
                  <th>Total Credit</th>
                  <th>Reason &amp; Approver</th>
                </tr>
              </thead>
              <tbody>
                {creditNotes.map((cn) => (
                  <tr key={cn.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{cn.creditNoteNumber}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                          {cn.issuedAt.slice(0, 10)}
                        </div>
                      </div>
                    </th>
                    <td data-label="Original Invoice">
                      <span className="id">{cn.invoice.invoiceNumber}</span>
                    </td>
                    <td data-label="Type">
                      <span className={`status ${cn.type === 'FULL_VOID' ? 'danger' : 'warn'}`}>
                        {cn.type}
                      </span>
                    </td>
                    <td data-label="Refund Method">{cn.refundMethod}</td>
                    <td data-label="GST Reversed">
                      {formatINR(cn.cgstReversalPaise + cn.sgstReversalPaise + cn.igstReversalPaise)}
                    </td>
                    <td data-label="Total Credit">
                      <b>{formatINR(cn.totalAmountPaise)}</b>
                    </td>
                    <td data-label="Reason & Approver">
                      <div>
                        <div>{cn.reason}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                          Approved by: {cn.approvedByUser?.fullName ?? cn.issuedByUser?.fullName ?? 'Manager'}
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        eyebrow="MANAGER AUTHORIZATION"
        title="Issue Immutable Credit Note"
        subtitle="Reversals cannot be edited or deleted after submission."
        maxWidthPx={540}
      >
        <form onSubmit={handleIssueCreditNote}>
          <div className="form-field">
            <label htmlFor="cn-inv">Target Invoice</label>
            <select
              id="cn-inv"
              className="input"
              value={selectedInvoiceId}
              onChange={(e) => setSelectedInvoiceId(e.target.value)}
            >
              {invoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.invoiceNumber} · Payable {formatINR(inv.payablePaise)} · Paid{' '}
                  {formatINR(inv.paidPaise)} ({inv.status})
                </option>
              ))}
            </select>
          </div>

          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="cn-type">Credit Note Type</label>
              <select
                id="cn-type"
                className="input"
                value={cnType}
                onChange={(e) => setCnType(e.target.value as CreditNoteType)}
              >
                <option value="PARTIAL_REFUND">Partial Refund</option>
                <option value="FULL_VOID">Full Void</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="cn-method">Refund Method</label>
              <select
                id="cn-method"
                className="input"
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {cnType === 'PARTIAL_REFUND' ? (
            <div className="form-field">
              <label htmlFor="cn-amt">Refund Amount (₹)</label>
              <input
                id="cn-amt"
                className="input"
                required
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
              />
            </div>
          ) : null}

          <div className="form-field">
            <label htmlFor="cn-reason">Mandatory Audit Reason (Min 5 chars)</label>
            <input
              id="cn-reason"
              className="input"
              required
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Wrong dish served / customer cancellation"
            />
          </div>

          {requiresPin ? (
            <div className="form-field" style={{ background: 'var(--amber-soft)', padding: 10, borderRadius: 8 }}>
              <label htmlFor="cn-pin" style={{ color: '#8a5600' }}>
                Manager/Owner PIN Override Required for Cashier
              </label>
              <input
                id="cn-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                required
                className="input"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value)}
                placeholder="4-6 digit Branch Manager PIN"
              />
            </div>
          ) : null}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={submitting}>
              {submitting ? 'Issuing…' : 'Issue Credit Note'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
