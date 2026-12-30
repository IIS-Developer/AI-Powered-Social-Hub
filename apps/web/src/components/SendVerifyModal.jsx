'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LockOutlined, MailOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, Space, Typography } from 'antd';
import { AppButton, AppForm, AppInput, FormModal } from './shared';
import { apiRequest } from '../services/apiClient';
import { useRetryAfterCountdown } from '../hooks/useRetryAfterCountdown';

const { Text } = Typography;

export default function SendVerifyModal({
  open,
  userEmail = '',
  actionLabel = '',
  purpose,
  targetId = null,
  whatsappAccountId,
  targetScope = null,
  onSuccess,
  onCancel,
}) {
  const [form] = AppForm.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [wakingHint, setWakingHint] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const submitLockRef = useRef(false);
  const passwordRef = useRef(null);
  const { secondsLeft, isCoolingDown, cooldownLabel, triggerFromError } = useRetryAfterCountdown();

  useEffect(() => {
    let active = true;
    if (!open) {
      form.setFieldsValue({ send_verify_password: '' });
      submitLockRef.current = false;
      queueMicrotask(() => {
        if (!active) return;
        setErrorMsg('');
        setWakingHint(false);
        setTimedOut(false);
        setSubmitting(false);
      });
      return () => {
        active = false;
      };
    }

    form.setFieldsValue({
      send_verify_email: userEmail || '',
      send_verify_password: '',
    });
    queueMicrotask(() => {
      if (!active) return;
      setErrorMsg('');
      setWakingHint(false);
      setTimedOut(false);
    });

    const timer = setTimeout(() => {
      passwordRef.current?.focus?.();
    }, 60);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, userEmail, form]);

  const handleSubmit = async (values) => {
    if (submitLockRef.current || isCoolingDown) return;
    const email = String(values?.send_verify_email || '').trim();
    const password = String(values?.send_verify_password || '');
    if (!email || !password) return;

    submitLockRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    setWakingHint(false);
    setTimedOut(false);

    const wakeTimer = setTimeout(() => {
      setWakingHint(true);
    }, 4000);

    try {
      const res = await apiRequest('/auth/verify-send-credentials', {
        method: 'POST',
        auth: true,
        timeoutMs: 70_000,
        body: {
          email,
          password,
          whatsappAccountId: Number(whatsappAccountId),
          purpose,
          ...(targetId !== null && targetId !== undefined ? { targetId: Number(targetId) } : {}),
          ...(targetScope ? { targetScope: String(targetScope) } : {}),
        },
      });
      const token = res?.data?.verificationToken;
      if (!token) {
        setErrorMsg('Verification failed to return a token. Please try again.');
        return;
      }
      form.setFieldsValue({ send_verify_password: '' });
      onSuccess?.(token, res?.data?.expiresInSeconds || 120);
    } catch (err) {
      triggerFromError(err);
      if (err?.status === 429 || err?.code === 'TOO_MANY_ATTEMPTS') {
        setErrorMsg(
          err?.message || 'Too many failed verification attempts. Please wait before trying again.'
        );
      } else if (err?.code === 'INVALID_CREDENTIALS' || err?.status === 403) {
        setErrorMsg(err?.message || 'Invalid email or password.');
        form.setFieldsValue({ send_verify_password: '' });
        setTimeout(() => passwordRef.current?.focus?.(), 30);
      } else if (
        err?.code === 'TIMEOUT' ||
        err?.code === 'SERVER_WAKING' ||
        err?.status === 503 ||
        err?.status === 504
      ) {
        setTimedOut(true);
        setErrorMsg('The server took too long to respond. Please click Try again.');
      } else {
        setErrorMsg(err?.message || 'Unable to verify your credentials right now.');
      }
    } finally {
      clearTimeout(wakeTimer);
      setWakingHint(false);
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (submitting) return;
    form.setFieldsValue({ send_verify_password: '' });
    setErrorMsg('');
    setTimedOut(false);
    onCancel?.();
  };

  return (
    <FormModal
      open={open}
      onCancel={handleClose}
      footer={null}
      centered
      width={440}
      zIndex={1200}
      destroyOnHidden
      title={
        <Space size={8}>
          <SafetyCertificateOutlined style={{ color: '#6C5CE7' }} />
          <span>Confirm Your Identity Before Sending</span>
        </Space>
      }
    >
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        {actionLabel ? (
          <Alert
            type="info"
            showIcon
            message={actionLabel}
            description="Re-enter your account email and password to authorize this WhatsApp send."
          />
        ) : (
          <Text type="secondary">
            Re-enter your account email and password to authorize this WhatsApp send.
          </Text>
        )}

        <AppForm
          form={form}
          layout="vertical"
          onFinish={handleSubmit}
          autoComplete="off"
          requiredMark={false}
        >
          <AppForm.Item
            label="Account Email"
            name="send_verify_email"
            rules={[
              { required: true, message: 'Please enter your email address.' },
              { type: 'email', message: 'Please enter a valid email address.' },
            ]}
            style={{ marginBottom: 14 }}
          >
            <AppInput
              prefix={<MailOutlined style={{ color: '#64748B' }} />}
              placeholder="you@example.com"
              autoComplete="off"
              disabled={submitting || isCoolingDown}
            />
          </AppForm.Item>

          <AppForm.Item
            label="Password"
            name="send_verify_password"
            rules={[{ required: true, message: 'Please enter your password.' }]}
            style={{ marginBottom: 8 }}
          >
            <AppInput.Password
              ref={passwordRef}
              prefix={<LockOutlined style={{ color: '#64748B' }} />}
              placeholder="Enter your password"
              autoComplete="off"
              disabled={submitting || isCoolingDown}
              onPressEnter={() => form.submit()}
            />
          </AppForm.Item>

          <div
            aria-live="polite"
            style={{
              minHeight: 28,
              display: 'flex',
              alignItems: 'center',
              marginBottom: 8,
            }}
          >
            {errorMsg ? (
              <Text type="danger" style={{ fontSize: 13 }}>
                {errorMsg}
                {isCoolingDown && secondsLeft > 0 ? ` (${cooldownLabel})` : ''}
              </Text>
            ) : wakingHint ? (
              <Text type="secondary" style={{ fontSize: 12.5 }}>
                Waking the server, this can take up to a minute…
              </Text>
            ) : null}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <AppButton onClick={handleClose} disabled={submitting}>
              Cancel
            </AppButton>
            <AppButton
              type="primary"
              htmlType="submit"
              loading={submitting}
              disabled={isCoolingDown}
            >
              {isCoolingDown
                ? cooldownLabel
                : timedOut
                  ? 'Try again'
                  : 'Verify & Send'}
            </AppButton>
          </div>
        </AppForm>
      </Space>
    </FormModal>
  );
}
