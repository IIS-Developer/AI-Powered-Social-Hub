'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircleOutlined,
  LockOutlined,
  MailOutlined,
  SafetyCertificateOutlined,
  WhatsAppOutlined,
} from '@ant-design/icons';
import { Alert, Card, Radio, Space, Typography } from 'antd';
import { rulesFor } from '@social-hub/shared';
import { AppButton, AppForm, AppInput, StatusTag } from '../../components/shared';
import { apiRequest, clearTokens } from '../../services/apiClient';
import { resolveErrorInfo } from '../../lib/errorMessages';
import { useRetryAfterCountdown } from '../../hooks/useRetryAfterCountdown';
import LoadingScreen from '../../components/LoadingScreen';

const { Title, Text } = Typography;

const BLOCKED_STATE_INFO = {
  used: {
    code: 'LINK_USED',
    tag: 'Used',
    tone: 'neutral',
    message: 'This link has already been used to change the password.',
  },
  superseded: {
    code: 'LINK_SUPERSEDED',
    tag: 'Superseded',
    tone: 'warning',
    message: 'A newer reset link was sent. Please use the latest link.',
  },
  locked: {
    code: 'LINK_LOCKED',
    tag: 'Locked',
    tone: 'danger',
    message: 'Too many incorrect codes. This link is no longer valid. Request a new one.',
  },
  invalid: {
    code: 'LINK_INVALID',
    tag: 'Invalid',
    tone: 'danger',
    message: 'This link is not valid.',
  },
  inactive: {
    code: 'ACCOUNT_INACTIVE',
    tag: 'Inactive',
    tone: 'danger',
    message: 'This account is no longer active. Contact your workspace admin.',
  },
};

