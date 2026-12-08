'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useState } from 'react';
import { formatINR, type ReportPeriodPreset } from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { CHART_COLORS, DonutChart, TrendAreaChart } from '../components/Charts';
import { ErpShell } from '../components/ErpShell';
import { apiFetch } from '../lib/api-client';
import { useAuth } from '../lib/auth-context';
import { useBranchRealtime } from '../lib/realtime';

interface ExecutiveSummaryPayload {
  range: {
    preset: ReportPeriodPreset;
    fromDate: string;
    toDate: string;
    dayCount: number;
  };
  branch: { id: string; code: string; name: string };
  kpis: {
    netSalesPaise: number;
    grossInclTaxPaise: number;
    prevNetSalesPaise: number;
    salesDeltaPctBps: number;
    totalOrders: number;
    avgBillValuePaise: number;
    periodTargetPaise: number;
    targetAchievedBps: number;
    operatingProfitPaise: number | null;
  };
  hourlySales: Array<{
    hourIst: number;
    label: string;
    revenuePaise: number;
    orderCount: number;
  }>;
  channelMix: Array<{
    channel: string;
    orderCount: number;
    revenuePaise: number;
    shareBps: number;
  }>;
  recentOrders: Array<{
    id: string;
    orderNumber: string;
    channel: string;
    status: string;
    tableCode: string | null;
    customerName: string | null;
    totalPaise: number;
    createdAt: string;
  }>;
  pnlSnapshot: {
    netSalesPaise: number;
    totalCogsPaise: number;
    totalAggregatorCostPaise: number;
    totalOpexPaise: number;
    operatingProfitPaise: number;
  } | null;
  attentionItems: {
    lowStockCount: number;
    utilitySpikeCount: number;
    pendingExpensesCount: number;
    openWorkOrdersCount: number;
    pendingOnlineOrdersCount: number;
    unapprovedClosingsCount: number;
  };
}

const PERIOD_OPTIONS: Array<{ preset: ReportPeriodPreset; label: string }> = [
  { preset: 'TODAY', label: 'Today' },
  { preset: 'YESTERDAY', label: 'Yesterday' },
  { preset: 'LAST_7_DAYS', label: 'Last 7 days' },
  { preset: 'THIS_MONTH', label: 'This month' },
];

