'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  SafetyCertificateOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { Alert, Space, Typography } from 'antd';
import { AppButton, StatusTag } from '../../../components/shared';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest } from '../../../services/apiClient';
import { useRootPlatformUrl } from '../../../lib/domain';
import { resolveErrorInfo } from '../../../lib/errorMessages';
import { getDefaultLandingRoute } from '../../../lib/permissions';
import AuthLoginCard from '../../../components/AuthLoginCard';
import LoadingScreen from '../../../components/LoadingScreen';

const { Title, Text } = Typography;

export default function BrandedShopLoginPage() {
  const params = useParams();
  const router = useRouter();
  const slug = String(params?.slug || '').trim().toLowerCase();
  const { user, authReady, login } = useAuth();
  const [workspace, setWorkspace] = useState(null);
  const [wsLoading, setWsLoading] = useState(true);
  const [wsError, setWsError] = useState(null);
  const rootUrl = useRootPlatformUrl('/');
  const loginUrl = useRootPlatformUrl('/login');

  // If already logged into this exact shop, go straight to dashboard.
  // If logged into a different shop or Super Admin in another tab, do NOT
  // call logout() on mount—keep the other tab untouched until the user submits
  // the login form here.
  useEffect(() => {
    if (!authReady || !user) return;
    if (user.role !== 'super_admin' && user.clientCode === slug) {
      router.replace(getDefaultLandingRoute(user));
    }
  }, [authReady, user, router, slug]);

  useEffect(() => {
    if (!slug) return;
    let active = true;
    queueMicrotask(() => {
      if (active) {
        setWsLoading(true);
        setWsError(null);
      }
    });
    apiRequest(`/public/workspace/${encodeURIComponent(slug)}`, { fresh: true })
      .then((res) => {
        if (active) setWorkspace(res.data || null);
      })
      .catch((err) => {
        if (active) setWsError(resolveErrorInfo(err).message);
      })
      .finally(() => {
        if (active) setWsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const handleLogin = async (values, replaceOldest = false) => {
    const loggedIn = await login({
      email: values.workspace_email?.trim(),
      password: values.workspace_password,
      clientCode: slug,
      replaceOldest,
      portal: 'client',
    });
    router.replace(getDefaultLandingRoute(loggedIn));
  };

  // Show spinner while session is restoring or workspace is loading.
  if (!authReady || wsLoading) {
    return <LoadingScreen label="Loading shop workspace…" />;
  }

  if (wsError || !workspace) {
    return (
      <AuthLoginCard backHref={rootUrl}>
        <Space direction="vertical" size={14} style={{ width: '100%', textAlign: 'center', padding: '16px 0' }}>
          <StopOutlined style={{ fontSize: 38, color: 'var(--neu-danger)' }} />
          <Title level={4} style={{ margin: 0 }}>Shop Not Found</Title>
          <Text type="secondary">
            {wsError || `We couldn't find a shop at "${slug}".`}
          </Text>
          <a href={loginUrl}>
            <AppButton type="primary">Go to Client Login</AppButton>
          </a>
        </Space>
      </AuthLoginCard>
    );
  }

  if (!workspace.isActive) {
    return (
      <AuthLoginCard backHref={rootUrl}>
        <Space direction="vertical" size={14} style={{ width: '100%', textAlign: 'center', padding: '16px 0' }}>
          <StopOutlined style={{ fontSize: 38, color: 'var(--neu-warning)' }} />
          <Title level={4} style={{ margin: 0 }}>{workspace.name}</Title>
          <Alert
            type="warning"
            showIcon
            message="This shop is currently suspended."
            description="Please contact your platform administrator to reactivate access."
          />
        </Space>
      </AuthLoginCard>
    );
  }

  return (
    <AuthLoginCard
      icon={<SafetyCertificateOutlined />}
      title={workspace.name}
      titleExtra={<StatusTag tone="accent" label={workspace.slug} />}
      subtitle="Sign in to your organization shop"
      emailName="workspace_email"
      passwordName="workspace_password"
      emailPlaceholder="name@company.com"
      emailAutoComplete="off"
      passwordAutoComplete="new-password"
      simplePassword
      showForgotPassword
      forgotClientCode={workspace.slug}
      submitLabel={`Sign In to ${workspace.name}`}
      backHref={rootUrl}
      onLogin={handleLogin}
    />
  );
}
