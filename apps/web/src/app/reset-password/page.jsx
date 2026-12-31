'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircleOutlined, LockOutlined } from '@ant-design/icons';
import { Alert, Card, Space, Typography } from 'antd';
import { AppButton, AppForm, AppInput } from '../../components/shared';
import { apiRequest, clearTokens } from '../../services/apiClient';
import { resolveErrorInfo } from '../../lib/errorMessages';

const { Title, Text } = Typography;

export default function ResetPasswordPage() {
  const router = useRouter();
  const [form] = AppForm.useForm();
  const [token, setToken] = useState('');
  const [shopSlug, setShopSlug] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const t = String(params.get('token') || '').trim();
    const s = String(params.get('shop') || '').trim().toLowerCase();
    queueMicrotask(() => {
      if (!active) return;
      setToken(t);
      setShopSlug(s);
    });
    return () => {
      active = false;
    };
  }, []);

  const loginHref = shopSlug ? `/shop/${shopSlug}` : '/login';

  const handleFinish = async (values) => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: {
          token,
          newPassword: values.newPassword,
          confirmPassword: values.confirmPassword,
        },
      });
      const resolvedSlug = res?.data?.clientCode || shopSlug;
      if (resolvedSlug) setShopSlug(resolvedSlug);
      clearTokens();
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem('sh_session_hint');
        } catch {
          // ignore storage error
        }
      }
      setDone(true);
    } catch (err) {
      setErrorMsg(resolveErrorInfo(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="neu-shell" style={{ minHeight: '100vh', padding: '28px 16px' }}>
      <div style={{ maxWidth: 460, margin: '36px auto' }}>
        <Card className="neu-card neu-fade-up" variant="borderless">
          <Space align="center" size={14} style={{ marginBottom: 20 }}>
            <span className="chip" aria-hidden="true">
              <LockOutlined />
            </span>
            <div>
              <Title level={3} style={{ margin: 0 }}>
                Set New Password
              </Title>
              <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)', display: 'block', marginTop: 2 }}>
                Enter and confirm your new workspace password
              </Text>
            </div>
          </Space>

          {!token ? (
            <Alert
              type="error"
              showIcon
              message="Missing or invalid reset link"
              description="Please request a new password reset link from the login page."
              action={
                <AppButton size="small" type="primary" onClick={() => router.replace(loginHref)}>
                  Go to Login
                </AppButton>
              }
            />
          ) : done ? (
            <Space direction="vertical" size={14} style={{ width: '100%' }}>
              <Alert
                type="success"
                showIcon
                icon={<CheckCircleOutlined />}
                message="Password updated"
                description="All previous sessions have been signed out. You can now sign in with your new password."
              />
              <AppButton type="primary" block size="large" onClick={() => router.replace(loginHref)}>
                Continue to Sign In
              </AppButton>
            </Space>
          ) : (
            <>
              {errorMsg && <Alert type="error" showIcon message={errorMsg} style={{ marginBottom: 16 }} />}

              <AppForm form={form} layout="vertical" size="large" onFinish={handleFinish}>
                <AppForm.Item
                  label="New Password"
                  name="newPassword"
                  validateFirst
                  rules={[
                    { required: true, message: 'Please enter a new password' },
                    { min: 6, message: 'Password must be at least 6 characters' },
                  ]}
                >
                  <AppInput.Password prefix={<LockOutlined />} placeholder="New password" autoComplete="new-password" />
                </AppForm.Item>

                <AppForm.Item
                  label="Confirm New Password"
                  name="confirmPassword"
                  dependencies={['newPassword']}
                  validateFirst
                  rules={[
                    { required: true, message: 'Please confirm your new password' },
                    ({ getFieldValue }) => ({
                      validator(_, value) {
                        if (!value || getFieldValue('newPassword') === value) {
                          return Promise.resolve();
                        }
                        return Promise.reject(new Error('Passwords do not match'));
                      },
                    }),
                  ]}
                >
                  <AppInput.Password
                    prefix={<LockOutlined />}
                    placeholder="Confirm new password"
                    autoComplete="new-password"
                  />
                </AppForm.Item>

                <AppButton type="primary" htmlType="submit" loading={submitting} block size="large">
                  Update Password
                </AppButton>
              </AppForm>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