export default function DashboardPage() {
  const router = useRouter();
  const { user, branches, activeBranchId, can } = useAuth();
  const [preset, setPreset] = useState<ReportPeriodPreset>('THIS_MONTH');
  const [summary, setSummary] = useState<ExecutiveSummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ExecutiveSummaryPayload>(
        `/reports/executive-summary?preset=${preset}`,
      );
      setSummary(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load executive summary.');
    } finally {
      setLoading(false);
    }
  }, [preset]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, activeBranchId]);

  useBranchRealtime(
    activeBranchId,
    [
      'order:created',
      'order:updated',
      'invoice:created',
      'payment:recorded',
      'aggregator:order_received',
      'aggregator:order_updated',
      'stock:low',
    ],
    () => {
      void loadSummary();
    },
  );

  const firstName = user?.fullName.split(' ')[0] ?? 'Admin';
  const periodLabel = PERIOD_OPTIONS.find((o) => o.preset === preset)?.label.toLowerCase() ?? 'period';

  const kpis = summary?.kpis;
  const hourlySlice = summary?.hourlySales.slice(9, 24) ?? [];
  const targetPct = Math.min(100, Math.round((kpis?.targetAchievedBps ?? 0) / 100));
  const deltaPct = kpis ? (kpis.salesDeltaPctBps / 100).toFixed(1) : '0.0';
  const isDeltaPositive = (kpis?.salesDeltaPctBps ?? 0) >= 0;

  const hourlyTrendData = hourlySlice.map((slot) => ({
    label: slot.label,
    value: slot.revenuePaise,
    formattedValue: formatINR(slot.revenuePaise),
    sub: `${slot.orderCount} ord`,
  }));

  const channelColor = (ch: string, idx: number) => {
    if (ch === 'ZOMATO') return '#e23744';
    if (ch === 'SWIGGY') return '#f97316';
    if (ch === 'DINE_IN') return '#226ed8';
    if (ch === 'TAKEAWAY') return '#118a63';
    return CHART_COLORS[idx % CHART_COLORS.length]!;
  };

  const channelSlices = (summary?.channelMix ?? []).map((ch, idx) => ({
    id: ch.channel,
    label: ch.channel.replace('_', ' '),
    value: ch.revenuePaise,
    formattedValue: formatINR(ch.revenuePaise),
    sub: `${ch.orderCount} orders`,
    color: channelColor(ch.channel, idx),
  }));

  const pnlSlices = summary?.pnlSnapshot
    ? [
        {
          id: 'cogs',
          label: 'Food Cost & Waste',
          value: Math.max(0, summary.pnlSnapshot.totalCogsPaise),
          formattedValue: formatINR(summary.pnlSnapshot.totalCogsPaise),
          color: '#e08e24',
        },
        {
          id: 'opex',
          label: 'OPEX & Platform Fees',
          value: Math.max(
            0,
            summary.pnlSnapshot.totalOpexPaise + summary.pnlSnapshot.totalAggregatorCostPaise,
          ),
          formattedValue: formatINR(
            summary.pnlSnapshot.totalOpexPaise + summary.pnlSnapshot.totalAggregatorCostPaise,
          ),
          color: '#6c5ce7',
        },
        ...(summary.pnlSnapshot.operatingProfitPaise > 0
          ? [
              {
                id: 'profit',
                label: 'Operating Profit',
                value: summary.pnlSnapshot.operatingProfitPaise,
                formattedValue: formatINR(summary.pnlSnapshot.operatingProfitPaise),
                color: '#118a63',
              },
            ]
          : []),
      ]
    : [];

  const att = summary?.attentionItems;
  const attentionRows = att
    ? [
        att.pendingOnlineOrdersCount > 0
          ? {
              key: 'online',
              title: `${att.pendingOnlineOrdersCount} pending Zomato/Swiggy order(s)`,
              sub: 'Accept within SLA to dispatch to KDS',
              href: '/online-orders',
            }
          : null,
        att.lowStockCount > 0
          ? {
              key: 'stock',
              title: `${att.lowStockCount} ingredient(s) below par stock`,
              sub: 'Trigger Purchase Order workflow',
              href: '/inventory',
            }
          : null,
        att.utilitySpikeCount > 0
          ? {
              key: 'util',
              title: `${att.utilitySpikeCount} utility spike alert(s) (>20% trailing avg)`,
              sub: 'Inspect electricity / LPG consumption & bills',
              href: '/utilities',
            }
          : null,
        att.pendingExpensesCount > 0
          ? {
              key: 'exp',
              title: `${att.pendingExpensesCount} operating expense(s) awaiting approval`,
              sub: 'Owner sign-off required above ₹15,000',
              href: '/expenses',
            }
          : null,
        att.openWorkOrdersCount > 0
          ? {
              key: 'wo',
              title: `${att.openWorkOrdersCount} open maintenance work order(s)`,
              sub: 'Track equipment technician & SLA timers',
              href: '/work-orders',
            }
          : null,
        att.unapprovedClosingsCount > 0
          ? {
              key: 'closing',
              title: `${att.unapprovedClosingsCount} daily closing(s) pending sign-off`,
              sub: 'Manager approval required for cash variance > ₹100',
              href: '/daily-closing',
            }
          : null,
      ].filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  return (
    <ErpShell breadcrumb="Dashboard">
      <div className="heading">
        <div>
          <div className="eyebrow">CHICK CITY RESTAURANT OS · LIVE EXECUTIVE VIEW</div>
          <h1>Welcome back, {firstName} ✦</h1>
          <p>
            Live orders, kitchen flow, stock valuation, Zomato/Swiggy channels &amp; GST accounting
            for {summary?.branch.name ?? 'your active branch'}.
          </p>
        </div>

        <div className="actions">
          <select
            className="select"
            aria-label="Select dashboard period"
            value={preset}
            onChange={(e) => setPreset(e.target.value as ReportPeriodPreset)}
          >
            {PERIOD_OPTIONS.map((opt) => (
              <option key={opt.preset} value={opt.preset}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn primary"
            onClick={() => setOrderModalOpen(true)}
          >
            ＋ New order
          </button>
        </div>
      </div>

      {/* Active Outlet Command Strip */}
      <section
        className="panel"
        style={{
          marginBottom: 16,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 16,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <div className="cc-eyebrow">MULTI-BRANCH COMMAND</div>
          <h2 style={{ marginTop: 4 }}>
            {branches.length} {branches.length === 1 ? 'Outlet' : 'Outlets'} Active in Your
            Workspace
          </h2>
          <p>
            Signed in as <b>{user?.email}</b> ({user?.activeRole.replace('_', ' ')}) · Reporting
            window:{' '}
            <span className="mono">
              {summary?.range.fromDate ?? '—'} → {summary?.range.toDate ?? '—'}
            </span>
          </p>
        </div>
        <div className="actions" style={{ flexWrap: 'wrap' }}>
          <Link href="/branches" className="btn">
            Outlets ({branches.length})
          </Link>
          <Link href="/audit-logs" className="btn">
            Activity Ledger
          </Link>
          <Link href="/security" className="btn primary">
            2FA &amp; Terminals
          </Link>
        </div>
      </section>

      {error ? <div className="error-box">{error}</div> : null}

      <div className="cards">
        <div className="card">
          <div className="card-top">
            <span>Net sales ({periodLabel})</span>
            <span className="ico">₹</span>
          </div>
          <div className="value">{kpis ? formatINR(kpis.netSalesPaise) : '—'}</div>
          <span
            className="change"
            style={{ color: isDeltaPositive ? '#15966d' : '#b73737' }}
          >
            {isDeltaPositive ? '↗' : '↘'} {deltaPct}%
          </span>
          <span className="detail">
            vs prev period ({kpis ? formatINR(kpis.prevNetSalesPaise) : '—'})
          </span>
        </div>

        <div className="card">
          <div className="card-top">
            <span>Total orders</span>
            <span className="ico violet">▣</span>
          </div>
          <div className="value">{kpis?.totalOrders ?? 0}</div>
          <span className="change">{summary?.channelMix.length ?? 0} active channels</span>
          <span className="detail">Dine-in, Takeaway, Zomato &amp; Swiggy</span>
        </div>

        <div className="card">
          <div className="card-top">
            <span>Average bill value</span>
            <span className="ico green">◉</span>
          </div>
          <div className="value">{kpis ? formatINR(kpis.avgBillValuePaise) : '—'}</div>
          <span className="change">Incl. GST: {kpis ? formatINR(kpis.grossInclTaxPaise) : '—'}</span>
          <span className="detail">tax-verified invoice billing</span>
        </div>

        <div className="card">
          <div className="card-top">
            <span>Operating profit</span>
            <span className="ico amber">⌁</span>
          </div>
          <div className="value">
            {kpis && kpis.operatingProfitPaise !== null
              ? formatINR(kpis.operatingProfitPaise)
              : 'Restricted'}
          </div>
          <span className="change">
            {kpis && kpis.operatingProfitPaise !== null
              ? 'Live EBITDA estimate'
              : 'Manager / Accountant only'}
          </span>
          <span className="detail">after COGS, fees, utilities &amp; payroll</span>
        </div>
      </div>

      <div className="grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Hourly Sales Trend (9 AM – 11 PM IST)</h2>
              <p>Live order revenue curve for {periodLabel}</p>
            </div>
            {can('report:sales:read') ? (
              <Link href="/sales-analytics" className="btn">
                Sales Report
              </Link>
            ) : null}
          </div>
          <div className="legend">
            <span>● Hourly Order Revenue</span>
            <strong>
              {kpis ? formatINR(kpis.netSalesPaise) : '—'}{' '}
              <small
                style={{
                  color: isDeltaPositive ? '#118a63' : '#c63737',
                  fontSize: 11.5,
                  fontWeight: 700,
                }}
              >
                {isDeltaPositive ? '+' : ''}
                {deltaPct}%
              </small>
            </strong>
          </div>
          <TrendAreaChart
            data={hourlyTrendData}
            color="#226ed8"
            height={186}
            emptyLabel="Orders placed during operating hours will plot here automatically."
          />
          <div className="foot">
            <span>● Real-time outlet revenue telemetry</span>
            {can('report:sales:read') ? (
              <Link href="/sales-analytics" className="link">
                View sales &amp; time patterns →
              </Link>
            ) : null}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Period Sales Target</h2>
              <p>Live goal progress</p>
            </div>
            {can('report:sales:read') ? (
              <Link href="/table-reports" className="link">
                RevPASH →
              </Link>
            ) : null}
          </div>
          <div className="target-value">
            {kpis ? formatINR(kpis.netSalesPaise) : '—'}{' '}
            <small>of {kpis ? formatINR(kpis.periodTargetPaise) : '—'}</small>
          </div>
          <div className="track">
            <div className="fill" style={{ width: `${targetPct}%` }} />
          </div>
          <div className="target-meta">
            <b>{kpis ? (kpis.targetAchievedBps / 100).toFixed(1) : '0.0'}% achieved</b>
            <span>
              {kpis
                ? formatINR(Math.max(0, kpis.periodTargetPaise - kpis.netSalesPaise))
                : '—'}{' '}
              to go
            </span>
          </div>
          <div className="tip">
            <b>✧ Real-time branch intelligence</b>
            <br />
            Explore hour-by-day rush heatmaps and table dwell RevPASH metrics under Reports &amp;
            Analytics.
          </div>
        </section>
      </div>

      <div className="lower">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 id="recent-orders-heading">Recent orders</h2>
              <p>Unified live feed across Dine-in, Takeaway, Zomato &amp; Swiggy</p>
            </div>
            <Link href="/orders" className="link">
              View all →
            </Link>
          </div>
          {loading && !summary ? (
            <p style={{ marginTop: 12 }}>Loading recent orders…</p>
          ) : !summary || summary.recentOrders.length === 0 ? (
            <p style={{ marginTop: 12 }}>No orders recorded in this branch yet.</p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="recent-orders-heading"
              className="table-wrapper"
              style={{ marginTop: 12 }}
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Channel</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Time (IST)</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.recentOrders.map((ord) => (
                    <tr key={ord.id}>
                      <th scope="row" className="id">
                        {ord.orderNumber}
                      </th>
                      <td data-label="Customer">{ord.customerName ?? 'Walk-in Guest'}</td>
                      <td data-label="Channel">
                        {ord.channel}
                        {ord.tableCode ? ` (${ord.tableCode})` : ''}
                      </td>
                      <td data-label="Amount">{formatINR(ord.totalPaise)}</td>
                      <td data-label="Status">
                        <span
                          className={`status ${
                            ord.status === 'CANCELLED'
                              ? 'danger'
                              : ord.status === 'IN_KITCHEN' || ord.status === 'OPEN'
                                ? 'warn'
                                : ord.status === 'READY'
                                  ? 'info'
                                  : ''
                          }`}
                        >
                          {ord.status}
                        </span>
                      </td>
                      <td data-label="Time (IST)">
                        {new Date(ord.createdAt).toLocaleTimeString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel">
          <DonutChart
            title="Order Channel Mix"
            subtitle={`Revenue share across dining & delivery (${periodLabel})`}
            slices={channelSlices}
            centerValue={String(kpis?.totalOrders ?? 0)}
            centerLabel="Total Orders"
            size={162}
            thickness={24}
            emptyLabel="No orders recorded in this period."
          />
        </section>
      </div>

      <div className="bottom">
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 14 }}>
            <div>
              <h2>Cost &amp; profit snapshot</h2>
              <p>Live operating margin &amp; cost allocation</p>
            </div>
            {can('report:pnl:read') ? (
              <Link href="/profit-loss" className="link">
                Details →
              </Link>
            ) : null}
          </div>
          {summary?.pnlSnapshot ? (
            <>
              <div style={{ marginBottom: 14 }}>
                <DonutChart
                  slices={pnlSlices}
                  centerValue={formatINR(summary.pnlSnapshot.netSalesPaise)}
                  centerLabel="Net Sales"
                  size={146}
                  thickness={22}
                  emptyLabel="Cost allocation appears once orders & expenses post."
                />
              </div>
              <div className="line">
                <span>Net sales (excl. GST)</span>
                <b>{formatINR(summary.pnlSnapshot.netSalesPaise)}</b>
              </div>
              <div className="line">
                <span>Food cost &amp; wastage (COGS)</span>
                <b>{formatINR(summary.pnlSnapshot.totalCogsPaise)}</b>
              </div>
              <div className="line">
                <span>OPEX, Utilities, Payroll &amp; Platform Fees</span>
                <b>
                  {formatINR(
                    summary.pnlSnapshot.totalOpexPaise +
                      summary.pnlSnapshot.totalAggregatorCostPaise,
                  )}
                </b>
              </div>
              <div className="line profit">
                <span>Operating profit · Estimated</span>
                <b>{formatINR(summary.pnlSnapshot.operatingProfitPaise)}</b>
              </div>
            </>
          ) : (
            <p style={{ marginTop: 14 }}>
              Detailed P&amp;L and GST tax figures are restricted to Owner, Branch Manager, and
              Accountant roles.
            </p>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Needs attention</h2>
              <p>Live operational &amp; control alerts</p>
            </div>
            <b
              style={{
                color: attentionRows.length > 0 ? '#d47b43' : '#169b72',
                background: attentionRows.length > 0 ? '#fff1e9' : '#eaf7f1',
                padding: '4px 8px',
                borderRadius: 15,
                fontSize: 11,
              }}
            >
              {attentionRows.length}
            </b>
          </div>

          {attentionRows.length === 0 ? (
            <p style={{ marginTop: 14 }}>
              All operational thresholds, stock par levels, and closings are clear.
            </p>
          ) : (
            attentionRows.map((item) => (
              <button
                key={item.key}
                type="button"
                className="attention"
                onClick={() => router.push(item.href)}
              >
                <span>
                  {item.title}
                  <small>{item.sub}</small>
                </span>
                <span>›</span>
              </button>
            ))
          )}
        </section>
      </div>

      <footer className="footer">
        <span>Chick City Restaurant OS · Thrissur · Kochi · Calicut</span>
        <span>
          {can('report:pnl:read') ? (
            <Link href="/gst-reports" className="link">
              Open GST &amp; ITC Return Registers →
            </Link>
          ) : (
            'Multi-Branch Restaurant Management Suite'
          )}
        </span>
      </footer>

      <ModalDialog
        open={orderModalOpen}
        onClose={() => setOrderModalOpen(false)}
        eyebrow="QUICK ACTION"
        title="Create or manage orders"
        subtitle="Choose a channel to launch Chick City POS, Floor Plan, or Online Orders."
      >
        <div className="choices">
          {[
            { label: 'Dine-in (Floor Plan)', href: '/tables' },
            { label: 'Takeaway / Counter POS', href: '/pos' },
            { label: 'Zomato & Swiggy Queue', href: '/online-orders' },
            { label: 'Kitchen Display (KDS)', href: '/kds' },
            { label: 'Reception Monitor', href: '/reception' },
            { label: 'Billing & GST Invoices', href: '/billing' },
          ].map((choice) => (
            <button
              key={choice.label}
              type="button"
              onClick={() => {
                setOrderModalOpen(false);
                router.push(choice.href);
              }}
            >
              {choice.label} →
            </button>
          ))}
        </div>
      </ModalDialog>
    </ErpShell>
  );
}
