'use client';

import React, { useId, useState } from 'react';
import { Skeleton, Typography } from 'antd';

import { CHART_SERIES_PALETTE } from '../../../lib/themeTokens';

const { Text } = Typography;

// Colour-blind-safe Okabe-Ito inspired palette harmonized with Social Hub tokens
export const CHART_PALETTE = CHART_SERIES_PALETTE;

const SR_ONLY_STYLE = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

function ChartShell({ title, summary, action, loading, height = 210, empty, children, tableFallback }) {
  return (
    <div
      className="neu-table-surface"
      style={{
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        minHeight: height + 64,
        position: 'relative',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          {title && (
            <Text strong style={{ fontSize: 15, color: 'var(--neu-heading)', display: 'block', lineHeight: 1.3 }}>
              {title}
            </Text>
          )}
          {summary && (
            <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)', display: 'block', marginTop: 2 }}>
              {summary}
            </Text>
          )}
        </div>
        {action && <div style={{ flexShrink: 0 }}>{action}</div>}
      </div>

      {loading ? (
        <div style={{ height, display: 'flex', alignItems: 'center' }}>
          <Skeleton active paragraph={{ rows: 4 }} title={false} style={{ width: '100%' }} />
        </div>
      ) : empty ? (
        <div style={{ height, display: 'grid', placeItems: 'center', color: 'var(--neu-muted)', fontSize: 12.5 }}>
          No data in this period
        </div>
      ) : (
        <div style={{ width: '100%', minHeight: height, position: 'relative' }}>{children}</div>
      )}

      {tableFallback && <div style={SR_ONLY_STYLE}>{tableFallback}</div>}
    </div>
  );
}

/**
 * Tiny inline trend sparkline SVG (zero dependencies).
 */
export function Sparkline({ data = [], color = '#7B68EE', width = 68, height = 24, ariaLabel = 'Trend sparkline' }) {
  const nums = data.map((v) => Number(v || 0));
  if (nums.length < 2) return null;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const pts = nums
    .map((v, i) => {
      const x = (i / (nums.length - 1)) * (width - 4) + 2;
      const y = height - 3 - ((v - min) / span) * (height - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} style={{ display: 'block' }}>
      <polyline fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

/**
 * Circular quota progress ring SVG.
 */
export function ProgressRing({ percent = 0, size = 56, strokeWidth = 6, color = '#7B68EE', label }) {
  const pct = Math.max(0, Math.min(100, Number(percent) || 0));
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;
  const stroke = pct >= 90 ? '#BE123C' : pct >= 75 ? '#D97706' : color;

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label || 'Usage'}: ${pct}%`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(0,0,0,0.08)" strokeWidth={strokeWidth} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fontSize={11.5} fontWeight={600} fill="var(--neu-heading)">
          {pct}%
        </text>
      </svg>
      {label && <Text style={{ fontSize: 11.5, color: 'var(--neu-muted)' }}>{label}</Text>}
    </div>
  );
}

/**
 * Multi-series responsive SVG line/area chart with accessible table fallback.
 */
export function LineChart({
  title,
  summary,
  action,
  labels = [],
  series = [],
  loading = false,
  area = true,
  height = 195,
  ariaLabel,
}) {
  const gradId = useId();
  const [hoverIdx, setHoverIdx] = useState(null);
  const w = 520;
  const h = height;
  const padL = 36;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const allVals = series.flatMap((s) => (s.data || []).map((v) => Number(v || 0)));
  const hasData = labels.length > 0 && allVals.some((v) => v > 0);
  const maxVal = Math.max(1, ...allVals);

  const getX = (i) => (labels.length <= 1 ? padL + plotW / 2 : padL + (i / (labels.length - 1)) * plotW);
  const getY = (v) => padT + plotH - (Number(v || 0) / maxVal) * plotH;

  const tableFallback = (
    <table>
      <caption>{title || ariaLabel || 'Line chart data'}</caption>
      <thead>
        <tr>
          <th>Date</th>
          {series.map((s) => <th key={s.name}>{s.name}</th>)}
        </tr>
      </thead>
      <tbody>
        {labels.map((lbl, idx) => (
          <tr key={lbl}>
            <td>{lbl}</td>
            {series.map((s) => <td key={s.name}>{s.data?.[idx] ?? 0}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <ChartShell title={title} summary={summary} action={action} loading={loading} height={height} empty={!hasData} tableFallback={tableFallback}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label={ariaLabel || title || 'Line chart'}>
        {[0, 0.5, 1].map((t) => {
          const y = padT + plotH * (1 - t);
          const val = Math.round(maxVal * t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(0,0,0,0.07)" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="var(--neu-muted)">{val}</text>
            </g>
          );
        })}

        {series.map((s, sIdx) => {
          const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length];
          const pts = labels.map((_, i) => `${getX(i).toFixed(1)},${getY(s.data?.[i] ?? 0).toFixed(1)}`).join(' ');
          const areaPts = `${getX(0).toFixed(1)},${padT + plotH} ${pts} ${getX(labels.length - 1).toFixed(1)},${padT + plotH}`;
          return (
            <g key={s.name}>
              {area && sIdx === 0 && (
                <>
                  <defs>
                    <linearGradient id={`${gradId}-${sIdx}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={color} stopOpacity="0.22" />
                      <stop offset="100%" stopColor={color} stopOpacity="0.01" />
                    </linearGradient>
                  </defs>
                  <polygon points={areaPts} fill={`url(#${gradId}-${sIdx})`} />
                </>
              )}
              <polyline fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
              {hoverIdx !== null && (
                <circle cx={getX(hoverIdx)} cy={getY(s.data?.[hoverIdx] ?? 0)} r="4" fill={color} stroke="#fff" strokeWidth="1.5" />
              )}
            </g>
          );
        })}

        {labels.map((lbl, i) => {
          const step = Math.max(1, Math.ceil(labels.length / 6));
          const showLbl = i === 0 || i === labels.length - 1 || i % step === 0;
          return (
            <g key={lbl}>
              {showLbl && (
                <text x={getX(i)} y={h - 6} textAnchor="middle" fontSize="10" fill="var(--neu-muted)">
                  {String(lbl).slice(5)}
                </text>
              )}
              <rect
                x={getX(i) - plotW / Math.max(labels.length * 2, 2)}
                y={padT}
                width={plotW / Math.max(labels.length, 1)}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                onFocus={() => setHoverIdx(i)}
                onBlur={() => setHoverIdx(null)}
              />
            </g>
          );
        })}
      </svg>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {series.map((s, idx) => (
            <span key={s.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--neu-muted)' }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: s.color || CHART_PALETTE[idx % CHART_PALETTE.length] }} />
              {s.name}
            </span>
          ))}
        </div>
        {hoverIdx !== null && (
          <Text style={{ fontSize: 11.5, color: 'var(--neu-heading)' }}>
            {labels[hoverIdx]}: {series.map((s) => `${s.name} ${s.data?.[hoverIdx] ?? 0}`).join(' · ')}
          </Text>
        )}
      </div>
    </ChartShell>
  );
}

