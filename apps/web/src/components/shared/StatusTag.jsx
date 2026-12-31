'use client';

import React from 'react';
import {
  colorToTone,
  formatStatusLabel,
  getStatusTone,
  STATUS_TONES,
} from '../../lib/statusColors';

/**
 * Unified semantic status/category/role pill.
 *
 * Props:
 * - status / value: raw status or event string (mapped automatically via getStatusTone)
 * - tone: explicit semantic tone ('success' | 'info' | 'warning' | 'danger' | 'neutral' | 'accent')
 * - color: legacy AntD color alias (mapped via colorToTone)
 * - label: optional explicit display text (formatted with `formatter` unless already formatted)
 * - size: 'default' | 'small'
 * - dot: render a compact status indicator dot
 * - icon: optional leading icon
 * - formatter: custom label formatter (defaults to formatStatusLabel)
 */
const StatusTag = React.forwardRef(function StatusTag(
  {
    status,
    value,
    tone,
    color,
    label,
    size = 'default',
    dot = false,
    icon = null,
    formatter = formatStatusLabel,
    className = '',
    style,
    title,
    children,
    ...rest
  },
  ref
) {
  const rawInput = status !== undefined ? status : value;
  const resolvedTone =
    (tone && STATUS_TONES.includes(tone) ? tone : null) ||
    colorToTone(color) ||
    getStatusTone(rawInput ?? label);

  const rawText = label !== undefined && label !== null ? label : rawInput;
  const displayText =
    children !== undefined
      ? children
      : typeof formatter === 'function'
        ? formatter(rawText)
        : rawText ?? '—';

  const sizeClass = size === 'small' ? ' sh-status-tag--small' : '';
  const classes = `sh-status-tag sh-status-tag--${resolvedTone}${sizeClass}${className ? ` ${className}` : ''}`;
  const tooltipTitle = title ?? (typeof displayText === 'string' ? displayText : undefined);

  return (
    <span
      ref={ref}
      role={rest.role || 'status'}
      data-tone={resolvedTone}
      title={tooltipTitle}
      className={classes}
      style={style}
      {...rest}
    >
      {dot && <span className="sh-status-tag__dot" aria-hidden="true" />}
      {icon && (
        <span className="sh-status-tag__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="sh-status-tag__text">{displayText}</span>
    </span>
  );
});

export default React.memo(StatusTag);
