/**
 * Single source of truth for JS-side design tokens (Ant Design ConfigProvider,
 * SVG charts, and shared components). Mirrors `:root` in `apps/web/src/app/globals.css`.
 */

export const NEU_TOKENS = {
  base: '#E8E8E8',
  surface: '#ECECEF',
  surfaceInset: '#E2E3E8',
  accent: '#7B68EE',
  accentEnd: '#9370DB',
  heading: '#27272A',
  text: '#4B4B55',
  muted: '#575762',
  light: '#FFFFFF',
  borderLight: 'rgba(255, 255, 255, 0.78)',
  success: '#15803D',
  warning: '#B45309',
  info: '#1D4ED8',
  danger: '#BE123C',
  pastels: {
    blue: '#C8E0F4',
    pink: '#F5E0E8',
    mint: '#D8F0E4',
    peach: '#FBE3D0',
    lavender: '#E4DEF8',
  },
  pastelText: {
    blue: '#1D4ED8',
    pink: '#BE185D',
    mint: '#047857',
    peach: '#C2410C',
    lavender: '#6D28D9',
  },
  radii: {
    sm: 12,
    md: 16,
    lg: 22,
    pill: 9999,
  },
  font: {
    xs: 12,
    sm: 13.5,
    base: 15,
    md: 16,
    lg: 20,
    xl: 24,
  },
  controlHeight: 42,
  controlHeightSm: 36,
};

export const CHART_SERIES_PALETTE = [
  NEU_TOKENS.accent,
  '#2563EB',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#06B6D4',
];
