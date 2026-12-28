'use client';

import React, { useEffect, useMemo } from 'react';
import { Result } from 'antd';
import { AppButton } from '../components/shared';
import { clearGetCache, reportClientError } from '../services/apiClient';

function makeLocalRefId() {
  return Math.random().toString(36).slice(2, 10);
}

export default function PageError({ error, reset }) {
  const refId = useMemo(() => error?.digest || makeLocalRefId(), [error?.digest]);

  useEffect(() => {
    const safeMsg = String(error?.message || 'Page render error').slice(0, 500);
    console.error('[PageError]', { refId, name: error?.name || 'Error', message: safeMsg });
    reportClientError({
      name: error?.name || 'PageError',
      message: safeMsg,
      requestId: refId,
    });
  }, [error, refId]);

  return (
    <div className="neu-shell" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="neu-card" style={{ maxWidth: 520, width: '100%', padding: 24, borderRadius: '1.5rem' }}>
        <Result
          status="error"
          title="Something went wrong on this page."
          subTitle={`Ref: ${refId}`}
          extra={[
            <AppButton
              key="retry"
              type="primary"
              onClick={() => {
                clearGetCache();
                reset?.();
              }}
            >
              Try again
            </AppButton>,
            <AppButton key="home" href="/dashboard">
              Go to Dashboard
            </AppButton>,
          ]}
        />
      </div>
    </div>
  );
}
