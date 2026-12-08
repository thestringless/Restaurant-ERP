'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  REPORT_PERIOD_PRESETS,
  buildSafeCsv,
  formatINR,
  type ReportPeriodPreset,
} from '@chick-city/shared';
import { ColumnBarChart, DonutChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { downloadCsvFile } from '../../lib/csv-download';

interface OutwardInvoiceRow {
  id: string;
  invoiceNumber: string;
  issuedAt: string;
  orderNumber: string;
  channel: string;
  customerName: string | null;
  customerGstin: string | null;
  placeOfSupplyStateCode: string;
  isInterState: boolean;
  status: string;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  payablePaise: number;
}

interface GstReportPayload {
  range: { preset: ReportPeriodPreset; fromDate: string; toDate: string; dayCount: number };
  branchTaxProfile: {
    legalName: string;
    branchName: string;
    branchCode: string;
    gstin: string | null;
    state: string;
    stateCode: string;
    fssaiLicense: string | null;
  };
  liabilitySummary: {
    outwardTaxablePaise: number;
    cnTaxablePaise: number;
    netTaxableSupplyPaise: number;
    outputCgstPaise: number;
    outputSgstPaise: number;
    outputIgstPaise: number;
    totalOutputTaxPaise: number;
    cnCgstPaise: number;
    cnSgstPaise: number;
    cnIgstPaise: number;
    totalCnTaxReversalPaise: number;
    itcCgstPaise: number;
    itcSgstPaise: number;
    itcIgstPaise: number;
    totalItcPaise: number;
    netPayableCgstPaise: number;
    netPayableSgstPaise: number;
    netPayableIgstPaise: number;
    netPayableTotalPaise: number;
  };
  b2bInvoices: OutwardInvoiceRow[];
  b2cInvoices: OutwardInvoiceRow[];
  hsnSummary: Array<{
    hsnCode: string;
    description: string;
    gstRateBps: number;
    totalQuantity: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    totalTaxPaise: number;
  }>;
  creditNotesRegister: Array<{
    id: string;
    creditNoteNumber: string;
    originalInvoiceNumber: string;
    customerGstin: string | null;
    type: string;
    reason: string;
    issuedAt: string;
    subtotalReversalPaise: number;
    cgstReversalPaise: number;
    sgstReversalPaise: number;
    igstReversalPaise: number;
    totalAmountPaise: number;
  }>;
  purchaseItcRegister: Array<{
    sourceType: 'GRN' | 'EXPENSE';
    referenceNumber: string;
    supplierOrVendor: string;
    supplierGstin: string | null;
    documentDate: string;
    isInterState: boolean;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    totalItcPaise: number;
  }>;
}

const PRESET_LABELS: Record<ReportPeriodPreset, string> = {
  TODAY: 'Today',
  YESTERDAY: 'Yesterday',
  LAST_7_DAYS: 'Last 7 Days',
  THIS_MONTH: 'This Month',
  LAST_30_DAYS: 'Last 30 Days',
  CUSTOM: 'Custom',
};

export default function GstReportsPage() {
  const { activeBranchId } = useAuth();
  const [preset, setPreset] = useState<ReportPeriodPreset>('THIS_MONTH');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [activeTab, setActiveTab] = useState<'gstr1' | 'hsn' | 'credit-notes' | 'itc'>('gstr1');
  const [data, setData] = useState<GstReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const buildQueryString = useCallback(
    (isExport = false) => {
      const qs = new URLSearchParams({ preset });
      if (preset === 'CUSTOM' && fromDate && toDate) {
        qs.set('from', fromDate);
        qs.set('to', toDate);
      }
      if (isExport) qs.set('export', 'true');
      return qs.toString();
    },
    [preset, fromDate, toDate],
  );

  const loadGst = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<GstReportPayload>(`/reports/gst?${buildQueryString(false)}`);
      setData(res);
      if (preset !== 'CUSTOM') {
        setFromDate(res.range.fromDate);
        setToDate(res.range.toDate);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load GST compliance report.');
    } finally {
      setLoading(false);
    }
  }, [buildQueryString, preset]);

  useEffect(() => {
    loadGst();
  }, [loadGst, activeBranchId]);

  async function runAuditedExport(kind: 'GSTR1' | 'HSN' | 'CREDIT_NOTES' | 'ITC') {
    setError(null);
    setBanner(null);
    try {
      const audited = await apiFetch<GstReportPayload>(`/reports/gst?${buildQueryString(true)}`);
      setData(audited);

      const suffix = `${audited.branchTaxProfile.branchCode}-${audited.range.fromDate}-to-${audited.range.toDate}`;
      if (kind === 'GSTR1') {
        const allOut = [...audited.b2bInvoices, ...audited.b2cInvoices];
        const csv = buildSafeCsv(
          [
            'Type',
            'Invoice Number',
            'Date (IST)',
            'Customer GSTIN',
            'Customer Name',
            'Place of Supply',
            'Taxable (INR)',
            'CGST (INR)',
            'SGST (INR)',
            'IGST (INR)',
            'Invoice Total (INR)',
          ],
          allOut.map((inv) => [
            inv.customerGstin ? 'B2B' : 'B2CS',
            inv.invoiceNumber,
            new Date(inv.issuedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
            inv.customerGstin ?? '',
            inv.customerName ?? 'Walk-in Guest',
            inv.placeOfSupplyStateCode,
            (inv.taxablePaise / 100).toFixed(2),
            (inv.cgstPaise / 100).toFixed(2),
            (inv.sgstPaise / 100).toFixed(2),
            (inv.igstPaise / 100).toFixed(2),
            (inv.payablePaise / 100).toFixed(2),
          ]),
        );
        downloadCsvFile(`chick-city-gstr1-${suffix}.csv`, csv);
      } else if (kind === 'HSN') {
        const csv = buildSafeCsv(
          ['HSN / SAC', 'Description', 'GST Rate (%)', 'Total Qty', 'Taxable (INR)', 'CGST (INR)', 'SGST (INR)', 'IGST (INR)', 'Total Tax (INR)'],
          audited.hsnSummary.map((h) => [
            h.hsnCode,
            h.description,
            (h.gstRateBps / 100).toFixed(2),
            h.totalQuantity,
            (h.taxablePaise / 100).toFixed(2),
            (h.cgstPaise / 100).toFixed(2),
            (h.sgstPaise / 100).toFixed(2),
            (h.igstPaise / 100).toFixed(2),
            (h.totalTaxPaise / 100).toFixed(2),
          ]),
        );
        downloadCsvFile(`chick-city-hsn-summary-${suffix}.csv`, csv);
      } else if (kind === 'CREDIT_NOTES') {
        const csv = buildSafeCsv(
          ['Credit Note #', 'Original Invoice #', 'Type', 'Customer GSTIN', 'Reason', 'Taxable Reversal (INR)', 'CGST (INR)', 'SGST (INR)', 'IGST (INR)', 'Total (INR)'],
          audited.creditNotesRegister.map((c) => [
            c.creditNoteNumber,
            c.originalInvoiceNumber,
            c.type,
            c.customerGstin ?? '',
            c.reason,
            (c.subtotalReversalPaise / 100).toFixed(2),
            (c.cgstReversalPaise / 100).toFixed(2),
            (c.sgstReversalPaise / 100).toFixed(2),
            (c.igstReversalPaise / 100).toFixed(2),
            (c.totalAmountPaise / 100).toFixed(2),
          ]),
        );
        downloadCsvFile(`chick-city-credit-notes-${suffix}.csv`, csv);
      } else {
        const csv = buildSafeCsv(
          ['Source', 'Reference #', 'Supplier / Vendor', 'Supplier GSTIN', 'Date', 'Taxable (INR)', 'CGST ITC (INR)', 'SGST ITC (INR)', 'IGST ITC (INR)', 'Total ITC (INR)'],
          audited.purchaseItcRegister.map((p) => [
            p.sourceType,
            p.referenceNumber,
            p.supplierOrVendor,
            p.supplierGstin ?? '',
            p.documentDate,
            (p.taxablePaise / 100).toFixed(2),
            (p.cgstPaise / 100).toFixed(2),
            (p.sgstPaise / 100).toFixed(2),
            (p.igstPaise / 100).toFixed(2),
            (p.totalItcPaise / 100).toFixed(2),
          ]),
        );
        downloadCsvFile(`chick-city-purchase-itc-${suffix}.csv`, csv);
      }

      setBanner(`Exported ${kind} CSV (sanitized against formula injection) and recorded audit event.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export GST register.');
    }
  }

  const allOutward = data ? [...data.b2bInvoices, ...data.b2cInvoices] : [];

  const gstWaterfallBars = data
    ? [
        {
          label: 'Output GST',
          value: data.liabilitySummary.totalOutputTaxPaise,
          formattedValue: formatINR(data.liabilitySummary.totalOutputTaxPaise),
          sub: 'Outward invoices',
          color: '#226ed8',
        },
        {
          label: 'CN Reversals',
          value: data.liabilitySummary.totalCnTaxReversalPaise,
          formattedValue: formatINR(data.liabilitySummary.totalCnTaxReversalPaise),
          sub: 'Credit notes',
          color: '#e08e24',
        },
        {
          label: 'Purchase ITC',
          value: data.liabilitySummary.totalItcPaise,
          formattedValue: formatINR(data.liabilitySummary.totalItcPaise),
          sub: 'GRN & expense credit',
          color: '#118a63',
        },
        {
          label: 'Net Cash Due',
          value: data.liabilitySummary.netPayableTotalPaise,
          formattedValue: formatINR(data.liabilitySummary.netPayableTotalPaise),
          sub: 'Payable via cash ledger',
          color: '#6c5ce7',
        },
      ]
    : [];

  const b2bTaxable = (data?.b2bInvoices ?? []).reduce((sum, i) => sum + i.taxablePaise, 0);
  const b2cTaxable = (data?.b2cInvoices ?? []).reduce((sum, i) => sum + i.taxablePaise, 0);
  const outwardSegmentSlices = [
    {
      id: 'b2c',
      label: 'B2C Retail (Walk-in & Online)',
      value: b2cTaxable,
      formattedValue: formatINR(b2cTaxable),
      sub: `${data?.b2cInvoices.length ?? 0} invoices`,
      color: '#226ed8',
    },
    {
      id: 'b2b',
      label: 'B2B GSTIN Invoices',
      value: b2bTaxable,
      formattedValue: formatINR(b2bTaxable),
      sub: `${data?.b2bInvoices.length ?? 0} invoices`,
      color: '#118a63',
    },
  ];

  return (
    <ErpShell breadcrumb="GST Reports">
      <div className="heading">
        <div>
          <div className="eyebrow">INDIAN GST COMPLIANCE &amp; ITC</div>
          <h1>GST Returns &amp; Purchase ITC Reports</h1>
          <p>
            GSTR-1 outward B2B/B2C registers, HSN/SAC 996331 summary, credit note reversals, and
            GRN + expense Input Tax Credit reconciliation.
          </p>
        </div>
        <div className="actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={() => runAuditedExport('GSTR1')} disabled={!data}>
            Export GSTR-1 CSV
          </button>
          <button type="button" className="btn" onClick={() => runAuditedExport('HSN')} disabled={!data}>
            Export HSN CSV
          </button>
          <button type="button" className="btn" onClick={() => runAuditedExport('CREDIT_NOTES')} disabled={!data}>
            Export Credit Notes CSV
          </button>
          <button type="button" className="btn primary" onClick={() => runAuditedExport('ITC')} disabled={!data}>
            Export Purchase ITC CSV
          </button>
        </div>
      </div>

      {/* Period Filter Strip */}
      <section
        className="panel"
        style={{
          marginBottom: 14,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {REPORT_PERIOD_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              className={`btn ${preset === p ? 'primary' : ''}`}
              style={{ height: 32, fontSize: 11.5 }}
              onClick={() => setPreset(p)}
            >
              {PRESET_LABELS[p]}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}>
          <label htmlFor="gst-from">From</label>
          <input
            id="gst-from"
            type="date"
            className="input"
            style={{ width: 145, height: 32 }}
            value={fromDate}
            onChange={(e) => {
              setPreset('CUSTOM');
              setFromDate(e.target.value);
            }}
          />
          <label htmlFor="gst-to">To</label>
          <input
            id="gst-to"
            type="date"
            className="input"
            style={{ width: 145, height: 32 }}
            value={toDate}
            onChange={(e) => {
              setPreset('CUSTOM');
              setToDate(e.target.value);
            }}
          />
        </div>
      </section>

      {data ? (
        <section
          className="panel"
          style={{
            marginBottom: 14,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: 12,
            fontSize: 12,
          }}
        >
          <div>
            <b>Legal Entity:</b> {data.branchTaxProfile.legalName} ({data.branchTaxProfile.branchName})
          </div>
          <div>
            <b>GSTIN:</b>{' '}
            <span className="mono">{data.branchTaxProfile.gstin ?? 'Not Registered'}</span> ·{' '}
            <b>State:</b> {data.branchTaxProfile.state} ({data.branchTaxProfile.stateCode})
          </div>
          <div>
            <b>FSSAI:</b>{' '}
            <span className="mono">{data.branchTaxProfile.fssaiLicense ?? '—'}</span>
          </div>
        </section>
      ) : null}

      {error ? <div className="error-box">{error}</div> : null}
      {banner ? <div className="success-box">{banner}</div> : null}

      {loading && !data ? (
        <section className="panel">
          <p>Loading GST registers &amp; tax liability…</p>
        </section>
      ) : data ? (
        <>
          <div className="cards">
            <div className="card">
              <div className="card-top">
                <span>Net Taxable Supply</span>
                <span className="ico">▤</span>
              </div>
              <div className="value">{formatINR(data.liabilitySummary.netTaxableSupplyPaise)}</div>
              <span className="change">
                B2B: {data.b2bInvoices.length} · B2C: {data.b2cInvoices.length}
              </span>
              <span className="detail">
                CN Reversed: {formatINR(data.liabilitySummary.cnTaxablePaise)}
              </span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Output GST (Net of CN)</span>
                <span className="ico amber">₹</span>
              </div>
              <div className="value">
                {formatINR(
                  data.liabilitySummary.totalOutputTaxPaise -
                    data.liabilitySummary.totalCnTaxReversalPaise,
                )}
              </div>
              <span className="change">
                CGST: {formatINR(data.liabilitySummary.outputCgstPaise - data.liabilitySummary.cnCgstPaise)}
              </span>
              <span className="detail">
                SGST: {formatINR(data.liabilitySummary.outputSgstPaise - data.liabilitySummary.cnSgstPaise)} · IGST:{' '}
                {formatINR(data.liabilitySummary.outputIgstPaise - data.liabilitySummary.cnIgstPaise)}
              </span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Eligible Purchase ITC</span>
                <span className="ico green">↓</span>
              </div>
              <div className="value">{formatINR(data.liabilitySummary.totalItcPaise)}</div>
              <span className="change">{data.purchaseItcRegister.length} GRN / Expense docs</span>
              <span className="detail">
                CGST {formatINR(data.liabilitySummary.itcCgstPaise)} + SGST{' '}
                {formatINR(data.liabilitySummary.itcSgstPaise)}
              </span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Net Cash GST Payable</span>
                <span className="ico violet">⌁</span>
              </div>
              <div className="value">{formatINR(data.liabilitySummary.netPayableTotalPaise)}</div>
              <span className="change">
                Output ({formatINR(data.liabilitySummary.totalOutputTaxPaise - data.liabilitySummary.totalCnTaxReversalPaise)}) − ITC
              </span>
              <span className="detail">Section 49 offset computation</span>
            </div>
          </div>

          <div className="charts-grid">
            <section className="panel">
              <ColumnBarChart
                title="GST Liability & ITC Offset"
                subtitle="Output GST vs Credit Notes, Purchase ITC & Net Cash Payable"
                data={gstWaterfallBars}
                defaultColor="#226ed8"
                height={196}
              />
            </section>
            <section className="panel">
              <DonutChart
                title="Outward Supply Mix (B2B vs B2C)"
                subtitle="Taxable supply grouped by customer GSTIN registration"
                slices={outwardSegmentSlices}
                centerValue={formatINR(data.liabilitySummary.netTaxableSupplyPaise)}
                centerLabel="Net Taxable"
              />
            </section>
          </div>

          <div className="cc-tablist" role="tablist" aria-label="GST report registers">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'gstr1'}
              onClick={() => setActiveTab('gstr1')}
            >
              GSTR-1 Outward Register ({allOutward.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'hsn'}
              onClick={() => setActiveTab('hsn')}
            >
              HSN / SAC Summary ({data.hsnSummary.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'credit-notes'}
              onClick={() => setActiveTab('credit-notes')}
            >
              Credit Notes Register ({data.creditNotesRegister.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'itc'}
              onClick={() => setActiveTab('itc')}
            >
              Purchase ITC / GSTR-2B ({data.purchaseItcRegister.length})
            </button>
          </div>

          {activeTab === 'gstr1' ? (
            <section className="panel">
              <div className="panel-head" style={{ marginBottom: 12 }}>
                <div>
                  <h2 id="gstr1-heading">
                    GSTR-1 Outward Tax Invoice Register ({data.b2bInvoices.length} B2B ·{' '}
                    {data.b2cInvoices.length} B2C)
                  </h2>
                  <p>Voided invoices are excluded automatically; reversals appear in Credit Notes</p>
                </div>
              </div>
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="gstr1-heading"
                className="table-wrapper"
              >
                <table className="tbl r-table">
                  <thead>
                    <tr>
                      <th>Invoice #</th>
                      <th>Segment</th>
                      <th>Date</th>
                      <th>Customer / GSTIN</th>
                      <th>POS</th>
                      <th>Taxable</th>
                      <th>CGST</th>
                      <th>SGST</th>
                      <th>IGST</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allOutward.map((inv) => (
                      <tr key={inv.id}>
                        <th scope="row" className="id">
                          {inv.invoiceNumber}
                        </th>
                        <td data-label="Segment">
                          <span className={`status ${inv.customerGstin ? 'info' : ''}`}>
                            {inv.customerGstin ? 'B2B' : 'B2CS'}
                          </span>
                        </td>
                        <td data-label="Date">
                          {new Date(inv.issuedAt).toLocaleDateString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                          })}
                        </td>
                        <td data-label="Customer / GSTIN">
                          <div>{inv.customerName ?? 'Walk-in Guest'}</div>
                          {inv.customerGstin ? (
                            <div className="mono" style={{ fontSize: 10.5 }}>
                              {inv.customerGstin}
                            </div>
                          ) : null}
                        </td>
                        <td data-label="POS">{inv.placeOfSupplyStateCode}</td>
                        <td data-label="Taxable">{formatINR(inv.taxablePaise)}</td>
                        <td data-label="CGST">{formatINR(inv.cgstPaise, { showPaise: true })}</td>
                        <td data-label="SGST">{formatINR(inv.sgstPaise, { showPaise: true })}</td>
                        <td data-label="IGST">{formatINR(inv.igstPaise, { showPaise: true })}</td>
                        <td data-label="Total">
                          <b>{formatINR(inv.payablePaise)}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {activeTab === 'hsn' ? (
            <section className="panel">
              <div className="panel-head" style={{ marginBottom: 12 }}>
                <div>
                  <h2 id="hsn-heading">HSN / SAC Wise Outward Supply Summary</h2>
                  <p>Grouped by menu item HSN/SAC code and GST slab rate</p>
                </div>
              </div>
              <div tabIndex={0} role="region" aria-labelledby="hsn-heading" className="table-wrapper">
                <table className="tbl r-table">
                  <thead>
                    <tr>
                      <th>HSN / SAC</th>
                      <th>Description</th>
                      <th>GST Slab</th>
                      <th>Total Qty</th>
                      <th>Taxable Value</th>
                      <th>CGST</th>
                      <th>SGST</th>
                      <th>IGST</th>
                      <th>Total Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.hsnSummary.map((h) => (
                      <tr key={`${h.hsnCode}-${h.gstRateBps}`}>
                        <th scope="row" className="mono">
                          {h.hsnCode}
                        </th>
                        <td data-label="Description">{h.description}</td>
                        <td data-label="GST Slab">{(h.gstRateBps / 100).toFixed(0)}%</td>
                        <td data-label="Total Qty">{h.totalQuantity}</td>
                        <td data-label="Taxable Value">
                          <b>{formatINR(h.taxablePaise)}</b>
                        </td>
                        <td data-label="CGST">{formatINR(h.cgstPaise, { showPaise: true })}</td>
                        <td data-label="SGST">{formatINR(h.sgstPaise, { showPaise: true })}</td>
                        <td data-label="IGST">{formatINR(h.igstPaise, { showPaise: true })}</td>
                        <td data-label="Total Tax">
                          <b>{formatINR(h.totalTaxPaise, { showPaise: true })}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {activeTab === 'credit-notes' ? (
            <section className="panel">
              <div className="panel-head" style={{ marginBottom: 12 }}>
                <div>
                  <h2 id="cn-heading">GST Credit Notes Register (CDNR / CDNUR)</h2>
                  <p>All approved full voids &amp; partial refunds offsetting outward liability</p>
                </div>
              </div>
              {data.creditNotesRegister.length === 0 ? (
                <p>No credit notes issued in selected period.</p>
              ) : (
                <div tabIndex={0} role="region" aria-labelledby="cn-heading" className="table-wrapper">
                  <table className="tbl r-table">
                    <thead>
                      <tr>
                        <th>Credit Note #</th>
                        <th>Original Invoice</th>
                        <th>Type</th>
                        <th>Reason</th>
                        <th>Taxable Reversal</th>
                        <th>CGST</th>
                        <th>SGST</th>
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.creditNotesRegister.map((cn) => (
                        <tr key={cn.id}>
                          <th scope="row" className="id">
                            {cn.creditNoteNumber}
                          </th>
                          <td data-label="Original Invoice">{cn.originalInvoiceNumber}</td>
                          <td data-label="Type">{cn.type}</td>
                          <td data-label="Reason" style={{ whiteSpace: 'normal', maxWidth: 220 }}>
                            {cn.reason}
                          </td>
                          <td data-label="Taxable Reversal">
                            {formatINR(cn.subtotalReversalPaise)}
                          </td>
                          <td data-label="CGST">
                            {formatINR(cn.cgstReversalPaise, { showPaise: true })}
                          </td>
                          <td data-label="SGST">
                            {formatINR(cn.sgstReversalPaise, { showPaise: true })}
                          </td>
                          <td data-label="Total">
                            <b>{formatINR(cn.totalAmountPaise)}</b>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}

          {activeTab === 'itc' ? (
            <section className="panel">
              <div className="panel-head" style={{ marginBottom: 12 }}>
                <div>
                  <h2 id="itc-heading">Purchase &amp; Expense Input Tax Credit (GSTR-2B Match)</h2>
                  <p>Input GST extracted from Goods Receipt Notes (GRNs) and approved overhead bills</p>
                </div>
              </div>
              {data.purchaseItcRegister.length === 0 ? (
                <p>No GRN or tax-bearing expense ITC entries in selected period.</p>
              ) : (
                <div tabIndex={0} role="region" aria-labelledby="itc-heading" className="table-wrapper">
                  <table className="tbl r-table">
                    <thead>
                      <tr>
                        <th>Reference #</th>
                        <th>Source</th>
                        <th>Supplier / Vendor</th>
                        <th>Date</th>
                        <th>Taxable</th>
                        <th>CGST ITC</th>
                        <th>SGST ITC</th>
                        <th>IGST ITC</th>
                        <th>Total ITC</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.purchaseItcRegister.map((row, idx) => (
                        <tr key={`${row.referenceNumber}-${idx}`}>
                          <th scope="row" className="id">
                            {row.referenceNumber}
                          </th>
                          <td data-label="Source">
                            <span className={`status ${row.sourceType === 'GRN' ? 'info' : ''}`}>
                              {row.sourceType}
                            </span>
                          </td>
                          <td data-label="Supplier / Vendor">
                            <div>{row.supplierOrVendor}</div>
                            {row.supplierGstin ? (
                              <div className="mono" style={{ fontSize: 10.5 }}>
                                {row.supplierGstin}
                              </div>
                            ) : null}
                          </td>
                          <td data-label="Date">{row.documentDate}</td>
                          <td data-label="Taxable">{formatINR(row.taxablePaise)}</td>
                          <td data-label="CGST ITC">
                            {formatINR(row.cgstPaise, { showPaise: true })}
                          </td>
                          <td data-label="SGST ITC">
                            {formatINR(row.sgstPaise, { showPaise: true })}
                          </td>
                          <td data-label="IGST ITC">
                            {formatINR(row.igstPaise, { showPaise: true })}
                          </td>
                          <td data-label="Total ITC" style={{ color: 'var(--green)', fontWeight: 700 }}>
                            {formatINR(row.totalItcPaise, { showPaise: true })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}
        </>
      ) : null}
    </ErpShell>
  );
}
