'use client';

import React, { useState } from 'react';
import { ArrowLeftOutlined, LockOutlined, MailOutlined, WhatsAppOutlined } from '@ant-design/icons';
import { Alert, Card, Space, Typography } from 'antd';
import { AppButton, AppForm, AppInput, FormModal, PhoneNumberInput, validatePhoneValue } from './shared';
import { apiRequest } from '../services/apiClient';
import { useAuth } from '../context/AuthContext';
import { resolveErrorInfo } from '../lib/errorMessages';
import { useRetryAfterCountdown } from '../hooks/useRetryAfterCountdown';
import LoadingScreen from './LoadingScreen';

const { Title, Text } = Typography;

/**
 * Shared portal sign-in card used by /login (client workspace) and
 * /admin/login (super admin). Owns the auth-ready gate, form, error and
 * device-limit handling; the page supplies portal-specific copy and the
 * onLogin callback (which performs login() + redirect).
 */
export default function AuthLoginCard({
  icon,
  title,
  subtitle,
  emailName = 'email',
  passwordName = 'password',
  emailLabel = 'Email Address',
  emailRequiredMessage = 'Please enter your email address',
  emailPlaceholder = 'name@company.com',
  emailAutoComplete = 'off',
  passwordAutoComplete = 'current-password',
  submitLabel = 'Sign In',
  sideLink = null,
  backHref = '/',
  titleExtra = null,
  simplePassword = false,
  showForgotPassword = false,
  forgotClientCode = null,
  onLogin,
  children = null,
}) {
  const { authReady, loading, conflictWarning, clearConflictWarning } = useAuth();
  const [form] = AppForm.useForm();
  const [forgotForm] = AppForm.useForm();
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotSending, setForgotSending] = useState(false);
  const [forgotFeedback, setForgotFeedback] = useState(null);
  const [forgotError, setForgotError] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [errorCode, setErrorCode] = useState(null);
  const { isCoolingDown, cooldownLabel, triggerFromError } = useRetryAfterCountdown();

  const handleFinish = async (values, replaceOldest = false) => {
    setErrorMsg(null);
    setErrorCode(null);
    clearConflictWarning();
    try {
      await onLogin?.(values, replaceOldest);
    } catch (err) {
      triggerFromError(err);
      setErrorMsg(resolveErrorInfo(err).message);
      setErrorCode(err.code || null);
    }
  };

  const handleForgotSubmit = async (values) => {
    setForgotSending(true);
    setForgotError(null);
    setForgotFeedback(null);
    try {
      const res = await apiRequest('/auth/forgot-password', {
        method: 'POST',
        body: {
          email: values.email?.trim(),
          mobile: values.mobile,
          ...(forgotClientCode ? { clientCode: forgotClientCode } : {}),
        },
      });
      setForgotFeedback(
        res?.message ||
          'Please wait a few minutes. If this number is registered, a password reset link is being sent to your WhatsApp.'
      );
    } catch (err) {
      setForgotError(resolveErrorInfo(err).message);
    } finally {
      setForgotSending(false);
    }
  };

  if (!authReady) {
    return <LoadingScreen label="Verifying session…" />;
  }

  return (
    <div className="neu-shell" style={{ minHeight: '100vh', padding: '28px 16px' }}>
      <div style={{ maxWidth: 480, margin: '24px auto' }}>
        <div
          style={{
            marginBottom: 14,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            justifyContent: sideLink ? 'space-between' : 'flex-start',
            alignItems: 'center',
          }}
        >
          <AppButton icon={<ArrowLeftOutlined />} href={backHref}>
            Back to Landing Page
          </AppButton>
          {sideLink && (
            <AppButton type="link" href={sideLink.href}>
              {sideLink.label}
            </AppButton>
          )}
        </div>

        <Card className="neu-card neu-fade-up" variant="borderless">
          {children ?? (
          <>
          <Space align="center" size={14} style={{ marginBottom: 20 }}>
            <span className="chip" aria-hidden="true">
              {icon}
            </span>
            <div>
              <Space size={8} wrap>
                <Title level={3} style={{ margin: 0 }}>
                  {title}
                </Title>
                {titleExtra}
              </Space>
              <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)', display: 'block', marginTop: 2 }}>
                {subtitle}
              </Text>
            </div>
          </Space>

          {conflictWarning && (
            <Alert
              type="warning"
              showIcon
              message={conflictWarning}
              style={{ marginBottom: 16 }}
              closable
              onClose={clearConflictWarning}
            />
          )}

          {errorMsg && (
            <Alert
              type="error"
              showIcon
              message={errorMsg}
              style={{ marginBottom: 16 }}
              action={
                errorCode === 'DEVICE_LIMIT_EXCEEDED' ? (
                  <AppButton
                    size="small"
                    danger
                    loading={loading}
                    onClick={() => handleFinish(form.getFieldsValue(), true)}
                  >
                    End Oldest &amp; Sign In
                  </AppButton>
                ) : null
              }
            />
          )}

          <AppForm
            form={form}
            layout="vertical"
            size="large"
            validateTrigger={['onBlur', 'onSubmit']}
            onFinish={handleFinish}
            autoComplete="off"
          >
            <AppForm.Item
              label={emailLabel}
              name={emailName}
              validateFirst
              rules={[
                { required: true, whitespace: true, message: emailRequiredMessage },
                { type: 'email', message: 'Please enter a valid email address' },
              ]}
            >
              <AppInput
                id={emailName}
                name={emailName}
                prefix={<MailOutlined />}
                placeholder={emailPlaceholder}
                autoComplete={emailAutoComplete}
              />
            </AppForm.Item>

            <AppForm.Item
              label="Password"
              name={passwordName}
              validateFirst
              rules={
                simplePassword
                  ? [{ required: true, message: 'Please enter your password' }]
                  : [
                      { required: true, message: 'Please enter your password' },
                      { min: 6, message: 'Password must be at least 6 characters' },
                      {
                        validator: (_, value) =>
                          value && value.trim().length === 0
                            ? Promise.reject(new Error('Password cannot be blank spaces'))
                            : Promise.resolve(),
                      },
                    ]
              }
            >
              <AppInput.Password
                id={passwordName}
                name={passwordName}
                prefix={<LockOutlined />}
                placeholder="Enter password"
                autoComplete={passwordAutoComplete}
              />
            </AppForm.Item>

            <AppButton
              type="primary"
              htmlType="submit"
              loading={loading}
              disabled={isCoolingDown}
              block
              size="large"
              style={{ marginTop: 6 }}
            >
              {cooldownLabel || submitLabel}
            </AppButton>

            {showForgotPassword && (
              <div style={{ marginTop: 12, textAlign: 'center' }}>
                <AppButton
                  type="link"
                  onClick={() => {
                    setForgotFeedback(null);
                    setForgotError(null);
                    forgotForm.resetFields();
                    setForgotOpen(true);
                  }}
                >
                  Forgot password?
                </AppButton>
              </div>
            )}
          </AppForm>
          </>
          )}
        </Card>
      </div>

      {showForgotPassword && (
        <FormModal
          forceRender
          open={forgotOpen}
          title="Reset Password via WhatsApp"
          okText="Send Reset Link"
          confirmLoading={forgotSending}
          onCancel={() => {
            setForgotOpen(false);
            setForgotFeedback(null);
            setForgotError(null);
          }}
          onOk={() => {
            if (forgotFeedback) {
              setForgotOpen(false);
              return;
            }
            forgotForm.submit();
          }}
        >
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Text type="secondary" style={{ fontSize: 13.5 }}>
              Enter your registered email address and 10-digit WhatsApp mobile number. Both must match your account to receive a reset link in a new tab.
            </Text>

            {forgotFeedback && (
              <Alert
                type="info"
                showIcon
                icon={<WhatsAppOutlined />}
                message="Please wait a few minutes"
                description={forgotFeedback}
              />
            )}

            {forgotError && <Alert type="error" showIcon message={forgotError} />}

            {!forgotFeedback && (
              <AppForm form={forgotForm} layout="vertical" onFinish={handleForgotSubmit}>
                <AppForm.Item
                  label="Registered Email Address"
                  name="email"
                  validateFirst
                  rules={[
                    { required: true, whitespace: true, message: 'Please enter your email address' },
                    { type: 'email', message: 'Please enter a valid email address' },
                  ]}
                >
                  <AppInput prefix={<MailOutlined />} placeholder="name@company.com" autoComplete="email" />
                </AppForm.Item>
                <AppForm.Item
                  label="Registered WhatsApp Number"
                  name="mobile"
                  rules={[{ validator: (_, val) => validatePhoneValue(val, { required: true }) }]}
                >
                  <PhoneNumberInput placeholder="10-digit mobile number" />
                </AppForm.Item>
              </AppForm>
            )}
          </Space>
        </FormModal>
      )}
    </div>
  );
}
