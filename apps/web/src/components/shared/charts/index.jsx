'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Skeleton, Typography } from 'antd';
import { CHART_SERIES_PALETTE, NEU_TOKENS } from '../../../lib/themeTokens';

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

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortDate(raw) {
  const str = String(raw || '');
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return str.slice(0, 10);
  const day = m[3];
  const monthIdx = Number(m[2]) - 1;
  return `${day} ${SHORT_MONTHS[monthIdx] || m[2]}`;
}

function getNiceIntegerTicks(maxRaw, tickCount = 4) {
  const rawMax = Math.max(1, Math.ceil(Number(maxRaw || 0)));
  const roughStep = rawMax / tickCount;
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  let niceStep = mag;
  if (norm > 5) niceStep = 10 * mag;
  else if (norm > 2) niceStep = 5 * mag;
  else if (norm > 1) niceStep = 2 * mag;
  niceStep = Math.max(1, Math.round(niceStep));
  const top = Math.ceil(rawMax / niceStep) * niceStep;
  const ticks = [];
  for (let v = 0; v <= top; v += niceStep) {
    ticks.push(v);
  }
  if (ticks[ticks.length - 1] < top) ticks.push(top);
  return { maxVal: top, ticks };
}

function useMeasuredWidth(defaultWidth = 480) {
  const ref = useRef(null);
  const [width, setWidth] = useState(defaultWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === 'undefined') return undefined;
    const measure = () => {
      const next = Math.floor(el.getBoundingClientRect().width);
      if (next > 80) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return [ref, width];
}

function ChartTooltip({ x, y, containerWidth, title, rows }) {
  const alignRight = x > containerWidth * 0.62;
  return (
    <div
      role="status"
      style={{
        position: 'absolute',
        top: Math.max(4, y),
        left: alignRight ? undefined : Math.max(8, x + 10),
        right: alignRight ? Math.max(8, containerWidth - x + 10) : undefined,
        pointerEvents: 'none',
        zIndex: 10,
        padding: '8px 12px',
        borderRadius: 'var(--neu-radius-sm)',
        background: 'var(--neu-surface)',
        color: 'var(--neu-heading)',
        border: 'var(--neu-border-light)',
        boxShadow: 'var(--neu-shadow-raised-sm)',
        minWidth: 130,
        maxWidth: 220,
      }}
    >
      {title && (
        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--neu-heading)', marginBottom: 4 }}>
          {title}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {rows.map((r) => (
          <div key={r.label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 12.5 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--neu-text)' }}>
              {r.color && <span style={{ width: 8, height: 8, borderRadius: '50%', background: r.color, flexShrink: 0 }} />}
              <span>{r.label}</span>
            </span>
            <strong style={{ color: 'var(--neu-heading)' }}>{r.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChartShell({ title, summary, action, loading, height = 248, empty, emptyText = 'No activity recorded in this period', children, tableFallback }) {
  return (
    <div
      className="neu-table-surface"
      style={{
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        minWidth: 0,
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'nowrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
        <div style={{ minWidth: 0, flex: '1 1 auto' }}>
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
        {action && <div style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>{action}</div>}
      </div>

      {loading ? (
        <div style={{ height, display: 'flex', alignItems: 'center' }}>
          <Skeleton active paragraph={{ rows: 4 }} title={false} style={{ width: '100%' }} />
        </div>
      ) : empty ? (
        <div
          className="neu-inset"
          style={{
            height,
            display: 'grid',
            placeItems: 'center',
            color: 'var(--neu-muted)',
            fontSize: 14,
            textAlign: 'center',
            padding: 16,
          }}
        >
          {emptyText}
        </div>
      ) : (
        <div style={{ width: '100%', minWidth: 0, minHeight: height, position: 'relative', flex: '1 1 auto' }}>{children}</div>
      )}

      {tableFallback && <div style={SR_ONLY_STYLE}>{tableFallback}</div>}
    </div>
  );
}

/**
 * Tiny inline trend sparkline SVG (zero dependencies).
 */
export function Sparkline({ data = [], color = NEU_TOKENS.accent, width = 68, height = 24, ariaLabel = 'Trend sparkline' }) {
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
export function ProgressRing({ percent = 0, size = 60, strokeWidth = 6, color = NEU_TOKENS.accent, label }) {
  const pct = Math.max(0, Math.min(100, Number(percent) || 0));
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;
  const stroke = pct >= 90 ? NEU_TOKENS.danger : pct >= 75 ? NEU_TOKENS.warning : color;

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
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
        <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fontSize={12.5} fontWeight={700} fill="var(--neu-heading)">
          {pct}%
        </text>
      </svg>
      {label && <Text style={{ fontSize: 12.5, color: 'var(--neu-muted)' }}>{label}</Text>}
    </div>
  );
}

/**
 * Multi-series 1:1 pixel-measured SVG area/line chart with non-zero dots and neumorphic hover tooltip.
 */
export function LineChart({
  title,
  summary,
  action,
  labels = [],
  series = [],
  loading = false,
  area = true,
  height = 248,
  emptyText,
  ariaLabel,
}) {
  const gradId = useId();
  const [hoverIdx, setHoverIdx] = useState(null);
  const [wrapRef, w] = useMeasuredWidth(520);

  const svgH = height - 30;
  const padL = 42;
  const padR = 14;
  const padT = 14;
  const padB = 28;
  const plotW = Math.max(120, w - padL - padR);
  const plotH = Math.max(80, svgH - padT - padB);

  const allVals = series.flatMap((s) => (s.data || []).map((v) => Number(v || 0)));
  const hasData = labels.length > 0 && allVals.some((v) => v > 0);
  const { maxVal, ticks } = getNiceIntegerTicks(Math.max(1, ...allVals), 4);

  const getX = (i) => (labels.length <= 1 ? padL + plotW / 2 : padL + (i / (labels.length - 1)) * plotW);
  const getY = (v) => padT + plotH - (Number(v || 0) / maxVal) * plotH;

  const maxTicksX = Math.max(3, Math.floor(plotW / 76));
  const stepX = Math.max(1, Math.ceil(labels.length / maxTicksX));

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

  const hoverDayTotal = hoverIdx !== null
    ? series.reduce((acc, s) => acc + Number(s.data?.[hoverIdx] ?? 0), 0)
    : 0;

  return (
    <ChartShell title={title} summary={summary} action={action} loading={loading} height={height} empty={!hasData} emptyText={emptyText} tableFallback={tableFallback}>
      <div ref={wrapRef} style={{ width: '100%', minWidth: 0, position: 'relative' }}>
        <svg width={w} height={svgH} viewBox={`0 0 ${w} ${svgH}`} style={{ display: 'block', overflow: 'visible' }} role="img" aria-label={ariaLabel || title || 'Line chart'}>
          {ticks.map((val) => {
            const y = getY(val);
            return (
              <g key={val}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(0,0,0,0.08)" strokeDasharray={val === 0 ? undefined : '3 3'} />
                <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="12" fill="var(--neu-muted)">{val}</text>
              </g>
            );
          })}

          {hoverIdx !== null && (
            <line
              x1={getX(hoverIdx)}
              y1={padT}
              x2={getX(hoverIdx)}
              y2={padT + plotH}
              stroke="rgba(123, 104, 238, 0.35)"
              strokeDasharray="3 3"
            />
          )}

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
                        <stop offset="100%" stopColor={color} stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <polygon points={areaPts} fill={`url(#${gradId}-${sIdx})`} />
                  </>
                )}
                <polyline fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" points={pts} />
                {labels.map((_, i) => {
                  const val = Number(s.data?.[i] ?? 0);
                  if (val <= 0 && hoverIdx !== i) return null;
                  const isHovered = hoverIdx === i;
                  return (
                    <circle
                      key={i}
                      cx={getX(i)}
                      cy={getY(val)}
                      r={isHovered ? 5 : 3.5}
                      fill={color}
                      stroke={NEU_TOKENS.light}
                      strokeWidth="1.5"
                    />
                  );
                })}
              </g>
            );
          })}

          {labels.map((lbl, i) => {
            const showLbl = i === 0 || i === labels.length - 1 || (i % stepX === 0 && labels.length - 1 - i >= Math.ceil(stepX / 2));
            const hitW = plotW / Math.max(labels.length, 1);
            return (
              <g key={lbl}>
                {showLbl && (
                  <text x={getX(i)} y={svgH - 6} textAnchor={i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'} fontSize="12" fill="var(--neu-muted)">
                    {formatShortDate(lbl)}
                  </text>
                )}
                <rect
                  x={Math.max(padL, getX(i) - hitW / 2)}
                  y={padT}
                  width={hitW}
                  height={plotH}
                  fill="transparent"
                  style={{ cursor: 'pointer', outline: 'none' }}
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

        {hoverIdx !== null && (
          <ChartTooltip
            x={getX(hoverIdx)}
            y={8}
            containerWidth={w}
            title={formatShortDate(labels[hoverIdx])}
            rows={series.map((s, idx) => {
              const v = Number(s.data?.[hoverIdx] ?? 0);
              const pct = hoverDayTotal > 0 ? ` (${Math.round((v / hoverDayTotal) * 100)}%)` : '';
              return {
                label: s.name,
                value: `${v.toLocaleString()}${series.length > 1 ? pct : ''}`,
                color: s.color || CHART_PALETTE[idx % CHART_PALETTE.length],
              };
            })}
          />
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'center', marginTop: 6, flexWrap: 'wrap', gap: 14 }}>
          {series.map((s, idx) => {
            const total = (s.data || []).reduce((acc, v) => acc + Number(v || 0), 0);
            return (
              <span key={s.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--neu-text)' }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: s.color || CHART_PALETTE[idx % CHART_PALETTE.length] }} />
                <span>{s.name}</span>
                <strong style={{ color: 'var(--neu-heading)' }}>{total.toLocaleString()}</strong>
              </span>
            );
          })}
        </div>
      </div>
    </ChartShell>
  );
}

/**
 * Responsive 1:1 pixel-measured SVG BarChart (vertical or horizontal) with neumorphic tooltip.
 */
export function BarChart({
  title,
  summary,
  action,
  items = [],
  horizontal = false,
  loading = false,
  height = 248,
  emptyText,
  ariaLabel,
}) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const [wrapRef, w] = useMeasuredWidth(440);
  const totalVal = items.reduce((acc, it) => acc + Number(it.value || 0), 0);
  const hasData = items.some((it) => Number(it.value || 0) > 0);
  const { maxVal, ticks } = getNiceIntegerTicks(Math.max(1, ...items.map((it) => Number(it.value || 0))), 4);

  const tableFallback = (
    <table>
      <caption>{title || ariaLabel || 'Bar chart data'}</caption>
      <thead><tr><th>Category</th><th>Value</th></tr></thead>
      <tbody>
        {items.map((it) => <tr key={it.label}><td>{it.label}</td><td>{it.value ?? 0}</td></tr>)}
      </tbody>
    </table>
  );

  const padL = 38;
  const padR = 12;
  const padT = 18;
  const plotW = Math.max(120, w - padL - padR);
  const slotW = plotW / Math.max(items.length, 1);
  const needsTilt = !horizontal && items.some((it) => String(it.label || '').length * 7.2 > slotW - 6);
  const padB = needsTilt ? 48 : 28;
  const plotH = Math.max(80, height - padT - padB);

  return (
    <ChartShell title={title} summary={summary} action={action} loading={loading} height={height} empty={!hasData} emptyText={emptyText} tableFallback={tableFallback}>
      {horizontal ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
          {items.map((it, idx) => {
            const val = Number(it.value || 0);
            const pct = Math.round((val / maxVal) * 100);
            const share = totalVal > 0 ? Math.round((val / totalVal) * 100) : 0;
            const color = it.color || CHART_PALETTE[idx % CHART_PALETTE.length];
            return (
              <div
                key={it.label}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13.5, gap: 10 }}>
                  <Text ellipsis style={{ maxWidth: '68%', color: 'var(--neu-heading)', fontWeight: 500 }}>{it.label}</Text>
                  <Text strong style={{ color: 'var(--neu-heading)', whiteSpace: 'nowrap' }}>
                    {val.toLocaleString()} <span style={{ color: 'var(--neu-muted)', fontWeight: 500 }}>({share}%)</span>
                  </Text>
                </div>
                <div style={{ height: 10, borderRadius: 99, background: 'rgba(0,0,0,0.06)', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${pct}%`,
                      height: '100%',
                      background: color,
                      borderRadius: 99,
                      opacity: hoverIdx === null || hoverIdx === idx ? 1 : 0.65,
                      transition: 'opacity 150ms ease',
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div ref={wrapRef} style={{ width: '100%', minWidth: 0, position: 'relative' }}>
          <svg width={w} height={height} viewBox={`0 0 ${w} ${height}`} style={{ display: 'block' }} role="img" aria-label={ariaLabel || title || 'Bar chart'}>
            {ticks.map((val) => {
              const y = padT + plotH - (val / maxVal) * plotH;
              return (
                <g key={val}>
                  <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(0,0,0,0.08)" strokeDasharray={val === 0 ? undefined : '3 3'} />
                  <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="12" fill="var(--neu-muted)">{val}</text>
                </g>
              );
            })}
            {items.map((it, idx) => {
              const barW = Math.min(46, Math.max(18, slotW * 0.56));
              const x = padL + idx * slotW + (slotW - barW) / 2;
              const cx = x + barW / 2;
              const val = Number(it.value || 0);
              const barH = (val / maxVal) * plotH;
              const y = padT + plotH - barH;
              const color = it.color || CHART_PALETTE[idx % CHART_PALETTE.length];
              const labelText = String(it.label).slice(0, 14);
              const labelY = needsTilt ? padT + plotH + 14 : height - 6;
              return (
                <g
                  key={it.label}
                  tabIndex={0}
                  style={{ cursor: 'pointer', outline: 'none' }}
                  onMouseEnter={() => setHoverIdx(idx)}
                  onMouseLeave={() => setHoverIdx(null)}
                  onFocus={() => setHoverIdx(idx)}
                  onBlur={() => setHoverIdx(null)}
                >
                  <rect x={x} y={y} width={barW} height={Math.max(2, barH)} rx="6" fill={color} opacity={hoverIdx === null || hoverIdx === idx ? 0.95 : 0.6} />
                  <text x={cx} y={Math.max(12, y - 5)} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--neu-heading)">
                    {val}
                  </text>
                  <text
                    x={cx}
                    y={labelY}
                    textAnchor={needsTilt ? 'end' : 'middle'}
                    transform={needsTilt ? `rotate(-28 ${cx} ${labelY})` : undefined}
                    fontSize={needsTilt ? '11.5' : '12'}
                    fill="var(--neu-muted)"
                  >
                    {labelText}
                  </text>
                </g>
              );
            })}
          </svg>
          {hoverIdx !== null && items[hoverIdx] && (
            <ChartTooltip
              x={padL + hoverIdx * (plotW / Math.max(items.length, 1)) + plotW / Math.max(items.length * 2, 2)}
              y={8}
              containerWidth={w}
              title={items[hoverIdx].label}
              rows={[
                {
                  label: 'Count',
                  value: `${Number(items[hoverIdx].value || 0).toLocaleString()} (${totalVal > 0 ? Math.round((Number(items[hoverIdx].value || 0) / totalVal) * 100) : 0}%)`,
                  color: items[hoverIdx].color || CHART_PALETTE[hoverIdx % CHART_PALETTE.length],
                },
              ]}
            />
          )}
        </div>
      )}
    </ChartShell>
  );
}

/**
 * Responsive SVG DonutChart with center total, readable legend, and neumorphic hover tooltip.
 */
export function DonutChart({
  title,
  summary,
  action,
  segments = [],
  centerLabel = 'Total',
  loading = false,
  height = 248,
  emptyText,
  ariaLabel,
}) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const total = segments.reduce((acc, s) => acc + Number(s.value || 0), 0);
  const size = 156;
  const strokeW = 20;
  const r = (size - strokeW) / 2;
  const c = 2 * Math.PI * r;
  const arcs = segments.reduce((acc, s, idx) => {
    const val = Number(s.value || 0);
    const prevSum = acc.length > 0 ? acc[acc.length - 1].endSum : 0;
    const endSum = prevSum + val;
    if (val > 0 && total > 0) {
      acc.push({
        idx,
        label: s.label,
        value: val,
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

  const hoveredArc = hoverIdx !== null ? arcs.find((a) => a.idx === hoverIdx) : null;

  return (
    <ChartShell title={title} summary={summary} action={action} loading={loading} height={height} empty={total === 0} emptyText={emptyText} tableFallback={tableFallback}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-around', flexWrap: 'wrap', gap: 16, minHeight: height - 10, position: 'relative' }}>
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
              strokeWidth={hoverIdx === arc.idx ? strokeW + 3 : strokeW}
              opacity={hoverIdx === null || hoverIdx === arc.idx ? 1 : 0.6}
              strokeDasharray={`${arc.dash} ${c - arc.dash}`}
              strokeDashoffset={arc.offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              style={{ cursor: 'pointer', transition: 'stroke-width 140ms ease, opacity 140ms ease' }}
              onMouseEnter={() => setHoverIdx(arc.idx)}
              onMouseLeave={() => setHoverIdx(null)}
            />
          ))}
          <text x="50%" y="46%" textAnchor="middle" fontSize="20" fontWeight="700" fill="var(--neu-heading)">{total.toLocaleString()}</text>
          <text x="50%" y="62%" textAnchor="middle" fontSize="12" fill="var(--neu-muted)">{centerLabel}</text>
        </svg>

        {hoveredArc && (
          <ChartTooltip
            x={size}
            y={6}
            containerWidth={340}
            title={hoveredArc.label}
            rows={[
              {
                label: 'Share',
                value: `${hoveredArc.value.toLocaleString()} (${Math.round((hoveredArc.value / total) * 100)}%)`,
                color: hoveredArc.color,
              },
            ]}
          />
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 150, flex: '1 1 150px', maxWidth: 240 }}>
          {segments.map((s, idx) => {
            const val = Number(s.value || 0);
            const pct = total > 0 ? Math.round((val / total) * 100) : 0;
            return (
              <div
                key={s.label}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  fontSize: 13.5,
                  cursor: 'pointer',
                  opacity: hoverIdx === null || hoverIdx === idx ? 1 : 0.65,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--neu-text)', minWidth: 0 }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: s.color || CHART_PALETTE[idx % CHART_PALETTE.length], flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
                </span>
                <Text strong style={{ color: 'var(--neu-heading)', whiteSpace: 'nowrap' }}>
                  {val.toLocaleString()} <span style={{ color: 'var(--neu-muted)', fontWeight: 500 }}>({pct}%)</span>
                </Text>
              </div>
            );
          })}
        </div>
      </div>
    </ChartShell>
  );
}
