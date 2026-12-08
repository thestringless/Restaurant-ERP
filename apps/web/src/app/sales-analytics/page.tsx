'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  REPORT_PERIOD_PRESETS,
  buildSafeCsv,
  formatINR,
  type MenuEngineeringQuadrant,
  type ReportPeriodPreset,
} from '@chick-city/shared';
import { CHART_COLORS, ColumnBarChart, DonutChart, TrendAreaChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { downloadCsvFile } from '../../lib/csv-download';

interface SalesAnalyticsPayload {
  range: { preset: ReportPeriodPreset; fromDate: string; toDate: string; dayCount: number };
  kpis: {
    grossSalesPaise: number;
    discountPaise: number;
    refundsPaise: number;
    netSalesPaise: number;
    taxCollectedPaise: number;
    totalOrders: number;
    totalItemsSold: number;
    avgOrderValuePaise: number;
    peakHourLabel: string;
    peakDayLabel: string;
  };
  topItems: Array<{
    menuItemId: string;
    sku: string;
    itemName: string;
    categoryName: string;
    kitchenStation: string;
    quantitySold: number;
    revenuePaise: number;
    estimatedCogsPaise: number;
    grossProfitPaise: number;
    marginBps: number;
    revenueShareBps: number;
    quadrant: MenuEngineeringQuadrant;
  }>;
  categoryMix: Array<{ categoryName: string; quantitySold: number; revenuePaise: number }>;
  channelMix: Array<{
    channel: string;
    orderCount: number;
    revenuePaise: number;
    shareBps: number;
  }>;
  hourlyPattern: Array<{
    hourIst: number;
    label: string;
    orderCount: number;
    revenuePaise: number;
  }>;
  weekdayPattern: Array<{
    dayIndex: number;
    dayName: string;
    orderCount: number;
    revenuePaise: number;
  }>;
  heatmap: Array<{
    dayIndex: number;
    dayName: string;
    hourIst: number;
    orderCount: number;
    revenuePaise: number;
  }>;
  dailyTrend: Array<{ date: string; orderCount: number; revenuePaise: number }>;
}

const PRESET_LABELS: Record<ReportPeriodPreset, string> = {
  TODAY: 'Today',
  YESTERDAY: 'Yesterday',
  LAST_7_DAYS: 'Last 7 Days',
  THIS_MONTH: 'This Month',
  LAST_30_DAYS: 'Last 30 Days',
  CUSTOM: 'Custom',
};

function quadrantBadgeClass(q: MenuEngineeringQuadrant): string {
  switch (q) {
    case 'STAR':
      return '';
    case 'PLOWHORSE':
      return 'info';
    case 'PUZZLE':
      return 'warn';
    case 'DOG':
      return 'danger';
  }
}

export default function SalesAnalyticsPage() {
  const { activeBranchId } = useAuth();
  const [preset, setPreset] = useState<ReportPeriodPreset>('LAST_30_DAYS');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [data, setData] = useState<SalesAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ preset });
      if (preset === 'CUSTOM' && fromDate && toDate) {
        qs.set('from', fromDate);
        qs.set('to', toDate);
      }
      const res = await apiFetch<SalesAnalyticsPayload>(`/reports/sales-analytics?${qs.toString()}`);
      setData(res);
      if (preset !== 'CUSTOM') {
        setFromDate(res.range.fromDate);
        setToDate(res.range.toDate);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sales analytics.');
    } finally {
      setLoading(false);
    }
  }, [preset, fromDate, toDate]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics, activeBranchId]);

  function handleExportCsv() {
    if (!data) return;
    const csv = buildSafeCsv(
      [
        'SKU',
        'Item Name',
        'Category',
        'Station',
        'Qty Sold',
        'Revenue (INR)',
        'Est. COGS (INR)',
        'Gross Profit (INR)',
        'Margin (%)',
        'Revenue Share (%)',
        'Quadrant',
      ],
      data.topItems.map((item) => [
        item.sku,
        item.itemName,
        item.categoryName,
        item.kitchenStation,
        item.quantitySold,
        (item.revenuePaise / 100).toFixed(2),
        (item.estimatedCogsPaise / 100).toFixed(2),
        (item.grossProfitPaise / 100).toFixed(2),
        (item.marginBps / 100).toFixed(2),
        (item.revenueShareBps / 100).toFixed(2),
        item.quadrant,
      ]),
    );
    downloadCsvFile(`chick-city-sales-items-${data.range.fromDate}-to-${data.range.toDate}.csv`, csv);
  }

  const maxHeatRev = Math.max(1, ...(data?.heatmap.map((c) => c.revenuePaise) ?? [1]));
  const operatingHoursSlice = data?.hourlyPattern.slice(9, 24) ?? [];

  const hourlyTrendSeries = operatingHoursSlice.map((slot) => ({
    label: slot.label,
    value: slot.revenuePaise,
    formattedValue: formatINR(slot.revenuePaise),
    sub: `${slot.orderCount} ord`,
  }));

  const weekdayBarSeries = (data?.weekdayPattern ?? []).map((day) => ({
    label: day.dayName.slice(0, 3),
    value: day.revenuePaise,
    formattedValue: formatINR(day.revenuePaise),
    sub: `${day.orderCount} orders`,
    color: day.dayName === data?.kpis.peakDayLabel ? '#118a63' : '#226ed8',
  }));

  const channelSlices = (data?.channelMix ?? []).map((c, idx) => ({
    id: c.channel,
    label: c.channel.replace('_', ' '),
    value: c.revenuePaise,
    formattedValue: formatINR(c.revenuePaise),
    sub: `${c.orderCount} orders`,
    color:
      c.channel === 'ZOMATO'
        ? '#e23744'
        : c.channel === 'SWIGGY'
          ? '#f97316'
          : CHART_COLORS[idx % CHART_COLORS.length]!,
  }));

  const categorySlices = (data?.categoryMix ?? []).slice(0, 6).map((cat, idx) => ({
    id: cat.categoryName,
    label: cat.categoryName,
    value: cat.revenuePaise,
    formattedValue: formatINR(cat.revenuePaise),
    sub: `${cat.quantitySold} dishes`,
    color: CHART_COLORS[idx % CHART_COLORS.length]!,
  }));

  const quadrantDefs: Array<{ key: MenuEngineeringQuadrant; label: string; color: string }> = [
    { key: 'STAR', label: 'Star (High Vol & Margin)', color: '#118a63' },
    { key: 'PLOWHORSE', label: 'Plowhorse (High Vol)', color: '#226ed8' },
    { key: 'PUZZLE', label: 'Puzzle (High Margin)', color: '#e08e24' },
    { key: 'DOG', label: 'Dog (Review Recipe)', color: '#c63737' },
  ];
  const quadrantSlices = quadrantDefs
    .map((qd) => {
      const items = (data?.topItems ?? []).filter((item) => item.quadrant === qd.key);
      return {
        id: qd.key,
        label: qd.label,
        value: items.length,
        formattedValue: `${items.length} dish${items.length === 1 ? '' : 'es'}`,
        sub: formatINR(items.reduce((s, item) => s + item.revenuePaise, 0)),
        color: qd.color,
      };
    })
    .filter((s) => s.value > 0);

  return (
    <ErpShell breadcrumb="Sales & Time Patterns">
      <div className="heading">
        <div>
          <div className="eyebrow">MENU ENGINEERING &amp; TIME INTELLIGENCE</div>
          <h1>Sales &amp; Time Pattern Analytics</h1>
          <p>
            Best-selling items ranked by revenue, quantity &amp; BOM margin, 24-hour IST rush curves,
            and day-of-week heatmaps.
          </p>
        </div>
        <div className="actions" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn"
            onClick={() => handleExportCsv()}
            disabled={!data || data.topItems.length === 0}
          >
            Export Top Items CSV
          </button>
          <button type="button" className="btn primary" onClick={() => loadAnalytics()}>
            Refresh
          </button>
        </div>
      </div>

      {/* Period Filter Strip */}
      <section className="panel" style={{ marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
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
          <label htmlFor="sa-from">From</label>
          <input
            id="sa-from"
            type="date"
            className="input"
            style={{ width: 145, height: 32 }}
            value={fromDate}
            onChange={(e) => {
              setPreset('CUSTOM');
              setFromDate(e.target.value);
            }}
          />
          <label htmlFor="sa-to">To</label>
          <input
            id="sa-to"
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

      {loading && !data ? (
        <section className="panel">
          <p>Loading live sales analytics…</p>
        </section>
      ) : data ? (
        <>
          <div className="cards">
            <div className="card">
              <div className="card-top">
                <span>Net Sales (Excl. GST)</span>
                <span className="ico green">₹</span>
              </div>
              <div className="value">{formatINR(data.kpis.netSalesPaise)}</div>
              <span className="change">Tax: {formatINR(data.kpis.taxCollectedPaise)}</span>
              <span className="detail">
                Disc: {formatINR(data.kpis.discountPaise)} · Ref: {formatINR(data.kpis.refundsPaise)}
              </span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Orders &amp; Items Sold</span>
                <span className="ico">▣</span>
              </div>
              <div className="value">{data.kpis.totalOrders}</div>
              <span className="change">{data.kpis.totalItemsSold} dishes served</span>
              <span className="detail">Avg order {formatINR(data.kpis.avgOrderValuePaise)}</span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Peak Rush Hour (IST)</span>
                <span className="ico amber">⏱</span>
              </div>
              <div className="value" style={{ fontSize: 20 }}>
                {data.kpis.peakHourLabel}
              </div>
              <span className="change">Busiest day: {data.kpis.peakDayLabel}</span>
              <span className="detail">Staffing &amp; prep window</span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Top Dish Revenue</span>
                <span className="ico violet">★</span>
              </div>
              <div className="value" style={{ fontSize: 18 }}>
                {data.topItems[0]?.itemName ?? '—'}
              </div>
              <span className="change">
                {data.topItems[0] ? formatINR(data.topItems[0].revenuePaise) : formatINR(0)}
              </span>
              <span className="detail">
                {data.topItems[0] ? `${data.topItems[0].quantitySold} sold (${data.topItems[0].quadrant})` : 'No sales yet'}
              </span>
            </div>
          </div>

          {/* Hourly Revenue Curve & Weekday Bar Chart */}
          <div className="charts-grid">
            <section className="panel">
              <TrendAreaChart
                title="Hourly Revenue Curve (9 AM – 11 PM IST)"
                subtitle={`Lunch & dinner peaks across ${data.range.fromDate} to ${data.range.toDate}`}
                data={hourlyTrendSeries}
                color="#226ed8"
                height={200}
              />
            </section>

            <section className="panel">
              <ColumnBarChart
                title="Revenue by Day of Week"
                subtitle={`Peak day highlighted in green (${data.kpis.peakDayLabel})`}
                data={weekdayBarSeries}
                defaultColor="#226ed8"
                height={200}
              />
            </section>
          </div>

          {/* 3-Column Donut Breakdowns */}
          <div className="charts-grid three-col">
            <section className="panel">
              <DonutChart
                title="Channel Revenue Share"
                subtitle="Dine-in, Takeaway & Aggregators"
                slices={channelSlices}
                centerValue={formatINR(data.kpis.netSalesPaise)}
                centerLabel="Net Sales"
                size={150}
                thickness={22}
              />
            </section>
            <section className="panel">
              <DonutChart
                title="Top Menu Categories"
                subtitle="Revenue contribution by category"
                slices={categorySlices}
                centerValue={String(data.kpis.totalItemsSold)}
                centerLabel="Dishes Sold"
                size={150}
                thickness={22}
              />
            </section>
            <section className="panel">
              <DonutChart
                title="Menu Engineering Mix"
                subtitle="Profitability vs popularity quadrants"
                slices={quadrantSlices}
                centerValue={String(data.topItems.length)}
                centerLabel="Active Dishes"
                size={150}
                thickness={22}
              />
            </section>
          </div>

          {/* 7x24 Day-by-Hour Rush Heatmap */}
          <section className="panel" style={{ marginBottom: 14 }}>
            <div className="panel-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 id="heatmap-heading">Day × Hour Time Pattern Heatmap (IST)</h2>
                <p>Darker blue cells indicate heavier order revenue periods by weekday &amp; hour</p>
              </div>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="heatmap-heading"
              className="table-wrapper"
            >
              <table className="tbl r-table" style={{ minWidth: 740 }}>
                <thead>
                  <tr>
                    <th>Day</th>
                    {operatingHoursSlice.map((h) => (
                      <th key={h.hourIst} style={{ fontSize: 9.5, textAlign: 'center' }}>
                        {h.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.weekdayPattern.map((day) => (
                    <tr key={day.dayIndex}>
                      <th scope="row">
                        {day.dayName}{' '}
                        <span style={{ fontSize: 10.5, color: 'var(--muted)', fontWeight: 500 }}>
                          ({day.orderCount})
                        </span>
                      </th>
                      {operatingHoursSlice.map((h) => {
                        const cell = data.heatmap[day.dayIndex * 24 + h.hourIst];
                        const ratio = cell && cell.revenuePaise > 0 ? cell.revenuePaise / maxHeatRev : 0;
                        const bg =
                          ratio === 0
                            ? '#f4f7fb'
                            : ratio < 0.35
                              ? '#cfe3f8'
                              : ratio < 0.7
                                ? '#6ba6e3'
                                : '#1e6db8';
                        const color = ratio >= 0.7 ? '#fff' : '#24364c';
                        return (
                          <td
                            key={h.hourIst}
                            data-label={h.label}
                            title={`${day.dayName} ${h.label}: ${formatINR(cell?.revenuePaise ?? 0)} (${cell?.orderCount ?? 0} orders)`}
                            style={{
                              textAlign: 'center',
                              background: bg,
                              color,
                              fontSize: 10.5,
                              fontWeight: ratio > 0 ? 700 : 400,
                              borderLeft: '2px solid #fff',
                              borderRight: '2px solid #fff',
                            }}
                          >
                            {cell && cell.orderCount > 0 ? cell.orderCount : '·'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Top-Selling Menu Engineering Table */}
          <section className="panel">
            <div className="panel-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 id="top-items-heading">
                  Menu Engineering Matrix &amp; Best-Selling Dishes ({data.topItems.length})
                </h2>
                <p>
                  STAR = High Volume + High Profit · PLOWHORSE = High Volume + Lower Margin ·
                  PUZZLE = Niche + High Margin · DOG = Review Recipe/Pricing
                </p>
              </div>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="top-items-heading"
              className="table-wrapper"
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>Dish</th>
                    <th>Category / Station</th>
                    <th>Qty Sold</th>
                    <th>Revenue</th>
                    <th>Est. COGS</th>
                    <th>Gross Profit</th>
                    <th>Margin</th>
                    <th>Quadrant</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topItems.map((item) => (
                    <tr key={item.menuItemId}>
                      <th scope="row">
                        <div>{item.itemName}</div>
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--muted)' }}>
                          {item.sku} · {(item.revenueShareBps / 100).toFixed(1)}% share
                        </div>
                      </th>
                      <td data-label="Category / Station">
                        {item.categoryName} · {item.kitchenStation}
                      </td>
                      <td data-label="Qty Sold">
                        <b>{item.quantitySold}</b>
                      </td>
                      <td data-label="Revenue">
                        <b>{formatINR(item.revenuePaise)}</b>
                      </td>
                      <td data-label="Est. COGS">{formatINR(item.estimatedCogsPaise)}</td>
                      <td data-label="Gross Profit" style={{ color: 'var(--green)', fontWeight: 700 }}>
                        {formatINR(item.grossProfitPaise)}
                      </td>
                      <td data-label="Margin">{(item.marginBps / 100).toFixed(1)}%</td>
                      <td data-label="Quadrant">
                        <span className={`status ${quadrantBadgeClass(item.quadrant)}`}>
                          {item.quadrant}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </ErpShell>
  );
}