export default function ResetPasswordPage() {
  const router = useRouter();
  const [pwForm] = AppForm.useForm();
  const [otpForm] = AppForm.useForm();
  const [token, setToken] = useState('');
  const [shopSlug, setShopSlug] = useState('');
  const [phase, setPhase] = useState('checking'); // checking | blocked | ready | otp | success
  const [blockedState, setBlockedState] = useState('invalid');
  const [channels, setChannels] = useState({ whatsapp: false, email: false });
  const [selectedChannel, setSelectedChannel] = useState('whatsapp');
  const [pendingPasswords, setPendingPasswords] = useState(null);
  const [attemptsLeft, setAttemptsLeft] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const submitLockRef = useRef(false);
  const otpInputRef = useRef(null);
  const { isCoolingDown, cooldownLabel, triggerFromError, startCountdown } = useRetryAfterCountdown();

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let active = true;

    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    const extractedToken = String(hashParams.get('token') || params.get('token') || '').trim();
    const extractedShop = String(params.get('shop') || '').trim().toLowerCase();

    // Strip token from URL bar immediately so it never lingers in history/logs
    if (window.location.hash || params.has('token')) {
      const cleanParams = new URLSearchParams(window.location.search);
      cleanParams.delete('token');
      const qs = cleanParams.toString();
      const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
      window.history.replaceState(null, '', cleanUrl);
    }

    queueMicrotask(() => {
      if (!active) return;
      setToken(extractedToken);
      setShopSlug(extractedShop);
    });

    if (!extractedToken) {
      queueMicrotask(() => {
        if (!active) return;
        setBlockedState('invalid');
        setPhase('blocked');
      });
      return () => {
        active = false;
      };
    }

    apiRequest('/auth/reset-password/validate', {
      method: 'POST',
      body: { token: extractedToken },
    })
      .then((res) => {
        if (!active) return;
        const data = res?.data || {};
        const status = data.status || 'invalid';
        const avail = data.channels || { whatsapp: false, email: false };
        setChannels(avail);
        if (status !== 'valid') {
          setBlockedState(status);
          setPhase('blocked');
          return;
        }
        if (avail.whatsapp) setSelectedChannel('whatsapp');
        else if (avail.email) setSelectedChannel('email');
        setPhase('ready');
      })
      .catch(() => {
        if (!active) return;
        setBlockedState('invalid');
        setPhase('blocked');
      });

    return () => {
      active = false;
    };
  }, []);

  const loginHref = shopSlug ? `/shop/${shopSlug}` : '/login';
  const requestNewLinkHref = `${loginHref}?forgot=1`;

  const handleRequestOtp = async (channelToUse, passwords = pendingPasswords) => {
    if (submitLockRef.current || isCoolingDown) return;
    submitLockRef.current = true;
    setSendingOtp(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest('/auth/reset-password/request-otp', {
        method: 'POST',
        body: { token, channel: channelToUse },
      });
      const cd = Number(res?.data?.cooldownSeconds || 60);
      startCountdown(cd);
      setSelectedChannel(channelToUse);
      if (passwords) setPendingPasswords(passwords);
      setAttemptsLeft(null);
      setPhase('otp');
      setTimeout(() => otpInputRef.current?.focus?.(), 60);
    } catch (err) {
      triggerFromError(err);
      const code = err?.code;
      if (['LINK_USED', 'LINK_SUPERSEDED', 'LINK_LOCKED', 'LINK_INVALID', 'ACCOUNT_INACTIVE'].includes(code)) {
        const mapped =
          code === 'LINK_USED'
            ? 'used'
            : code === 'LINK_SUPERSEDED'
              ? 'superseded'
              : code === 'LINK_LOCKED'
                ? 'locked'
                : code === 'ACCOUNT_INACTIVE'
                  ? 'inactive'
                  : 'invalid';
        setBlockedState(mapped);
        setPendingPasswords(null);
        setPhase('blocked');
      } else {
        setErrorMsg(resolveErrorInfo(err).message);
      }
    } finally {
      submitLockRef.current = false;
      setSendingOtp(false);
    }
  };

  const handlePasswordStep = async (values) => {
    setErrorMsg(null);
    if (!channels.whatsapp && !channels.email) {
      setErrorMsg('No verification channel is available for this workspace. Contact your workspace admin.');
      return;
    }
    const passwords = {
      newPassword: values.newPassword,
      confirmPassword: values.confirmPassword,
    };
    setPendingPasswords(passwords);
    await handleRequestOtp(selectedChannel, passwords);
  };

  const handleConfirmOtp = async (values) => {
    if (submitLockRef.current || !pendingPasswords) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest('/auth/reset-password/confirm', {
        method: 'POST',
        body: {
          token,
          otp: String(values.otp || '').replace(/\D/g, '').slice(0, 6),
          newPassword: pendingPasswords.newPassword,
          confirmPassword: pendingPasswords.confirmPassword,
        },
      });
      const resolvedSlug = res?.data?.clientCode || shopSlug;
      if (resolvedSlug) setShopSlug(resolvedSlug);
      setPendingPasswords(null);
      clearTokens();
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem('sh_session_hint');
        } catch {
          // ignore storage error
        }
      }
      setPhase('success');
    } catch (err) {
      const code = err?.code;
      if (['LINK_USED', 'LINK_SUPERSEDED', 'LINK_LOCKED', 'LINK_INVALID', 'ACCOUNT_INACTIVE'].includes(code)) {
        const mapped =
          code === 'LINK_USED'
            ? 'used'
            : code === 'LINK_SUPERSEDED'
              ? 'superseded'
              : code === 'LINK_LOCKED'
                ? 'locked'
                : code === 'ACCOUNT_INACTIVE'
                  ? 'inactive'
                  : 'invalid';
        setBlockedState(mapped);
        setPendingPasswords(null);
        setPhase('blocked');
      } else if (code === 'OTP_INVALID') {
        const left = err?.details?.attemptsLeft;
        setAttemptsLeft(typeof left === 'number' ? left : null);
        setErrorMsg(
          typeof left === 'number'
            ? `Incorrect code. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`
            : resolveErrorInfo(err).message
        );
      } else {
        setErrorMsg(resolveErrorInfo(err).message);
      }
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  if (phase === 'checking') {
    return <LoadingScreen label="Checking reset link…" />;
  }

  const blocked = BLOCKED_STATE_INFO[blockedState] || BLOCKED_STATE_INFO.invalid;
  const bothUnavailable = !channels.whatsapp && !channels.email;

  return (
    <div className="neu-shell" style={{ minHeight: '100vh', padding: '28px 16px' }}>
      <div style={{ maxWidth: 480, margin: '36px auto' }}>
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
                One-time link with 6-digit verification code
              </Text>
            </div>
          </Space>

          {phase === 'blocked' && (
            <Space direction="vertical" size={14} style={{ width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <StatusTag tone={blocked.tone} label={blocked.tag} />
              </div>
              <Alert type="error" showIcon message={blocked.message} />
              <AppButton type="primary" block size="large" onClick={() => router.replace(requestNewLinkHref)}>
                Request a new link
              </AppButton>
            </Space>
          )}

          {phase === 'success' && (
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
          )}

          {phase === 'ready' && (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {!channels.whatsapp && channels.email && (
                <Alert
                  type="warning"
                  showIcon
                  message="WhatsApp is not connected for your workspace right now. Get the code by email instead."
                />
              )}
              {bothUnavailable && (
                <Alert
                  type="error"
                  showIcon
                  message="Neither WhatsApp nor Email verification is available right now. Please contact your workspace admin."
                />
              )}
              {errorMsg && (
                <div role="status" aria-live="polite">
                  <Alert type="error" showIcon message={errorMsg} />
                </div>
              )}

              <AppForm form={pwForm} layout="vertical" size="large" onFinish={handlePasswordStep}>
                <AppForm.Item
                  label="New Password"
                  name="newPassword"
                  rule="password"
                  required
                  requiredMessage="Please enter a new password"
                  extra="8–72 characters with at least one letter and one number."
                >
                  <AppInput.Password prefix={<LockOutlined />} placeholder="New password" autoComplete="new-password" />
                </AppForm.Item>

                <AppForm.Item
                  label="Confirm New Password"
                  name="confirmPassword"
                  dependencies={['newPassword']}
                  validateFirst
                  rules={[
                    ...rulesFor('shortText', { required: true, requiredMessage: 'Please confirm your new password' }),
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

                {!bothUnavailable && (
                  <div style={{ marginBottom: 16 }}>
                    <Text strong style={{ display: 'block', marginBottom: 8 }}>
                      Send 6-digit verification code via:
                    </Text>
                    <Radio.Group
                      value={selectedChannel}
                      onChange={(e) => setSelectedChannel(e.target.value)}
                      style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                    >
                      <Radio value="whatsapp" disabled={!channels.whatsapp}>
                        <Space size={6}>
                          <WhatsAppOutlined />
                          <span>WhatsApp</span>
                          {!channels.whatsapp && <StatusTag tone="warning" label="Offline" size="small" />}
                        </Space>
                      </Radio>
                      {channels.email && (
                        <Radio value="email">
                          <Space size={6}>
                            <MailOutlined />
                            <span>Email</span>
                          </Space>
                        </Radio>
                      )}
                    </Radio.Group>
                  </div>
                )}

                <AppButton
                  type="primary"
                  htmlType="submit"
                  loading={sendingOtp}
                  disabled={bothUnavailable || isCoolingDown}
                  block
                  size="large"
                >
                  {cooldownLabel || 'Send Verification Code'}
                </AppButton>
              </AppForm>
            </Space>
          )}

          {phase === 'otp' && (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Alert
                type="info"
                showIcon
                icon={<SafetyCertificateOutlined />}
                message={`Enter the 6-digit code sent via ${selectedChannel === 'email' ? 'Email' : 'WhatsApp'}`}
                description="The code is valid for 5 minutes."
              />

              {attemptsLeft !== null && (
                <div>
                  <StatusTag tone={attemptsLeft <= 2 ? 'danger' : 'warning'} label={`${attemptsLeft} attempts left`} />
                </div>
              )}

              {errorMsg && (
                <div role="status" aria-live="polite">
                  <Alert type="error" showIcon message={errorMsg} />
                </div>
              )}

              <AppForm form={otpForm} layout="vertical" size="large" onFinish={handleConfirmOtp}>
                <AppForm.Item
                  label="6-Digit Verification Code"
                  name="otp"
                  rule="shortText"
                  required
                  requiredMessage="Please enter the 6-digit verification code"
                >
                  <AppInput
                    ref={otpInputRef}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="123456"
                    onPaste={(e) => {
                      const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
                      if (pasted) {
                        e.preventDefault();
                        otpForm.setFieldValue('otp', pasted);
                      }
                    }}
                  />
                </AppForm.Item>

                <AppButton type="primary" htmlType="submit" loading={submitting} block size="large">
                  Verify &amp; Update Password
                </AppButton>
              </AppForm>

              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <AppButton
                  type="link"
                  disabled={isCoolingDown || sendingOtp}
                  onClick={() => handleRequestOtp(selectedChannel)}
                >
                  {cooldownLabel ? `Resend (${cooldownLabel})` : 'Resend code'}
                </AppButton>

                {selectedChannel === 'whatsapp' && channels.email && (
                  <AppButton
                    type="link"
                    disabled={isCoolingDown || sendingOtp}
                    onClick={() => handleRequestOtp('email')}
                  >
                    Use email instead
                  </AppButton>
                )}
                {selectedChannel === 'email' && channels.whatsapp && (
                  <AppButton
                    type="link"
                    disabled={isCoolingDown || sendingOtp}
                    onClick={() => handleRequestOtp('whatsapp')}
                  >
                    Use WhatsApp instead
                  </AppButton>
                )}
              </div>
            </Space>
          )}
        </Card>
      </div>
    </div>
  );
}
