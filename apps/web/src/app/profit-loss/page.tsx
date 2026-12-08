'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  REPORT_PERIOD_PRESETS,
  buildSafeCsv,
  formatINR,
  type ReportPeriodPreset,
} from '@chick-city/shared';
import { DonutChart, HorizontalMeterChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { downloadCsvFile } from '../../lib/csv-download';

interface ProfitLossPayload {
  range: {
    preset: ReportPeriodPreset;
    fromDate: string;
    toDate: string;
    dayCount: number;
    months: string[];
  };
  summary: {
    grossInvoicedExTaxPaise: number;
    discountsPaise: number;
    creditNotesExTaxPaise: number;
    netSalesPaise: number;
    bomAndLedgerCogsPaise: number;
    wastageCostPaise: number;
    totalCogsPaise: number;
    grossProfitPaise: number;
    aggregatorCommissionPaise: number;
    aggregatorCommissionGstPaise: number;
    totalAggregatorCostPaise: number;
    operatingExpensesPaise: number;
    drawerExpensesPaise: number;
    utilitiesPaise: number;
    payrollPaise: number;
    equipmentMaintenancePaise: number;
    totalOpexPaise: number;
    operatingProfitPaise: number;
    foodCostPctBps: number;
    grossMarginPctBps: number;
    operatingMarginPctBps: number;
  };
  breakdowns: {
    expensesByCategory: Array<{ category: string; count: number; totalPaise: number }>;
    utilitiesByType: Array<{
      utilityType: string;
      count: number;
      totalPaise: number;
      spikeAlerts: number;
    }>;
    aggregatorByPlatform: Array<{
      platform: string;
      orders: number;
      grossAmountPaise: number;
      commissionPaise: number;
      commissionGstPaise: number;
      netPayoutPaise: number;
    }>;
    payrollRuns: Array<{
      payMonth: string;
      totalGrossPaise: number;
      totalNetPaise: number;
      status: string;
    }>;
    maintenanceServiceCount: number;
    maintenanceWorkOrderCount: number;
    taxCollectedPaise: number;
    taxReversedPaise: number;
  };
}

const PRESET_LABELS: Record<ReportPeriodPreset, string> = {
  TODAY: 'Today',
  YESTERDAY: 'Yesterday',
  LAST_7_DAYS: 'Last 7 Days',
  THIS_MONTH: 'This Month',
  LAST_30_DAYS: 'Last 30 Days',
  CUSTOM: 'Custom',
};

export default function ProfitLossPage() {
  const { activeBranchId } = useAuth();
  const [preset, setPreset] = useState<ReportPeriodPreset>('THIS_MONTH');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [data, setData] = useState<ProfitLossPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPnl = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ preset });
      if (preset === 'CUSTOM' && fromDate && toDate) {
        qs.set('from', fromDate);
        qs.set('to', toDate);
      }
      const res = await apiFetch<ProfitLossPayload>(`/reports/profit-loss?${qs.toString()}`);
      setData(res);
      if (preset !== 'CUSTOM') {
        setFromDate(res.range.fromDate);
        setToDate(res.range.toDate);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Profit & Loss statement.');
    } finally {
      setLoading(false);
    }
  }, [preset, fromDate, toDate]);

  useEffect(() => {
    loadPnl();
  }, [loadPnl, activeBranchId]);

  function handleExportCsv() {
    if (!data) return;
    const s = data.summary;
    const rows: Array<[string, string]> = [
      ['Gross Invoiced Sales (Excl. GST)', (s.grossInvoicedExTaxPaise / 100).toFixed(2)],
      ['Less: POS & Invoice Discounts', `-${(s.discountsPaise / 100).toFixed(2)}`],
      ['Less: Credit Notes Reversed (Excl. GST)', `-${(s.creditNotesExTaxPaise / 100).toFixed(2)}`],
      ['NET REVENUE (EXCL. GST)', (s.netSalesPaise / 100).toFixed(2)],
      ['Food Cost (Recipe BOM Stock Deductions)', (s.bomAndLedgerCogsPaise / 100).toFixed(2)],
      ['Kitchen Spoilage & Wastage Cost', (s.wastageCostPaise / 100).toFixed(2)],
      ['TOTAL COST OF GOODS SOLD (COGS)', (s.totalCogsPaise / 100).toFixed(2)],
      ['GROSS PROFIT', (s.grossProfitPaise / 100).toFixed(2)],
      ['Zomato & Swiggy Commission + 18% GST', (s.totalAggregatorCostPaise / 100).toFixed(2)],
      ['Approved / Paid Operating Overheads', (s.operatingExpensesPaise / 100).toFixed(2)],
      ['Cash Drawer Petty Expenses', (s.drawerExpensesPaise / 100).toFixed(2)],
      ['Utilities (Electricity, LPG/PNG, Water, Fuel)', (s.utilitiesPaise / 100).toFixed(2)],
      ['Staff Payroll (Finalized / Paid)', (s.payrollPaise / 100).toFixed(2)],
      ['Equipment Services & Work Orders', (s.equipmentMaintenancePaise / 100).toFixed(2)],
      ['TOTAL OPERATING EXPENSES', (s.totalOpexPaise / 100).toFixed(2)],
      ['OPERATING PROFIT (EBITDA ESTIMATE)', (s.operatingProfitPaise / 100).toFixed(2)],
    ];

    const csv = buildSafeCsv(['Line Item', 'Amount (INR)'], rows);
    downloadCsvFile(`chick-city-pnl-${data.range.fromDate}-to-${data.range.toDate}.csv`, csv);
  }

  const s = data?.summary;

  const pnlAllocationSlices = s
    ? [
        {
          id: 'cogs',
          label: 'Food Cost & Wastage',
          value: Math.max(0, s.totalCogsPaise),
          formattedValue: formatINR(s.totalCogsPaise),
          sub: `${(s.foodCostPctBps / 100).toFixed(1)}% of sales`,
          color: '#e08e24',
        },
        {
          id: 'agg',
          label: 'Zomato / Swiggy Fees',
          value: Math.max(0, s.totalAggregatorCostPaise),
          formattedValue: formatINR(s.totalAggregatorCostPaise),
          sub: 'Commission + 18% GST',
          color: '#e23744',
        },
        {
          id: 'opex',
          label: 'Payroll, Utilities & OPEX',
          value: Math.max(0, s.totalOpexPaise),
          formattedValue: formatINR(s.totalOpexPaise),
          sub: 'Operating expenses',
          color: '#6c5ce7',
        },
        ...(s.operatingProfitPaise > 0
          ? [
              {
                id: 'ebitda',
                label: 'Operating Profit',
                value: s.operatingProfitPaise,
                formattedValue: formatINR(s.operatingProfitPaise),
                sub: `${(s.operatingMarginPctBps / 100).toFixed(1)}% margin`,
                color: '#118a63',
              },
            ]
          : []),
      ]
    : [];

  const costDrivers = s
    ? [
        {
          label: 'Recipe BOM Food Cost',
          value: s.bomAndLedgerCogsPaise,
          formattedValue: formatINR(s.bomAndLedgerCogsPaise),
          color: '#e08e24',
        },
        {
          label: 'Staff Payroll',
          value: s.payrollPaise,
          formattedValue: formatINR(s.payrollPaise),
          color: '#226ed8',
        },
        {
          label: 'Utilities (Power, LPG, Water)',
          value: s.utilitiesPaise,
          formattedValue: formatINR(s.utilitiesPaise),
          color: '#0d9488',
        },
        {
          label: 'Operating Overheads & Drawer',
          value: s.operatingExpensesPaise + s.drawerExpensesPaise,
          formattedValue: formatINR(s.operatingExpensesPaise + s.drawerExpensesPaise),
          color: '#6c5ce7',
        },
        {
          label: 'Aggregator Fees & 18% GST',
          value: s.totalAggregatorCostPaise,
          formattedValue: formatINR(s.totalAggregatorCostPaise),
          color: '#e23744',
        },
        {
          label: 'Spoilage & Kitchen Wastage',
          value: s.wastageCostPaise,
          formattedValue: formatINR(s.wastageCostPaise),
          color: '#c63737',
        },
        {
          label: 'Equipment Servicing & Repairs',
          value: s.equipmentMaintenancePaise,
          formattedValue: formatINR(s.equipmentMaintenancePaise),
          color: '#475569',
        },
      ].sort((a, b) => b.value - a.value)
    : [];

  return (
    <ErpShell breadcrumb="Profit & Loss">
      <div className="heading">
        <div>
          <div className="eyebrow">RESTAURANT PROFIT &amp; LOSS STATEMENT</div>
          <h1>Profit &amp; Loss Statement</h1>
          <p>
            Net sales (excluding GST output liability) less Recipe BOM food cost, wastage,
            aggregator commissions, utilities, payroll, and maintenance.
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => window.print()}>
            Print Statement
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => handleExportCsv()}
            disabled={!data}
          >
            Export P&amp;L CSV
          </button>
        </div>
      </div>

      {/* Period Filter Strip */}
      <section
        className="panel no-print"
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
          <label htmlFor="pnl-from">From</label>
          <input
            id="pnl-from"
            type="date"
            className="input"
            style={{ width: 145, height: 32 }}
            value={fromDate}
            onChange={(e) => {
              setPreset('CUSTOM');
              setFromDate(e.target.value);
            }}
          />
          <label htmlFor="pnl-to">To</label>
          <input
            id="pnl-to"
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

      {error ? <div className="error-box">{error}</div> : null}

      {loading && !s ? (
        <section className="panel">
          <p>Compiling Profit &amp; Loss ledger…</p>
        </section>
      ) : data && s ? (
        <>
          <div className="cards">
            <div className="card">
              <div className="card-top">
                <span>Net Sales (Excl. GST)</span>
                <span className="ico green">₹</span>
              </div>
              <div className="value">{formatINR(s.netSalesPaise)}</div>
              <span className="change">Gross Margin {(s.grossMarginPctBps / 100).toFixed(1)}%</span>
              <span className="detail">
                Output GST collected: {formatINR(data.breakdowns.taxCollectedPaise)}
              </span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Total Food Cost (COGS + Waste)</span>
                <span className="ico amber">▤</span>
              </div>
              <div className="value">{formatINR(s.totalCogsPaise)}</div>
              <span className="change">{(s.foodCostPctBps / 100).toFixed(1)}% of Net Sales</span>
              <span className="detail">Wastage: {formatINR(s.wastageCostPaise)}</span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>OPEX &amp; Aggregator Fees</span>
                <span className="ico violet">⚡</span>
              </div>
              <div className="value">{formatINR(s.totalOpexPaise + s.totalAggregatorCostPaise)}</div>
              <span className="change">Payroll + Util: {formatINR(s.payrollPaise + s.utilitiesPaise)}</span>
              <span className="detail">Zomato/Swiggy: {formatINR(s.totalAggregatorCostPaise)}</span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Operating Profit (EBITDA)</span>
                <span className="ico">⌁</span>
              </div>
              <div
                className="value"
                style={{ color: s.operatingProfitPaise >= 0 ? 'var(--green)' : 'var(--danger)' }}
              >
                {formatINR(s.operatingProfitPaise)}
              </div>
              <span className="change">
                {(s.operatingMarginPctBps / 100).toFixed(1)}% operating margin
              </span>
              <span className="detail">
                {data.range.fromDate} → {data.range.toDate}
              </span>
            </div>
          </div>

          <div className="charts-grid">
            <section className="panel">
              <DonutChart
                title="Revenue Allocation"
                subtitle="How every rupee of net sales splits across COGS, OPEX & EBITDA"
                slices={pnlAllocationSlices}
                centerValue={formatINR(s.netSalesPaise)}
                centerLabel="Net Sales"
              />
            </section>
            <section className="panel">
              <HorizontalMeterChart
                title="Top Operating Cost Drivers"
                subtitle="Ranked expenditure streams for the selected period"
                items={costDrivers}
                emptyLabel="Cost streams populate once orders and bills are recorded."
              />
            </section>
          </div>

          <div className="bottom" style={{ marginBottom: 14 }}>
            <section className="panel">
              <div className="panel-head" style={{ marginBottom: 10 }}>
                <div>
                  <h2>Income &amp; Cost Waterfall Statement</h2>
                  <p>
                    Period: {data.range.fromDate} to {data.range.toDate} (Months:{' '}
                    {data.range.months.join(', ')})
                  </p>
                </div>
              </div>

              <div className="line">
                <span>Gross Invoiced Sales (Excl. GST)</span>
                <b>{formatINR(s.grossInvoicedExTaxPaise)}</b>
              </div>
              <div className="line">
                <span>Less: Bill Discounts</span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.discountsPaise)}</b>
              </div>
              <div className="line">
                <span>Less: Credit Notes Issued (Excl. GST)</span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.creditNotesExTaxPaise)}</b>
              </div>
              <div className="line" style={{ background: 'var(--surface-soft)', padding: '10px 8px' }}>
                <b>Net Revenue (Excl. GST)</b>
                <b>{formatINR(s.netSalesPaise)}</b>
              </div>

              <div className="line">
                <span>Less: Recipe BOM Food Cost (Stock Ledger)</span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.bomAndLedgerCogsPaise)}</b>
              </div>
              <div className="line">
                <span>Less: Spoilage &amp; Kitchen Wastage</span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.wastageCostPaise)}</b>
              </div>
              <div className="line" style={{ background: 'var(--surface-soft)', padding: '10px 8px' }}>
                <b>Gross Profit ({(s.grossMarginPctBps / 100).toFixed(1)}%)</b>
                <b>{formatINR(s.grossProfitPaise)}</b>
              </div>

              <div className="line">
                <span>Less: Zomato &amp; Swiggy Commissions</span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.aggregatorCommissionPaise)}</b>
              </div>
              <div className="line">
                <span>Less: 18% GST on Aggregator Commissions</span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.aggregatorCommissionGstPaise)}</b>
              </div>
              <div className="line">
                <span>Less: Operating Overheads &amp; Drawer Petty Cash</span>
                <b style={{ color: 'var(--danger)' }}>
                  −{formatINR(s.operatingExpensesPaise + s.drawerExpensesPaise)}
                </b>
              </div>
              <div className="line">
                <span>Less: Utility Bills (Electricity, LPG/PNG, Water)</span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.utilitiesPaise)}</b>
              </div>
              <div className="line">
                <span>Less: Staff Payroll (Finalized &amp; Paid)</span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.payrollPaise)}</b>
              </div>
              <div className="line">
                <span>
                  Less: Equipment Services &amp; Work Orders (
                  {data.breakdowns.maintenanceServiceCount + data.breakdowns.maintenanceWorkOrderCount})
                </span>
                <b style={{ color: 'var(--danger)' }}>−{formatINR(s.equipmentMaintenancePaise)}</b>
              </div>
              <div className="line profit">
                <span>Net Operating Profit ({(s.operatingMarginPctBps / 100).toFixed(1)}%)</span>
                <b style={{ color: s.operatingProfitPaise >= 0 ? '#168b67' : '#c63d3d' }}>
                  {formatINR(s.operatingProfitPaise)}
                </b>
              </div>
            </section>

            <section className="panel">
              <div className="panel-head" style={{ marginBottom: 12 }}>
                <div>
                  <h2 id="pnl-exp-heading">Overheads, Utilities &amp; Channel Breakdown</h2>
                  <p>Grouped expenditure streams included in this P&amp;L</p>
                </div>
              </div>

              <div
                tabIndex={0}
                role="region"
                aria-labelledby="pnl-exp-heading"
                className="table-wrapper"
              >
                <table className="tbl r-table">
                  <thead>
                    <tr>
                      <th>Stream</th>
                      <th>Records</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.breakdowns.utilitiesByType.map((u) => (
                      <tr key={u.utilityType}>
                        <th scope="row">Utility · {u.utilityType}</th>
                        <td data-label="Records">
                          {u.count} {u.spikeAlerts > 0 ? `(${u.spikeAlerts} spike)` : ''}
                        </td>
                        <td data-label="Total">{formatINR(u.totalPaise)}</td>
                      </tr>
                    ))}
                    {data.breakdowns.expensesByCategory.map((e) => (
                      <tr key={e.category}>
                        <th scope="row">Expense · {e.category}</th>
                        <td data-label="Records">{e.count}</td>
                        <td data-label="Total">{formatINR(e.totalPaise)}</td>
                      </tr>
                    ))}
                    {data.breakdowns.aggregatorByPlatform.map((a) => (
                      <tr key={a.platform}>
                        <th scope="row">Channel · {a.platform} Fees</th>
                        <td data-label="Records">{a.orders} orders</td>
                        <td data-label="Total">
                          {formatINR(a.commissionPaise + a.commissionGstPaise)}
                        </td>
                      </tr>
                    ))}
                    {data.breakdowns.payrollRuns.map((pr) => (
                      <tr key={pr.payMonth}>
                        <th scope="row">Payroll · {pr.payMonth}</th>
                        <td data-label="Records">{pr.status}</td>
                        <td data-label="Total">{formatINR(pr.totalGrossPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      ) : null}
    </ErpShell>
  );
}