/**
 * Responsive SVG BarChart (vertical or horizontal) with accessible table fallback.
 */
export function BarChart({
  title,
  summary,
  action,
  items = [],
  horizontal = false,
  loading = false,
  height = 195,
  ariaLabel,
}) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const hasData = items.some((it) => Number(it.value || 0) > 0);
  const maxVal = Math.max(1, ...items.map((it) => Number(it.value || 0)));

  const tableFallback = (
    <table>
      <caption>{title || ariaLabel || 'Bar chart data'}</caption>
      <thead><tr><th>Category</th><th>Value</th></tr></thead>
      <tbody>
        {items.map((it) => <tr key={it.label}><td>{it.label}</td><td>{it.value ?? 0}</td></tr>)}
      </tbody>
    </table>
  );

  return (
    <ChartShell title={title} summary={summary} action={action} loading={loading} height={height} empty={!hasData} tableFallback={tableFallback}>
      {horizontal ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
          {items.map((it, idx) => {
            const pct = Math.round((Number(it.value || 0) / maxVal) * 100);
            const color = it.color || CHART_PALETTE[idx % CHART_PALETTE.length];
            return (
              <div key={it.label} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <Text ellipsis style={{ maxWidth: '72%' }}>{it.label}</Text>
                  <Text strong>{it.value ?? 0}</Text>
                </div>
                <div style={{ height: 8, borderRadius: 99, background: 'rgba(0,0,0,0.06)', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: 99 }} />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <svg viewBox={`0 0 480 ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label={ariaLabel || title || 'Bar chart'}>
            {items.map((it, idx) => {
              const slotW = 440 / Math.max(items.length, 1);
              const barW = Math.min(42, slotW * 0.62);
              const x = 24 + idx * slotW + (slotW - barW) / 2;
              const barH = (Number(it.value || 0) / maxVal) * (height - 44);
              const y = height - 24 - barH;
              const color = it.color || CHART_PALETTE[idx % CHART_PALETTE.length];
              return (
                <g
                  key={it.label}
                  tabIndex={0}
                  onMouseEnter={() => setHoverIdx(idx)}
                  onMouseLeave={() => setHoverIdx(null)}
                  onFocus={() => setHoverIdx(idx)}
                  onBlur={() => setHoverIdx(null)}
                >
                  <rect x={x} y={y} width={barW} height={Math.max(2, barH)} rx="4" fill={color} opacity={hoverIdx === idx ? 1 : 0.88} />
                  <text x={x + barW / 2} y={y - 4} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--neu-heading)">
                    {it.value ?? 0}
                  </text>
                  <text x={x + barW / 2} y={height - 6} textAnchor="middle" fontSize="10" fill="var(--neu-muted)">
                    {String(it.label).slice(0, 12)}
                  </text>
                </g>
              );
            })}
          </svg>
        </>
      )}
    </ChartShell>
  );
}

/**
 * Responsive SVG DonutChart with center total, legend, and accessible table fallback.
 */
export function DonutChart({
  title,
  summary,
  action,
  segments = [],
  centerLabel = 'Total',
  loading = false,
  height = 195,
  ariaLabel,
}) {
  const total = segments.reduce((acc, s) => acc + Number(s.value || 0), 0);
  const size = 148;
  const strokeW = 18;
  const r = (size - strokeW) / 2;
  const c = 2 * Math.PI * r;
  const arcs = segments.reduce((acc, s, idx) => {
    const val = Number(s.value || 0);
    const prevSum = acc.length > 0 ? acc[acc.length - 1].endSum : 0;
    const endSum = prevSum + val;
    if (val > 0 && total > 0) {
      acc.push({
        label: s.label,
        dash: (val / total) * c,
        offset: -(prevSum / total) * c,
        color: s.color || CHART_PALETTE[idx % CHART_PALETTE.length],
        endSum,
      });
    } else if (acc.length > 0) {
      acc[acc.length - 1].endSum = endSum;
    }
    return acc;
  }, []);

  const tableFallback = (
    <table>
      <caption>{title || ariaLabel || 'Donut chart data'}</caption>
      <thead><tr><th>Status</th><th>Count</th></tr></thead>
      <tbody>
        {segments.map((s) => <tr key={s.label}><td>{s.label}</td><td>{s.value ?? 0}</td></tr>)}
      </tbody>
    </table>
  );

  return (
    <ChartShell title={title} summary={summary} action={action} loading={loading} height={height} empty={total === 0} tableFallback={tableFallback}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-around', flexWrap: 'wrap', gap: 14, minHeight: height - 10 }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel || title || 'Donut chart'}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(0,0,0,0.06)" strokeWidth={strokeW} />
          {arcs.map((arc) => (
            <circle
              key={arc.label}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={arc.color}
              strokeWidth={strokeW}
              strokeDasharray={`${arc.dash} ${c - arc.dash}`}
              strokeDashoffset={arc.offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          ))}
          <text x="50%" y="46%" textAnchor="middle" fontSize="18" fontWeight="700" fill="var(--neu-heading)">{total}</text>
          <text x="50%" y="61%" textAnchor="middle" fontSize="10.5" fill="var(--neu-muted)">{centerLabel}</text>
        </svg>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 130 }}>
          {segments.map((s, idx) => (
            <div key={s.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, fontSize: 12.5 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--neu-text)' }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: s.color || CHART_PALETTE[idx % CHART_PALETTE.length] }} />
                {s.label}
              </span>
              <Text strong>{s.value ?? 0}</Text>
            </div>
          ))}
        </div>
      </div>
    </ChartShell>
  );
}
