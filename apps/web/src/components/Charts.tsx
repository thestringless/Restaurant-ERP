'use client';

import React, { useId, useState } from 'react';

export const CHART_COLORS = [
  '#226ed8', // Cobalt Blue
  '#118a63', // Emerald Green
  '#e08e24', // Warm Saffron
  '#6c5ce7', // Royal Violet
  '#e23744', // Zomato Coral
  '#0d9488', // Deep Teal
  '#f97316', // Swiggy Tangerine
  '#64748b', // Slate
] as const;

export interface DonutSlice {
  id?: string;
  label: string;
  value: number;
  formattedValue?: string;
  color: string;
  sub?: string;
}

export function DonutChart({
  title,
  subtitle,
  slices,
  centerLabel = 'Total',
  centerValue,
  size = 166,
  thickness = 24,
  emptyLabel = 'No data available for this selection.',
}: {
  title?: string;
  subtitle?: string;
  slices: DonutSlice[];
  centerLabel?: string;
  centerValue?: string;
  size?: number;
  thickness?: number;
  emptyLabel?: string;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const positiveSlices = slices.filter((s) => Number.isFinite(s.value) && s.value > 0);
  const total = positiveSlices.reduce((sum, s) => sum + s.value, 0);

  const cx = size / 2;
  const cy = size / 2;
  const radius = Math.max(16, (size - thickness - 10) / 2);
  const circumference = 2 * Math.PI * radius;

  const activeSlice = activeIdx !== null ? positiveSlices[activeIdx] ?? null : null;
  const activePct =
    activeSlice && total > 0 ? Math.round((activeSlice.value / total) * 100) : null;

  const displayVal = activeSlice
    ? (activeSlice.formattedValue ?? String(activeSlice.value))
    : (centerValue ?? String(total));
  const displayLbl = activeSlice
    ? `${activeSlice.label}${activePct !== null ? ` · ${activePct}%` : ''}`
    : centerLabel;

  let offsetAcc = 0;
  const segments = positiveSlices.map((slice, idx) => {
    const ratio = total > 0 ? slice.value / total : 0;
    const rawLen = ratio * circumference;
    const gap = positiveSlices.length > 1 ? Math.min(3.5, rawLen * 0.28) : 0;
    const dashLen = Math.max(1.5, rawLen - gap);
    const dashOffset = -offsetAcc;
    offsetAcc += rawLen;
    return {
      slice,
      idx,
      pct: Math.round(ratio * 100),
      dashArray: `${dashLen.toFixed(2)} ${Math.max(0, circumference - dashLen).toFixed(2)}`,
      dashOffset: dashOffset.toFixed(2),
    };
  });

  const ariaSummary =
    positiveSlices.length > 0
      ? `${title ?? 'Distribution chart'}: ${segments
          .map((s) => `${s.slice.label} ${s.pct}% (${s.slice.formattedValue ?? s.slice.value})`)
          .join(', ')}`
      : `${title ?? 'Distribution chart'}: no data`;

  return (
    <figure className="chart-figure">
      <figcaption className="visually-hidden">{ariaSummary}</figcaption>
      {title ? (
        <div className="chart-card-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {activeSlice ? (
            <span className="chart-hover-pill">
              <span
                className="chart-hover-dot"
                style={{ background: activeSlice.color }}
                aria-hidden="true"
              />
              {activeSlice.label}: {activeSlice.formattedValue ?? activeSlice.value} ({activePct}%)
            </span>
          ) : null}
        </div>
      ) : null}

      {positiveSlices.length === 0 || total <= 0 ? (
        <div className="chart-empty">{emptyLabel}</div>
      ) : (
        <div className="donut-layout">
          <div className="donut-svg-wrap" style={{ width: size, height: size }}>
            <svg
              className="donut-svg"
              width={size}
              height={size}
              viewBox={`0 0 ${size} ${size}`}
              role="img"
              aria-label={ariaSummary}
              onMouseLeave={() => setActiveIdx(null)}
            >
              <circle
                cx={cx}
                cy={cy}
                r={radius}
                fill="none"
                stroke="var(--chart-track)"
                strokeWidth={thickness}
              />
              <g transform={`rotate(-90 ${cx} ${cy})`}>
                {segments.map((seg) => {
                  const isHovered = activeIdx === seg.idx;
                  const isDimmed = activeIdx !== null && !isHovered;
                  return (
                    <circle
                      key={seg.slice.id ?? `${seg.slice.label}-${seg.idx}`}
                      className="donut-slice"
                      cx={cx}
                      cy={cy}
                      r={radius}
                      fill="none"
                      stroke={seg.slice.color}
                      strokeWidth={isHovered ? thickness + 4 : thickness}
                      strokeDasharray={seg.dashArray}
                      strokeDashoffset={seg.dashOffset}
                      strokeLinecap="butt"
                      opacity={isDimmed ? 0.36 : 1}
                      onMouseEnter={() => setActiveIdx(seg.idx)}
                    >
                      <title>
                        {seg.slice.label}: {seg.slice.formattedValue ?? seg.slice.value} ({seg.pct}%)
                      </title>
                    </circle>
                  );
                })}
              </g>
            </svg>
            <div className="donut-center">
              <span className="donut-center-val">{displayVal}</span>
              <span className="donut-center-lbl" title={displayLbl}>
                {displayLbl}
              </span>
            </div>
          </div>

          <div className="donut-legend" role="list">
            {segments.map((seg) => {
              const isActive = activeIdx === seg.idx;
              return (
                <button
                  key={seg.slice.id ?? `${seg.slice.label}-${seg.idx}`}
                  type="button"
                  role="listitem"
                  className={`donut-legend-row ${isActive ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(seg.idx)}
                  onMouseLeave={() => setActiveIdx(null)}
                  onFocus={() => setActiveIdx(seg.idx)}
                  onBlur={() => setActiveIdx(null)}
                >
                  <span className="donut-legend-left">
                    <span
                      className="donut-swatch"
                      style={{ background: seg.slice.color }}
                      aria-hidden="true"
                    />
                    <span style={{ minWidth: 0 }}>
                      <span className="donut-name">{seg.slice.label}</span>
                      {seg.slice.sub ? <span className="donut-sub">{seg.slice.sub}</span> : null}
                    </span>
                  </span>
                  <span className="donut-vals">
                    <b>{seg.slice.formattedValue ?? seg.slice.value}</b>
                    <span className="donut-pct">{seg.pct}%</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </figure>
  );
}

export interface SeriesPoint {
  label: string;
  value: number;
  formattedValue: string;
  sub?: string;
  color?: string;
}

export function TrendAreaChart({
  title,
  subtitle,
  data,
  color = '#226ed8',
  height = 195,
  emptyLabel = 'No trend data recorded for this period.',
}: {
  title?: string;
  subtitle?: string;
  data: SeriesPoint[];
  color?: string;
  height?: number;
  emptyLabel?: string;
}) {
  const gradId = useId().replace(/:/g, '');
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const hasValues = data.some((d) => d.value > 0);
  const maxVal = Math.max(1, ...data.map((d) => d.value));

  const vbW = 620;
  const vbH = height;
  const padL = 12;
  const padR = 12;
  const padT = 16;
  const padB = 14;
  const plotW = vbW - padL - padR;
  const plotH = vbH - padT - padB;

  const coords = data.map((d, i) => {
    const x =
      data.length <= 1 ? padL + plotW / 2 : padL + (i / (data.length - 1)) * plotW;
    const y = padT + plotH - (Math.max(0, d.value) / maxVal) * plotH;
    return { x, y, point: d, i };
  });

  let linePath = '';
  if (coords.length === 1) {
    const p = coords[0]!;
    linePath = `M ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  } else if (coords.length > 1) {
    linePath = coords
      .map((p, i) => {
        if (i === 0) return `M ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
        const prev = coords[i - 1]!;
        const midX = ((prev.x + p.x) / 2).toFixed(2);
        return `C ${midX} ${prev.y.toFixed(2)}, ${midX} ${p.y.toFixed(2)}, ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
      })
      .join(' ');
  }

  const baseY = (padT + plotH).toFixed(2);
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(2)} ${baseY} L ${coords[0]!.x.toFixed(2)} ${baseY} Z`
      : '';

  const peakPoint = data.reduce<SeriesPoint | null>(
    (best, curr) => (!best || curr.value > best.value ? curr : best),
    null,
  );
  const focusPoint = activeIdx !== null ? data[activeIdx] ?? null : peakPoint;

  const labelStep = Math.max(1, Math.ceil(data.length / 6));
  const axisLabels = data.filter((_, i) => i % labelStep === 0 || i === data.length - 1);

  const ariaSummary = hasValues
    ? `${title ?? 'Trend chart'}. Peak at ${peakPoint?.label ?? ''} with ${peakPoint?.formattedValue ?? ''}.`
    : `${title ?? 'Trend chart'}: no data.`;

  return (
    <figure className="chart-figure">
      <figcaption className="visually-hidden">{ariaSummary}</figcaption>
      {title ? (
        <div className="chart-card-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {focusPoint && hasValues ? (
            <span className="chart-hover-pill">
              <span className="chart-hover-dot" style={{ background: color }} aria-hidden="true" />
              {activeIdx !== null ? focusPoint.label : `Peak ${focusPoint.label}`}:{' '}
              {focusPoint.formattedValue}
              {focusPoint.sub ? ` (${focusPoint.sub})` : ''}
            </span>
          ) : null}
        </div>
      ) : null}

      {data.length === 0 || !hasValues ? (
        <div className="chart-empty">{emptyLabel}</div>
      ) : (
        <div className="svg-chart-wrap" onMouseLeave={() => setActiveIdx(null)}>
          <svg
            className="svg-chart"
            viewBox={`0 0 ${vbW} ${vbH}`}
            role="img"
            aria-label={ariaSummary}
          >
            <defs>
              <linearGradient id={`area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity="0.3" />
                <stop offset="100%" stopColor={color} stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const gy = (padT + plotH * t).toFixed(2);
              return (
                <line
                  key={t}
                  x1={padL}
                  x2={vbW - padR}
                  y1={gy}
                  y2={gy}
                  stroke={t === 1 ? 'var(--chart-axis)' : 'var(--chart-grid)'}
                  strokeWidth="1"
                  strokeDasharray={t === 1 ? undefined : '4 4'}
                />
              );
            })}

            {areaPath ? <path d={areaPath} fill={`url(#area-${gradId})`} /> : null}
            {linePath ? (
              <path
                d={linePath}
                fill="none"
                stroke={color}
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}

            {coords.map((c) => {
              const isHovered = activeIdx === c.i;
              const hitW = coords.length > 1 ? plotW / (coords.length - 1) : plotW;
              return (
                <g key={`${c.point.label}-${c.i}`}>
                  {isHovered ? (
                    <line
                      x1={c.x.toFixed(2)}
                      x2={c.x.toFixed(2)}
                      y1={padT}
                      y2={padT + plotH}
                      stroke={color}
                      strokeOpacity="0.4"
                      strokeDasharray="3 3"
                    />
                  ) : null}
                  {c.point.value > 0 || isHovered ? (
                    <circle
                      cx={c.x.toFixed(2)}
                      cy={c.y.toFixed(2)}
                      r={isHovered ? 5.2 : 3.2}
                      fill="var(--surface)"
                      stroke={color}
                      strokeWidth={isHovered ? 2.6 : 2}
                    />
                  ) : null}
                  <rect
                    x={Math.max(0, c.x - hitW / 2).toFixed(2)}
                    y={0}
                    width={hitW.toFixed(2)}
                    height={vbH}
                    fill="transparent"
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setActiveIdx(c.i)}
                  >
                    <title>
                      {c.point.label}: {c.point.formattedValue}
                      {c.point.sub ? ` (${c.point.sub})` : ''}
                    </title>
                  </rect>
                </g>
              );
            })}
          </svg>
          <div className="chart-axis-labels" aria-hidden="true">
            {axisLabels.map((pt, i) => (
              <span key={`${pt.label}-${i}`}>{pt.label}</span>
            ))}
          </div>
        </div>
      )}
    </figure>
  );
}

