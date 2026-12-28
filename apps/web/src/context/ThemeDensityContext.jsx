'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { App as AntdApp, ConfigProvider } from 'antd';
import { NEU_TOKENS } from '../lib/themeTokens';

const STORAGE_KEY = 'sh_ui_density_v2';

const ThemeDensityContext = createContext({
  density: 'comfortable',
  setDensity: () => {},
  toggleDensity: () => {},
});

export function useThemeDensity() {
  return useContext(ThemeDensityContext);
}

export function ThemeDensityProvider({ children }) {
  const [density, setDensityState] = useState('comfortable');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'comfortable' || saved === 'compact') {
        queueMicrotask(() => setDensityState(saved));
      }
    } catch {
      // ignore storage error
    }
  }, []);

  const setDensity = (next) => {
    const val = next === 'compact' ? 'compact' : 'comfortable';
    setDensityState(val);
    try {
      window.localStorage.setItem(STORAGE_KEY, val);
    } catch {
      // ignore
    }
  };

  const toggleDensity = () => {
    setDensity(density === 'comfortable' ? 'compact' : 'comfortable');
  };

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.density = density;
    }
  }, [density]);

  const isCompact = density === 'compact';

  const theme = useMemo(
    () => ({
      token: {
        colorPrimary: NEU_TOKENS.accent,
        colorBgLayout: NEU_TOKENS.base,
        colorBgContainer: NEU_TOKENS.surface,
        colorBgElevated: NEU_TOKENS.surface,
        colorTextHeading: NEU_TOKENS.heading,
        colorText: NEU_TOKENS.text,
        colorTextSecondary: NEU_TOKENS.muted,
        colorSuccess: NEU_TOKENS.success,
        colorWarning: NEU_TOKENS.warning,
        colorInfo: NEU_TOKENS.info,
        colorError: NEU_TOKENS.danger,
        fontSize: isCompact ? 14 : NEU_TOKENS.font.base,
        fontSizeLG: NEU_TOKENS.font.md,
        fontSizeSM: NEU_TOKENS.font.sm,
        fontSizeHeading1: NEU_TOKENS.font.xl,
        fontSizeHeading2: NEU_TOKENS.font.lg,
        fontSizeHeading3: NEU_TOKENS.font.md,
        fontSizeHeading4: NEU_TOKENS.font.base,
        controlHeight: isCompact ? 36 : NEU_TOKENS.controlHeight,
        controlHeightLG: isCompact ? 40 : 46,
        controlHeightSM: isCompact ? 30 : NEU_TOKENS.controlHeightSm,
        borderRadius: NEU_TOKENS.radii.sm,
        borderRadiusLG: NEU_TOKENS.radii.md,
        borderRadiusSM: 10,
        marginLG: isCompact ? 16 : 20,
        marginMD: isCompact ? 12 : 16,
        marginSM: isCompact ? 8 : 12,
        paddingLG: isCompact ? 16 : 20,
        paddingMD: isCompact ? 12 : 16,
        paddingSM: isCompact ? 8 : 12,
      },
      components: {
        Table: {
          cellPaddingBlock: isCompact ? 8 : 11,
          cellPaddingInline: isCompact ? 10 : 14,
          headerBg: '#F8F8FA',
          rowHoverBg: 'rgba(123, 104, 238, 0.05)',
          fontSize: isCompact ? 13.5 : 14,
        },
        Form: {
          itemMarginBottom: isCompact ? 14 : 18,
          verticalLabelPadding: '0 0 6px',
        },
        Card: {
          paddingLG: isCompact ? 16 : 22,
          headerHeight: isCompact ? 46 : 52,
        },
        Modal: {
          paddingContentHorizontalLG: 20,
          paddingMD: 18,
        },
        Drawer: {
          paddingLG: 20,
        },
        Tabs: {
          horizontalMargin: isCompact ? '0 0 12px 0' : '0 0 16px 0',
        },
      },
    }),
    [isCompact],
  );

  const ctxValue = useMemo(
    () => ({ density, setDensity, toggleDensity }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [density],
  );

  return (
    <ThemeDensityContext.Provider value={ctxValue}>
      <ConfigProvider theme={theme} componentSize={isCompact ? 'middle' : 'large'}>
        <AntdApp notification={{ top: 64, maxCount: 3 }}>
          {children}
        </AntdApp>
      </ConfigProvider>
    </ThemeDensityContext.Provider>
  );
}
