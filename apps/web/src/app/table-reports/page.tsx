'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  REPORT_PERIOD_PRESETS,
  buildSafeCsv,
  formatINR,
  type ReportPeriodPreset,
} from '@chick-city/shared';
import { CHART_COLORS, ColumnBarChart, DonutChart, HorizontalMeterChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { downloadCsvFile } from '../../lib/csv-download';

interface TableOccupancyPayload {
  range: {
    preset: ReportPeriodPreset;
    fromDate: string;
    toDate: string;
    dayCount: number;
    operatingHoursPerDay: number;
  };
  kpis: {
    totalTables: number;
    totalSeats: number;
    totalSessions: number;
    totalCovers: number;
    dineInRevenuePaise: number;
    availableSeatHours: number;
    revPashPaise: number;
    avgDwellMinutes: number;
    tableTurnoverBps: number;
    seatToKotMinutes: number;
    kotToServeMinutes: number;
    serveToBillMinutes: number;
  };
  bySection: Array<{
    sectionId: string;
    sectionName: string;
    tableCount: number;
    seats: number;
    sessionsCount: number;
    covers: number;
    revenuePaise: number;
    avgDwellMinutes: number;
    revPashPaise: number;
  }>;
  byTable: Array<{
    tableId: string;
    code: string;
    sectionName: string;
    capacity: number;
    currentStatus: string;
    sessionsCount: number;
    covers: number;
    revenuePaise: number;
    avgDwellMinutes: number;
    revPashPaise: number;
    occupancyPctBps: number;
  }>;
  hourlyOccupancy: Array<{
    hourIst: number;
    label: string;
    sessionsCount: number;
    coversCount: number;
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

export default function TableReportsPage() {
  const { activeBranchId } = useAuth();
  const [preset, setPreset] = useState<ReportPeriodPreset>('LAST_30_DAYS');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [operatingHours, setOperatingHours] = useState('12');
  const [data, setData] = useState<TableOccupancyPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        preset,
        operatingHoursPerDay: operatingHours,
      });
      if (preset === 'CUSTOM' && fromDate && toDate) {
        qs.set('from', fromDate);
        qs.set('to', toDate);
      }
      const res = await apiFetch<TableOccupancyPayload>(`/reports/table-occupancy?${qs.toString()}`);
      setData(res);
      if (preset !== 'CUSTOM') {
        setFromDate(res.range.fromDate);
        setToDate(res.range.toDate);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load table occupancy report.');
    } finally {
      setLoading(false);
    }
  }, [preset, fromDate, toDate, operatingHours]);

  useEffect(() => {
    loadReport();
  }, [loadReport, activeBranchId]);

  function handleExportCsv() {
    if (!data) return;
    const csv = buildSafeCsv(
      [
        'Table Code',
        'Section',
        'Seats',
        'Sessions',
        'Covers',
        'Avg Dwell (min)',
        'Dine-In Revenue (INR)',
        'RevPASH (INR)',
      ],
      data.byTable.map((t) => [
        t.code,
        t.sectionName,
        t.capacity,
        t.sessionsCount,
        t.covers,
        t.avgDwellMinutes,
        (t.revenuePaise / 100).toFixed(2),
        (t.revPashPaise / 100).toFixed(2),
      ]),
    );
    downloadCsvFile(`chick-city-table-occupancy-${data.range.fromDate}-to-${data.range.toDate}.csv`, csv);
  }

  const hoursSlice = data?.hourlyOccupancy.slice(9, 24) ?? [];

  const hourlyCoverBars = hoursSlice.map((slot) => ({
    label: slot.label,
    value: slot.coversCount,
    formattedValue: `${slot.coversCount} covers`,
    sub: `${slot.sessionsCount} tables`,
    color: '#118a63',
  }));

  const sectionSlices = (data?.bySection ?? []).map((sec, idx) => ({
    id: sec.sectionId,
    label: sec.sectionName,
    value: sec.revenuePaise,
    formattedValue: formatINR(sec.revenuePaise),
    sub: `${sec.covers} covers · ${sec.avgDwellMinutes}m dwell`,
    color: CHART_COLORS[idx % CHART_COLORS.length]!,
  }));

  const pacingMeters = data
    ? [
        {
          label: 'Seat → KOT Fired',
          value: data.kpis.seatToKotMinutes,
          formattedValue: `${data.kpis.seatToKotMinutes} min`,
          sub: 'order taking speed',
          color: '#226ed8',
        },
        {
          label: 'KOT → Food Served',
          value: data.kpis.kotToServeMinutes,
          formattedValue: `${data.kpis.kotToServeMinutes} min`,
          sub: 'kitchen prep speed',
          color: '#e08e24',
        },
        {
          label: 'Serve → Bill Settled',
          value: data.kpis.serveToBillMinutes,
          formattedValue: `${data.kpis.serveToBillMinutes} min`,
          sub: 'dining & check drop',
          color: '#6c5ce7',
        },
      ]
    : [];

  return (
    <ErpShell breadcrumb="Table Occupancy Reports">
      <div className="heading">
        <div>
          <div className="eyebrow">FLOOR UTILIZATION &amp; REVPASH</div>
          <h1>Table Occupancy &amp; Turnover Report</h1>
          <p>
            Revenue Per Available Seat Hour (RevPASH), guest dwell times, kitchen service pacing, and
            section-level table utilization.
          </p>
        </div>
        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => handleExportCsv()}
            disabled={!data || data.byTable.length === 0}
          >
            Export Table CSV
          </button>
          <button type="button" className="btn primary" onClick={() => loadReport()}>
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <section className="panel" style={{ marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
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
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
          <label htmlFor="tr-hours">Open Hrs/Day</label>
          <select
            id="tr-hours"
            className="select"
            style={{ height: 32 }}
            value={operatingHours}
            onChange={(e) => setOperatingHours(e.target.value)}
          >
            <option value="8">8 hrs</option>
            <option value="12">12 hrs</option>
            <option value="14">14 hrs</option>
            <option value="16">16 hrs</option>
          </select>
          <label htmlFor="tr-from">From</label>
          <input
            id="tr-from"
            type="date"
            className="input"
            style={{ width: 140, height: 32 }}
            value={fromDate}
            onChange={(e) => {
              setPreset('CUSTOM');
              setFromDate(e.target.value);
            }}
          />
          <label htmlFor="tr-to">To</label>
          <input
            id="tr-to"
            type="date"
            className="input"
            style={{ width: 140, height: 32 }}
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
          <p>Loading table occupancy metrics…</p>
        </section>
      ) : data ? (
        <>
          <div className="cards">
            <div className="card">
              <div className="card-top">
                <span>RevPASH (Per Seat-Hour)</span>
                <span className="ico green">₹</span>
              </div>
              <div className="value">{formatINR(data.kpis.revPashPaise, { showPaise: true })}</div>
              <span className="change">{data.kpis.availableSeatHours} seat-hrs capacity</span>
              <span className="detail">{formatINR(data.kpis.dineInRevenuePaise)} dine-in net</span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Avg Guest Dwell Time</span>
                <span className="ico amber">⏱</span>
              </div>
              <div className="value">{data.kpis.avgDwellMinutes} min</div>
              <span className="change">Seat → KOT: {data.kpis.seatToKotMinutes}m</span>
              <span className="detail">
                KOT → Serve: {data.kpis.kotToServeMinutes}m · Bill: {data.kpis.serveToBillMinutes}m
              </span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Covers &amp; Sessions</span>
                <span className="ico">◩</span>
              </div>
              <div className="value">{data.kpis.totalCovers}</div>
              <span className="change">{data.kpis.totalSessions} table seatings</span>
              <span className="detail">
                Across {data.kpis.totalTables} tables ({data.kpis.totalSeats} seats)
              </span>
            </div>

            <div className="card">
              <div className="card-top">
                <span>Table Turnover Ratio</span>
                <span className="ico violet">↻</span>
              </div>
              <div className="value">{(data.kpis.tableTurnoverBps / 100).toFixed(2)}×</div>
              <span className="change">Seatings per table</span>
              <span className="detail">{data.range.dayCount}-day window</span>
            </div>
          </div>

          <div className="charts-grid">
            <section className="panel">
              <ColumnBarChart
                title="Hourly Covers Seated (9 AM – 11 PM IST)"
                subtitle="Guest waves across lunch and dinner shifts"
                data={hourlyCoverBars}
                defaultColor="#118a63"
                height={200}
              />
            </section>

            <section className="panel">
              <DonutChart
                title="Dine-In Revenue by Section"
                subtitle="Dining Hall vs Family Cabin vs Ground Floor share"
                slices={sectionSlices}
                centerValue={formatINR(data.kpis.dineInRevenuePaise)}
                centerLabel="Dine-In Net"
              />
            </section>
          </div>

          <div className="grid" style={{ marginBottom: 16 }}>
            <section className="panel">
              <div className="panel-head" style={{ marginBottom: 12 }}>
                <div>
                  <h2 id="section-occ-heading">Section Performance Matrix</h2>
                  <p>Seats, covers, dwell time, and dine-in revenue per floor zone</p>
                </div>
              </div>
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="section-occ-heading"
                className="table-wrapper"
              >
                <table className="tbl r-table">
                  <thead>
                    <tr>
                      <th>Section</th>
                      <th>Seats</th>
                      <th>Covers</th>
                      <th>Dwell</th>
                      <th>Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.bySection.map((sec) => (
                      <tr key={sec.sectionId}>
                        <th scope="row">{sec.sectionName}</th>
                        <td data-label="Seats">{sec.seats}</td>
                        <td data-label="Covers">
                          {sec.covers} ({sec.sessionsCount} turns)
                        </td>
                        <td data-label="Dwell">{sec.avgDwellMinutes}m</td>
                        <td data-label="Revenue">
                          <b>{formatINR(sec.revenuePaise)}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel">
              <HorizontalMeterChart
                title="Guest Service Pacing"
                subtitle={`Average dwell ${data.kpis.avgDwellMinutes} min split across stages`}
                items={pacingMeters}
                emptyLabel="Service timing breakdown appears once dine-in tables close."
              />
            </section>
          </div>

          <section className="panel">
            <div className="panel-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 id="table-perf-heading">
                  Per-Table Occupancy, Dwell Time &amp; RevPASH ({data.byTable.length})
                </h2>
                <p>Compare floor table utilization across all sections</p>
              </div>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="table-perf-heading"
              className="table-wrapper"
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>Table</th>
                    <th>Section</th>
                    <th>Seats</th>
                    <th>Live Status</th>
                    <th>Seatings</th>
                    <th>Covers</th>
                    <th>Avg Dwell</th>
                    <th>Dine-In Revenue</th>
                    <th>RevPASH</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byTable.map((t) => (
                    <tr key={t.tableId}>
                      <th scope="row" className="id">
                        {t.code}
                      </th>
                      <td data-label="Section">{t.sectionName}</td>
                      <td data-label="Seats">{t.capacity}</td>
                      <td data-label="Live Status">
                        <span className={`status ${t.currentStatus === 'VACANT' ? '' : 'warn'}`}>
                          {t.currentStatus}
                        </span>
                      </td>
                      <td data-label="Seatings">{t.sessionsCount}</td>
                      <td data-label="Covers">{t.covers}</td>
                      <td data-label="Avg Dwell">{t.avgDwellMinutes} min</td>
                      <td data-label="Dine-In Revenue">
                        <b>{formatINR(t.revenuePaise)}</b>
                      </td>
                      <td data-label="RevPASH" style={{ color: 'var(--green)', fontWeight: 700 }}>
                        {formatINR(t.revPashPaise, { showPaise: true })}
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