export function ColumnBarChart({
  title,
  subtitle,
  data,
  defaultColor = '#226ed8',
  height = 195,
  emptyLabel = 'No records available to chart.',
}: {
  title?: string;
  subtitle?: string;
  data: SeriesPoint[];
  defaultColor?: string;
  height?: number;
  emptyLabel?: string;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const hasValues = data.some((d) => d.value > 0);
  const maxVal = Math.max(1, ...data.map((d) => d.value));

  const vbW = 620;
  const vbH = height;
  const padL = 10;
  const padR = 10;
  const padT = 18;
  const padB = 26;
  const plotW = vbW - padL - padR;
  const plotH = vbH - padT - padB;
  const slotW = data.length > 0 ? plotW / data.length : plotW;
  const barW = Math.min(44, Math.max(10, slotW * 0.6));

  const peakPoint = data.reduce<SeriesPoint | null>(
    (best, curr) => (!best || curr.value > best.value ? curr : best),
    null,
  );
  const focusPoint = activeIdx !== null ? data[activeIdx] ?? null : peakPoint;

  const ariaSummary = hasValues
    ? `${title ?? 'Bar chart'}: ${data.map((d) => `${d.label} ${d.formattedValue}`).join(', ')}`
    : `${title ?? 'Bar chart'}: no data.`;

  return (
    <figure className="chart-figure">
      <figcaption className="visually-hidden">{ariaSummary}</figcaption>
      {title ? (
        <div className="chart-card-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {focusPoint && hasValues ? (
            <span className="chart-hover-pill">
              <span
                className="chart-hover-dot"
                style={{ background: focusPoint.color ?? defaultColor }}
                aria-hidden="true"
              />
              {focusPoint.label}: {focusPoint.formattedValue}
              {focusPoint.sub ? ` · ${focusPoint.sub}` : ''}
            </span>
          ) : null}
        </div>
      ) : null}

      {data.length === 0 || !hasValues ? (
        <div className="chart-empty">{emptyLabel}</div>
      ) : (
        <div className="svg-chart-wrap" onMouseLeave={() => setActiveIdx(null)}>
          <svg
            className="svg-chart"
            viewBox={`0 0 ${vbW} ${vbH}`}
            role="img"
            aria-label={ariaSummary}
          >
            {[0, 0.33, 0.66, 1].map((t) => {
              const gy = (padT + plotH * t).toFixed(2);
              return (
                <line
                  key={t}
                  x1={padL}
                  x2={vbW - padR}
                  y1={gy}
                  y2={gy}
                  stroke={t === 1 ? 'var(--chart-axis)' : 'var(--chart-grid)'}
                  strokeWidth="1"
                  strokeDasharray={t === 1 ? undefined : '4 4'}
                />
              );
            })}

            {data.map((d, idx) => {
              const ratio = Math.max(0, d.value) / maxVal;
              const h = d.value > 0 ? Math.max(6, ratio * plotH) : 3;
              const x = padL + idx * slotW + (slotW - barW) / 2;
              const y = padT + plotH - h;
              const fill = d.value > 0 ? (d.color ?? defaultColor) : 'var(--chart-track)';
              const isHovered = activeIdx === idx;
              const isDimmed = activeIdx !== null && !isHovered;
              const showEvery = data.length > 10 ? 2 : 1;

              return (
                <g
                  key={`${d.label}-${idx}`}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setActiveIdx(idx)}
                >
                  <rect
                    x={x.toFixed(2)}
                    y={y.toFixed(2)}
                    width={barW.toFixed(2)}
                    height={h.toFixed(2)}
                    rx={Math.min(6, barW / 3).toFixed(2)}
                    fill={fill}
                    opacity={isDimmed ? 0.45 : 1}
                  >
                    <title>
                      {d.label}: {d.formattedValue}
                      {d.sub ? ` (${d.sub})` : ''}
                    </title>
                  </rect>
                  {idx % showEvery === 0 ? (
                    <text
                      x={(x + barW / 2).toFixed(2)}
                      y={(vbH - 6).toFixed(2)}
                      textAnchor="middle"
                      fill={isHovered ? 'var(--ink)' : 'var(--muted)'}
                      fontSize="10.5"
                      fontWeight={isHovered ? '700' : '600'}
                    >
                      {d.label.length > 11 ? `${d.label.slice(0, 10)}…` : d.label}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </figure>
  );
}

export interface MeterItem {
  label: string;
  value: number;
  formattedValue: string;
  sub?: string;
  color: string;
}

export function HorizontalMeterChart({
  title,
  subtitle,
  items,
  emptyLabel = 'No items to display yet.',
}: {
  title?: string;
  subtitle?: string;
  items: MeterItem[];
  emptyLabel?: string;
}) {
  const positive = items.filter((item) => item.value > 0);
  const maxVal = Math.max(1, ...positive.map((item) => item.value));

  return (
    <figure className="chart-figure">
      <figcaption className="visually-hidden">
        {title ?? 'Ranked breakdown'}:{' '}
        {positive.map((i) => `${i.label} ${i.formattedValue}`).join(', ') || 'No data'}
      </figcaption>
      {title ? (
        <div className="chart-card-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
        </div>
      ) : null}

      {positive.length === 0 ? (
        <div className="chart-empty">{emptyLabel}</div>
      ) : (
        <div className="meter-list">
          {positive.map((item, idx) => {
            const widthPct = Math.max(6, Math.round((item.value / maxVal) * 100));
            return (
              <div key={`${item.label}-${idx}`} className="meter-item">
                <div className="meter-top">
                  <span className="meter-name">
                    {item.label}
                    {item.sub ? <span className="meter-meta">{item.sub}</span> : null}
                  </span>
                  <span className="meter-val">{item.formattedValue}</span>
                </div>
                <div className="meter-track" aria-hidden="true">
                  <div
                    className="meter-fill"
                    style={{ width: `${widthPct}%`, background: item.color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </figure>
  );
}
