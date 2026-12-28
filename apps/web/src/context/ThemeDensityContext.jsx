'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { App as AntdApp, ConfigProvider } from 'antd';

const STORAGE_KEY = 'sh_ui_density';

const ThemeDensityContext = createContext({
  density: 'compact',
  setDensity: () => {},
  toggleDensity: () => {},
});

export function useThemeDensity() {
  return useContext(ThemeDensityContext);
}

export function ThemeDensityProvider({ children }) {
  const [density, setDensityState] = useState('compact');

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
    const val = next === 'comfortable' ? 'comfortable' : 'compact';
    setDensityState(val);
    try {
      window.localStorage.setItem(STORAGE_KEY, val);
    } catch {
      // ignore
    }
  };

  const toggleDensity = () => {
    setDensity(density === 'compact' ? 'comfortable' : 'compact');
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
        colorPrimary: '#7B68EE',
        colorBgLayout: '#E8E8E8',
        colorBgContainer: '#ECECEF',
        colorTextHeading: '#27272A',
        colorText: '#3F3F46',
        fontSize: 14,
        fontSizeLG: 16,
        fontSizeSM: 12.5,
        fontSizeHeading1: 26,
        fontSizeHeading2: 20,
        fontSizeHeading3: 16,
        fontSizeHeading4: 14.5,
        controlHeight: isCompact ? 32 : 38,
        controlHeightLG: isCompact ? 36 : 42,
        controlHeightSM: isCompact ? 26 : 30,
        borderRadius: 10,
        borderRadiusLG: 14,
        borderRadiusSM: 8,
        marginLG: isCompact ? 16 : 20,
        marginMD: isCompact ? 12 : 16,
        marginSM: isCompact ? 8 : 12,
        paddingLG: isCompact ? 16 : 20,
        paddingMD: isCompact ? 12 : 16,
        paddingSM: isCompact ? 8 : 12,
      },
      components: {
        Table: {
          cellPaddingBlock: isCompact ? 7 : 10,
          cellPaddingInline: isCompact ? 10 : 14,
          headerBg: '#E4E5E9',
          rowHoverBg: 'rgba(123, 104, 238, 0.04)',
          fontSize: 13.5,
        },
        Form: {
          itemMarginBottom: isCompact ? 12 : 16,
          verticalLabelPadding: '0 0 4px',
        },
        Card: {
          paddingLG: isCompact ? 14 : 18,
          headerHeight: isCompact ? 42 : 48,
        },
        Modal: {
          paddingContentHorizontalLG: 16,
          paddingMD: 16,
          boxShadow: 'none',
        },
        Drawer: {
          paddingLG: 16,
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
