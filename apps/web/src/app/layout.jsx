import React, { Suspense } from 'react';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import { App as AntdApp, ConfigProvider } from 'antd';
import { AuthProvider } from '../context/AuthContext';
import { StatusProvider } from '../context/StatusContext';
import NavProgress from '../components/NavProgress';
import BootLoader from '../components/BootLoader';
import GlobalErrorListeners from '../components/GlobalErrorListeners';
import NetworkStatusBar from '../components/NetworkStatusBar';
import NotificationBridge from '../components/NotificationBridge';
import './globals.css';

export const metadata = {
  title: 'AI Powered Social Hub | Multi-Tenant WhatsApp & Template Studio',
  description:
    'Multi-tenant SaaS for WhatsApp campaigns, dynamic fields, interactive template placement, and personalized PDF generation.',
};

export default function RootLayout({ children }) {
  const apiBase = String(process.env.NEXT_PUBLIC_API_BASE_URL || '').trim();
  const apiOrigin = /^https?:\/\//i.test(apiBase) ? apiBase.replace(/\/api\/v1\/?$/i, '').replace(/\/+$/, '') : null;

  return (
    <html lang="en">
      {apiOrigin && (
        <head>
          <link rel="preconnect" href={apiOrigin} crossOrigin="anonymous" />
          <link rel="dns-prefetch" href={apiOrigin} />
        </head>
      )}
      <body>
        <div id="sh-boot-loader" className="neu-loader-screen" aria-hidden="true">
          <div className="neu-loader-card">
            <div className="neu-simple-spinner" />
            <p className="neu-loader-label">Loading your workspace…</p>
          </div>
        </div>
        <BootLoader />
        <AntdRegistry>
          <ConfigProvider
            theme={{
              token: {
                colorPrimary: '#7B68EE',
                colorBgLayout: '#E8E8E8',
                colorBgContainer: '#E8E8E8',
                colorTextHeading: '#27272A',
                colorText: '#3F3F46',
                fontSize: 16,
                fontSizeLG: 18,
                fontSizeSM: 14,
                fontSizeHeading1: 34,
                fontSizeHeading2: 28,
                fontSizeHeading3: 22,
                fontSizeHeading4: 18,
                controlHeight: 42,
                controlHeightLG: 48,
                controlHeightSM: 34,
                borderRadius: 14,
                borderRadiusLG: 24,
              },
            }}
          >
            <AntdApp notification={{ top: 76, maxCount: 3 }}>
              <NotificationBridge />
              <GlobalErrorListeners />
              <AuthProvider>
                <StatusProvider>
                  <NetworkStatusBar />
                  <Suspense fallback={null}>
                    <NavProgress />
                  </Suspense>
                  {children}
                </StatusProvider>
              </AuthProvider>
            </AntdApp>
          </ConfigProvider>
        </AntdRegistry>
      </body>
    </html>
  );
}
