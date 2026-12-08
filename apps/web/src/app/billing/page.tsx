'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  ABAC_THRESHOLDS,
  PAYMENT_METHODS,
  calculateGstBreakdown,
  formatINR,
  rupeesToPaise,
  type PaymentMethod,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { CHART_COLORS, DonutChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface InvoicePayment {
  id: string;
  method: PaymentMethod;
  amountPaise: number;
  referenceCode: string | null;
  receivedAt: string;
  receivedByUser?: { fullName: string };
}

interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  financialYear: string;
  status: string;
  subtotalPaise: number;
  discountPaise: number;
  discountReason: string | null;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  payablePaise: number;
  paidPaise: number;
  refundedPaise: number;
  isInterState: boolean;
  customerName: string | null;
  maskedCustomerPhone: string | null;
  customerGstin: string | null;
  issuedAt: string;
  order?: {
    id: string;
    orderNumber: string;
    channel: string;
    table?: { id: string; code: string } | null;
  };
  issuedByUser?: { id: string; fullName: string };
  payments: InvoicePayment[];
  creditNotes: Array<{ id: string; creditNoteNumber: string; totalAmountPaise: number }>;
}

interface ActiveOrderSummary {
  id: string;
  orderNumber: string;
  channel: string;
  status: string;
  tableCode: string | null;
  customerName: string | null;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
}

interface PaymentLineDraft {
  id: string;
  method: PaymentMethod;
  amountRupees: string;
  referenceCode: string;
}

