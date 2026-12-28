'use client';

import React, { useState } from 'react';
import { BugOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, Card, Space, Typography } from 'antd';
import AppShell from '../../../../components/AppShell';
import { AppButton, PageHeader, SectionErrorBoundary } from '../../../../components/shared';
import { useAuth } from '../../../../context/AuthContext';
import { notifyApiError } from '../../../../lib/notify';
import { apiRequest } from '../../../../services/apiClient';

const { Text } = Typography;

function RenderCrashTrigger({ shouldCrash }) {
  if (shouldCrash) {
    throw new Error('Simulated React render error from Error Lab');
  }
  return <Text type="secondary">Section healthy. Click &ldquo;Throw Render Error&rdquo; to test SectionErrorBoundary.</Text>;
}

const SIM_TYPES = ['500', '503', '429', 'timeout', 'invalid-json', 'db-timeout', 'whatsapp-disconnect'];

export default function DevErrorLabPage() {
  const { user } = useAuth();
  const [crashSection, setCrashSection] = useState(false);
  const [busyType, setBusyType] = useState(null);

  const isAllowed = process.env.NODE_ENV !== 'production' && user?.role === 'super_admin';

  const runSimulation = async (type) => {
    setBusyType(type);
    try {
      await apiRequest(`/dev/simulate/${type}`, { auth: true, fresh: true });
    } catch (err) {
      notifyApiError(err);
    } finally {
      setBusyType(null);
    }
  };

  const triggerChunkError = () => {
    const err = new Error('Loading chunk 999 failed.');
    err.name = 'ChunkLoadError';
    Promise.reject(err);
  };

  const triggerUnhandledRejection = () => {
    Promise.reject(new Error('Simulated unhandled promise rejection from Error Lab'));
  };

  return (
    <AppShell>
      {!isAllowed ? (
        <Alert type="error" showIcon message="Not available" description="Error Lab is only available in non-production environments for Super Admin." />
      ) : (
        <Space direction="vertical" size={20} style={{ width: '100%' }}>
          <PageHeader
            icon={<BugOutlined />}
            title="Dev Error Lab"
            subtitle="Demonstrate client crash boundaries, chunk recovery, and simulated backend failures."
          />

          <Card className="neu-card" variant="borderless" title="Client Error Boundaries & Listeners">
            <Space direction="vertical" size={14} style={{ width: '100%' }}>
              <Space wrap>
                <AppButton danger icon={<BugOutlined />} onClick={() => setCrashSection(true)}>
                  Throw Render Error
                </AppButton>
                <AppButton icon={<ThunderboltOutlined />} onClick={triggerChunkError}>
                  Throw ChunkLoadError
                </AppButton>
                <AppButton icon={<ThunderboltOutlined />} onClick={triggerUnhandledRejection}>
                  Trigger Unhandled Rejection
                </AppButton>
              </Space>

              <SectionErrorBoundary
                title="Simulated Section"
                onRetry={() => setCrashSection(false)}
              >
                <RenderCrashTrigger shouldCrash={crashSection} />
              </SectionErrorBoundary>
            </Space>
          </Card>

          <Card className="neu-card" variant="borderless" title="Backend Error Simulator (/api/v1/dev/simulate/:type)">
            <Space wrap>
              {SIM_TYPES.map((type) => (
                <AppButton
                  key={type}
                  loading={busyType === type}
                  onClick={() => runSimulation(type)}
                >
                  Simulate {type}
                </AppButton>
              ))}
            </Space>
          </Card>
        </Space>
      )}
    </AppShell>
  );
}
