import React from 'react';
import { Result } from 'antd';
import { AppButton } from '../components/shared';

export default function NotFoundPage() {
  return (
    <div className="neu-shell" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="neu-card" style={{ maxWidth: 520, width: '100%', padding: 24, borderRadius: '1.5rem' }}>
        <Result
          status="404"
          title="We couldn't find that page."
          subTitle="The page you requested does not exist or may have been moved."
          extra={
            <AppButton type="primary" href="/dashboard">
              Go to Dashboard
            </AppButton>
          }
        />
      </div>
    </div>
  );
}
