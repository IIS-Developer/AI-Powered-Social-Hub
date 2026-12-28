import React, { Suspense } from 'react';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import { AuthProvider } from '../context/AuthContext';
import { StatusProvider } from '../context/StatusContext';
import { ThemeDensityProvider } from '../context/ThemeDensityContext';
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
          <ThemeDensityProvider>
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
          </ThemeDensityProvider>
        </AntdRegistry>
      </body>
    </html>
  );
}