function BillingWorkspace() {
  const searchParams = useSearchParams();
  const queryOrderId = searchParams.get('orderId') ?? '';
  const { activeBranchId, user, can } = useAuth();

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [unbilledOrders, setUnbilledOrders] = useState<ActiveOrderSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Generate Invoice dialog state
  const [billOrder, setBillOrder] = useState<ActiveOrderSummary | null>(null);
  const [discountRupees, setDiscountRupees] = useState('0');
  const [discountReason, setDiscountReason] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [isInterState, setIsInterState] = useState(false);
  const [submittingBill, setSubmittingBill] = useState(false);

  // Split Payment dialog state
  const [payInvoice, setPayInvoice] = useState<InvoiceRecord | null>(null);
  const [paymentLines, setPaymentLines] = useState<PaymentLineDraft[]>([]);
  const [submittingPay, setSubmittingPay] = useState(false);

  // Receipt Preview dialog state
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceRecord | null>(null);
  const [previewReceiptText, setPreviewReceiptText] = useState<string | null>(null);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (searchText.trim()) qs.set('search', searchText.trim());
      const query = qs.toString() ? `?${qs.toString()}` : '';

      const [invRes, ordRes] = await Promise.all([
        apiFetch<{ invoices: InvoiceRecord[] }>(`/billing/invoices${query}`),
        apiFetch<{ orders: ActiveOrderSummary[] }>('/orders?activeOnly=true'),
      ]);

      const activeBilledOrderIds = new Set(
        invRes.invoices.filter((i) => i.status !== 'VOIDED').map((i) => i.order?.id).filter(Boolean),
      );
      const pendingOrders = ordRes.orders.filter((o) => !activeBilledOrderIds.has(o.id));

      setInvoices(invRes.invoices);
      setUnbilledOrders(pendingOrders);

      if (queryOrderId) {
        const match = pendingOrders.find((o) => o.id === queryOrderId);
        if (match) {
          openGenerateInvoiceDialog(match);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load GST billing register.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, searchText, queryOrderId]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling, activeBranchId]);

  function openGenerateInvoiceDialog(order: ActiveOrderSummary) {
    setBillOrder(order);
    setDiscountRupees('0');
    setDiscountReason('');
    setManagerPin('');
    setCustomerName(order.customerName ?? '');
    setCustomerPhone('');
    setCustomerGstin('');
    setIsInterState(false);
  }

  function openSplitPaymentDialog(invoice: InvoiceRecord) {
    const duePaise = Math.max(0, invoice.payablePaise - invoice.paidPaise);
    setPayInvoice(invoice);
    setPaymentLines([
      {
        id: 'line-1',
        method: 'UPI',
        amountRupees: (duePaise / 100).toFixed(2),
        referenceCode: '',
      },
    ]);
  }

  let previewDiscountPaise = 0;
  try {
    if (discountRupees.trim()) {
      previewDiscountPaise = Math.max(0, rupeesToPaise(discountRupees.trim()));
    }
  } catch {
    previewDiscountPaise = 0;
  }

  const discountBps =
    billOrder && billOrder.subtotalPaise > 0
      ? Math.round((previewDiscountPaise * 10_000) / billOrder.subtotalPaise)
      : 0;
  const requiresPinOverride =
    user?.activeRole === 'CASHIER' && discountBps > ABAC_THRESHOLDS.CASHIER_MAX_DISCOUNT_BPS;

  const estimatedBreakdown = billOrder
    ? calculateGstBreakdown({
        taxablePaise: Math.max(0, billOrder.subtotalPaise - previewDiscountPaise),
        gstRateBps: 500,
        isInterState,
        roundToNearestRupee: true,
      })
    : null;

  async function handleGenerateInvoice(e: React.FormEvent) {
    e.preventDefault();
    if (!billOrder) return;
    setError(null);
    setBanner(null);
    setSubmittingBill(true);

    try {
      const discountPaise = discountRupees.trim() ? rupeesToPaise(discountRupees.trim()) : 0;
      const res = await apiFetch<{ invoice: InvoiceRecord }>('/billing/invoices', {
        method: 'POST',
        body: JSON.stringify({
          orderId: billOrder.id,
          discountPaise,
          ...(discountReason.trim() ? { discountReason: discountReason.trim() } : {}),
          ...(managerPin.trim() ? { managerPin: managerPin.trim() } : {}),
          ...(customerName.trim() ? { customerName: customerName.trim() } : {}),
          ...(customerPhone.trim() ? { customerPhone: customerPhone.trim() } : {}),
          ...(customerGstin.trim() ? { customerGstin: customerGstin.trim().toUpperCase() } : {}),
          isInterState,
          roundToNearestRupee: true,
        }),
      });

      setBillOrder(null);
      setBanner(`Issued GST Invoice ${res.invoice.invoiceNumber} for ${formatINR(res.invoice.payablePaise)}.`);
      await loadBilling();
      openSplitPaymentDialog(res.invoice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate GST invoice.');
    } finally {
      setSubmittingBill(false);
    }
  }

  async function handleRecordPayments(e: React.FormEvent) {
    e.preventDefault();
    if (!payInvoice) return;
    setError(null);
    setBanner(null);
    setSubmittingPay(true);

    try {
      const parsedLines = paymentLines.map((line) => ({
        method: line.method,
        amountPaise: rupeesToPaise(line.amountRupees.trim() || '0'),
        ...(line.referenceCode.trim() ? { referenceCode: line.referenceCode.trim() } : {}),
      }));

      const res = await apiFetch<{ invoice: { invoiceNumber: string; status: string } }>(
        `/billing/invoices/${payInvoice.id}/payments`,
        {
          method: 'POST',
          body: JSON.stringify({ payments: parsedLines }),
        },
      );

      setPayInvoice(null);
      setBanner(
        `Settled payment against ${res.invoice.invoiceNumber} — status is now ${res.invoice.status}.`,
      );
      await loadBilling();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record split payment.');
    } finally {
      setSubmittingPay(false);
    }
  }

  async function handleReprint(invoice: InvoiceRecord) {
    setError(null);
    try {
      const res = await apiFetch<{ previewText: string; delivered: boolean }>(
        `/billing/invoices/${invoice.id}/reprint`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setPreviewInvoice(invoice);
      setPreviewReceiptText(res.previewText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to prepare thermal invoice.');
    }
  }

  const activeInvoices = invoices.filter((i) => i.status !== 'VOIDED');
  const totalBilledPaise = activeInvoices.reduce((acc, i) => acc + i.payablePaise, 0);
  const totalCollectedPaise = activeInvoices.reduce((acc, i) => acc + i.paidPaise, 0);
  const totalDuePaise = Math.max(0, totalBilledPaise - totalCollectedPaise);
  const totalGstPaise = activeInvoices.reduce((acc, i) => acc + i.totalTaxPaise, 0);

  const tenderMap = new Map<string, { amountPaise: number; count: number }>();
  for (const inv of activeInvoices) {
    for (const p of inv.payments) {
      const cur = tenderMap.get(p.method) ?? { amountPaise: 0, count: 0 };
      cur.amountPaise += p.amountPaise;
      cur.count += 1;
      tenderMap.set(p.method, cur);
    }
  }
  const tenderSlices = Array.from(tenderMap.entries())
    .sort((a, b) => b[1].amountPaise - a[1].amountPaise)
    .map(([method, info], idx) => ({
      id: method,
      label: method.replace('_', ' '),
      value: info.amountPaise,
      formattedValue: formatINR(info.amountPaise),
      sub: `${info.count} payment${info.count === 1 ? '' : 's'}`,
      color: CHART_COLORS[idx % CHART_COLORS.length]!,
    }));

  const statusBuckets = [
    { key: 'PAID', label: 'Paid in Full', color: '#118a63' },
    { key: 'PARTIALLY_PAID', label: 'Partially Paid', color: '#e08e24' },
    { key: 'ISSUED', label: 'Unpaid / Issued', color: '#226ed8' },
    { key: 'PARTIALLY_REFUNDED', label: 'Partially Refunded', color: '#6c5ce7' },
    { key: 'VOIDED', label: 'Voided', color: '#c63737' },
  ];
  const invoiceStatusSlices = statusBuckets
    .map((bucket) => {
      const matching = invoices.filter((inv) => inv.status === bucket.key);
      return {
        id: bucket.key,
        label: bucket.label,
        value: matching.length,
        formattedValue: `${matching.length} bill${matching.length === 1 ? '' : 's'}`,
        sub: formatINR(matching.reduce((sum, inv) => sum + inv.payablePaise, 0)),
        color: bucket.color,
      };
    })
    .filter((s) => s.value > 0);

  return (
    <ErpShell breadcrumb="Billing & Finance · GST Invoices">
      <div className="heading">
        <div>
          <div className="eyebrow">GST TAX INVOICING &amp; SPLIT TENDERS</div>
          <h1>Billing &amp; Invoices</h1>
          <p>
            Sequential Indian FY invoices with CGST/SGST or IGST tax breakup, role-based discount
            controls, and multi-tender settlement.
          </p>
        </div>

        <div className="actions">
          <Link href="/pos" className="btn">
            POS Order Entry
          </Link>
          <Link href="/refunds" className="btn">
            Refunds &amp; Credit Notes
          </Link>
          <Link href="/daily-closing" className="btn primary">
            Daily Cash Closing →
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
          <div className="label">Billed Volume</div>
          <div className="val">{formatINR(totalBilledPaise)}</div>
          <div className="sub">{activeInvoices.length} active tax invoices</div>
        </div>
        <div className="kpi">
          <div className="label">Settled Payments</div>
          <div className="val" style={{ color: '#147a56' }}>
            {formatINR(totalCollectedPaise)}
          </div>
          <div className="sub">Cash, UPI, Card &amp; Bank transfers</div>
        </div>
        <div className="kpi">
          <div className="label">Balance Receivable</div>
          <div className="val" style={{ color: totalDuePaise > 0 ? '#b77400' : '#1b2638' }}>
            {formatINR(totalDuePaise)}
          </div>
          <div className="sub">Unpaid / partially settled bills</div>
        </div>
        <div className="kpi">
          <div className="label">GST Tax Liability</div>
          <div className="val">{formatINR(totalGstPaise)}</div>
          <div className="sub">CGST + SGST / IGST combined</div>
        </div>
      </div>

      <div className="charts-grid">
        <section className="panel">
          <DonutChart
            title="Payment Tender Mix"
            subtitle="Settled invoice collections by UPI, Cash, Card & Bank"
            slices={tenderSlices}
            centerValue={formatINR(totalCollectedPaise)}
            centerLabel="Settled"
            emptyLabel="Tender split updates automatically as invoices are paid."
          />
        </section>
        <section className="panel">
          <DonutChart
            title="Invoice Settlement Status"
            subtitle="Distribution of issued, partial, settled & voided tax bills"
            slices={invoiceStatusSlices}
            centerValue={String(invoices.length)}
            centerLabel="Invoices"
            emptyLabel="Issued invoices will appear in this breakdown."
          />
        </section>
      </div>

      {unbilledOrders.length > 0 && can('invoice:create') ? (
        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-head" style={{ marginBottom: 10 }}>
            <div>
              <h2>Unbilled Active Orders ({unbilledOrders.length})</h2>
              <p>Convert running POS orders into sequential GST invoices</p>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {unbilledOrders.map((ord) => (
              <div
                key={ord.id}
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: 'var(--surface-soft)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {ord.orderNumber}{' '}
                    <span className="status" style={{ marginLeft: 4 }}>
                      {ord.status}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                    {ord.channel}
                    {ord.tableCode ? ` · Table ${ord.tableCode}` : ''} · {formatINR(ord.totalPaise)}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn primary"
                  style={{ height: 32 }}
                  onClick={() => openGenerateInvoiceDialog(ord)}
                >
                  Generate GST Bill
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 id="invoices-heading">GST Invoice Register ({invoices.length})</h2>
            <p>Issued tax invoices are finalized and protected against post-billing edits</p>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              aria-label="Search invoices"
              className="input"
              style={{ width: 210 }}
              placeholder="Search invoice # or order #"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
            <select
              aria-label="Filter invoice status"
              className="input"
              style={{ width: 170 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All Statuses</option>
              <option value="ISSUED">Issued (Unpaid)</option>
              <option value="PARTIALLY_PAID">Partially Paid</option>
              <option value="PAID">Paid</option>
              <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
              <option value="VOIDED">Voided</option>
            </select>
          </div>
        </div>

        {loading ? (
          <p>Loading branch GST invoices…</p>
        ) : invoices.length === 0 ? (
          <p>No invoices found for the current branch filter.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="invoices-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Order / Table</th>
                  <th>Customer</th>
                  <th>Taxable</th>
                  <th>GST Split</th>
                  <th>Payable</th>
                  <th>Paid / Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const balanceDue = Math.max(0, inv.payablePaise - inv.paidPaise);
                  return (
                    <tr key={inv.id}>
                      <th scope="row">
                        <div>
                          <div className="id">{inv.invoiceNumber}</div>
                          <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--muted)' }}>
                            FY {inv.financialYear}
                          </div>
                        </div>
                      </th>
                      <td data-label="Order / Table">
                        <span>
                          {inv.order?.orderNumber ?? '—'} · {inv.order?.channel ?? ''}
                          {inv.order?.table ? ` (${inv.order.table.code})` : ''}
                        </span>
                      </td>
                      <td data-label="Customer">
                        <span>
                          {inv.customerName ?? 'Walk-in Guest'}
                          {inv.customerGstin ? ` · ${inv.customerGstin}` : ''}
                        </span>
                      </td>
                      <td data-label="Taxable">{formatINR(inv.taxablePaise)}</td>
                      <td data-label="GST Split">
                        {inv.isInterState
                          ? `IGST ${formatINR(inv.igstPaise)}`
                          : `CGST ${formatINR(inv.cgstPaise)} + SGST ${formatINR(inv.sgstPaise)}`}
                      </td>
                      <td data-label="Payable">
                        <b>{formatINR(inv.payablePaise)}</b>
                      </td>
                      <td data-label="Paid / Status">
                        <div>
                          <span
                            className={`status ${
                              inv.status === 'VOIDED'
                                ? 'danger'
                                : inv.status === 'ISSUED' || inv.status === 'PARTIALLY_PAID'
                                  ? 'warn'
                                  : ''
                            }`}
                          >
                            {inv.status}
                          </span>{' '}
                          <span style={{ fontSize: 11.5 }}>{formatINR(inv.paidPaise)}</span>
                        </div>
                      </td>
                      <td data-label="Actions">
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                          {balanceDue > 0 && inv.status !== 'VOIDED' && can('invoice:create') ? (
                            <button
                              type="button"
                              className="btn primary"
                              style={{ height: 28, fontSize: 11 }}
                              onClick={() => openSplitPaymentDialog(inv)}
                            >
                              Collect {formatINR(balanceDue)}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="btn"
                            style={{ height: 28, fontSize: 11 }}
                            onClick={() => handleReprint(inv)}
                          >
                            Receipt
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ModalDialog
        open={Boolean(billOrder)}
        onClose={() => setBillOrder(null)}
        eyebrow="GST INVOICE GENERATOR"
        title={billOrder ? `Bill Order ${billOrder.orderNumber}` : 'Generate Invoice'}
        subtitle="Proportional multi-slab GST breakdown with manager PIN verification for high discounts."
        maxWidthPx={560}
      >
        {billOrder ? (
          <form onSubmit={handleGenerateInvoice}>
            <div className="line">
              <span>Order Gross Subtotal</span>
              <b>{formatINR(billOrder.subtotalPaise)}</b>
            </div>

            <div className="grid-2" style={{ gap: 10, marginTop: 10 }}>
              <div className="form-field">
                <label htmlFor="bill-discount">Discount (₹)</label>
                <input
                  id="bill-discount"
                  className="input"
                  value={discountRupees}
                  onChange={(e) => setDiscountRupees(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="bill-disc-reason">Discount Reason</label>
                <input
                  id="bill-disc-reason"
                  className="input"
                  value={discountReason}
                  onChange={(e) => setDiscountReason(e.target.value)}
                  placeholder="Optional / VIP guest"
                />
              </div>
            </div>

            {requiresPinOverride ? (
              <div className="form-field" style={{ background: 'var(--amber-soft)', padding: 10, borderRadius: 8 }}>
                <label htmlFor="bill-mgr-pin" style={{ color: '#8a5600' }}>
                  Manager/Owner PIN Override Required ({(discountBps / 100).toFixed(1)}% &gt; 5% Cashier Limit)
                </label>
                <input
                  id="bill-mgr-pin"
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

            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-field">
                <label htmlFor="bill-cust-name">Customer Name</label>
                <input
                  id="bill-cust-name"
                  className="input"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="bill-cust-phone">Customer Phone (Encrypted)</label>
                <input
                  id="bill-cust-phone"
                  className="input"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="+91..."
                />
              </div>
            </div>

            <div className="grid-2" style={{ gap: 10, alignItems: 'center' }}>
              <div className="form-field">
                <label htmlFor="bill-cust-gstin">B2B Customer GSTIN (Optional)</label>
                <input
                  id="bill-cust-gstin"
                  className="input"
                  value={customerGstin}
                  onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())}
                  placeholder="32AABCC1234D1Z5"
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginTop: 14 }}>
                <input
                  type="checkbox"
                  checked={isInterState}
                  onChange={(e) => setIsInterState(e.target.checked)}
                />
                Inter-State Supply (Apply IGST)
              </label>
            </div>

            {estimatedBreakdown ? (
              <div style={{ marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                <div className="line">
                  <span>Estimated Payable (Incl. GST + Round Off)</span>
                  <b>{formatINR(estimatedBreakdown.payablePaise)}</b>
                </div>
              </div>
            ) : null}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setBillOrder(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submittingBill}>
                {submittingBill ? 'Generating…' : 'Issue Sequential GST Invoice'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={Boolean(payInvoice)}
        onClose={() => setPayInvoice(null)}
        eyebrow="MULTI-TENDER SETTLEMENT"
        title={payInvoice ? `Settle ${payInvoice.invoiceNumber}` : 'Record Payment'}
        subtitle={
          payInvoice
            ? `Balance due: ${formatINR(Math.max(0, payInvoice.payablePaise - payInvoice.paidPaise))}`
            : ''
        }
        maxWidthPx={560}
      >
        {payInvoice ? (
          <form onSubmit={handleRecordPayments}>
            {paymentLines.map((line, index) => (
              <div
                key={line.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '130px 120px 1fr auto',
                  gap: 8,
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <select
                  aria-label={`Payment method ${index + 1}`}
                  className="input"
                  value={line.method}
                  onChange={(e) =>
                    setPaymentLines((prev) =>
                      prev.map((l) =>
                        l.id === line.id ? { ...l, method: e.target.value as PaymentMethod } : l,
                      ),
                    )
                  }
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <input
                  aria-label={`Payment rupees ${index + 1}`}
                  className="input"
                  value={line.amountRupees}
                  onChange={(e) =>
                    setPaymentLines((prev) =>
                      prev.map((l) => (l.id === line.id ? { ...l, amountRupees: e.target.value } : l)),
                    )
                  }
                  placeholder="Amount ₹"
                />
                <input
                  aria-label={`Payment reference ${index + 1}`}
                  className="input"
                  value={line.referenceCode}
                  onChange={(e) =>
                    setPaymentLines((prev) =>
                      prev.map((l) =>
                        l.id === line.id ? { ...l, referenceCode: e.target.value } : l,
                      ),
                    )
                  }
                  placeholder="UTR / Auth code"
                />
                {paymentLines.length > 1 ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setPaymentLines((prev) => prev.filter((l) => l.id !== line.id))
                    }
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            ))}

            <button
              type="button"
              className="btn"
              style={{ marginTop: 6 }}
              onClick={() =>
                setPaymentLines((prev) => [
                  ...prev,
                  {
                    id: `line-${Date.now()}`,
                    method: 'CASH',
                    amountRupees: '0.00',
                    referenceCode: '',
                  },
                ])
              }
            >
              ＋ Add Split Tender Row
            </button>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn" onClick={() => setPayInvoice(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submittingPay}>
                {submittingPay ? 'Settling…' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={Boolean(previewInvoice && previewReceiptText)}
        onClose={() => {
          setPreviewInvoice(null);
          setPreviewReceiptText(null);
        }}
        eyebrow="80MM THERMAL & A4 PREVIEW"
        title={previewInvoice ? previewInvoice.invoiceNumber : 'Tax Invoice'}
        subtitle="Dispatched to local Print Bridge (:4199); use browser print for A4 PDF copy."
        maxWidthPx={520}
      >
        {previewReceiptText ? (
          <div>
            <pre className="receipt-pre">{previewReceiptText}</pre>
            <div className="no-print" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setPreviewInvoice(null);
                  setPreviewReceiptText(null);
                }}
              >
                Close
              </button>
              <button type="button" className="btn primary" onClick={() => window.print()}>
                Print / Save PDF
              </button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}

export default function BillingPage() {
  return (
    <Suspense
      fallback={
        <ErpShell breadcrumb="Billing & Invoices">
          <div className="panel">Loading billing register…</div>
        </ErpShell>
      }
    >
      <BillingWorkspace />
    </Suspense>
  );
}
