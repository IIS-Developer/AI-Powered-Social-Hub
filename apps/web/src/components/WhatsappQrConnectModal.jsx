'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QrcodeOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Modal, Space, Typography } from 'antd';
import { apiRequest } from '../services/apiClient';
import { subscribeWhatsappQrStream } from '../lib/whatsappQrStream';
import { socketClient } from '../services/socketClient';
import { useAuth } from '../context/AuthContext';
import { resolveErrorInfo } from '../lib/errorMessages';

const { Text } = Typography;

export default function WhatsappQrConnectModal({
  open,
  accountId = null,
  accountLabel = 'WhatsApp Sender',
  onClose,
  onConnected,
}) {
  const { user } = useAuth();
  // Super Admin manages platform-owned connectors (client_id IS NULL);
  // tenant users stay scoped to their active workspace.
  const platformOpt = useMemo(
    () => (user?.role === 'super_admin' ? { clientId: false } : {}),
    [user?.role]
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [qrState, setQrState] = useState(null);
  const onConnectedRef = useRef(onConnected);
  const connectedHandledRef = useRef(false);

  useEffect(() => {
    onConnectedRef.current = onConnected;
  }, [onConnected]);

  const notifyConnectedOnce = useCallback((accId, phoneNumber) => {
    if (connectedHandledRef.current || !accId) return;
    connectedHandledRef.current = true;
    onConnectedRef.current?.(Number(accId), phoneNumber || null);
  }, []);

  const startQrConnect = useCallback(async () => {
    connectedHandledRef.current = false;
    setLoading(true);
    setErrorMsg(null);
    try {
      let resolvedId = accountId ? Number(accountId) : null;
      let pairing = {};

      if (resolvedId) {
        const res = await apiRequest(`/whatsapp/${resolvedId}/reconnect`, {
          method: 'POST',
          auth: true,
          ...platformOpt,
          body: { method: 'qr' },
        });
        pairing = res.data || {};
      } else {
        const res = await apiRequest('/whatsapp/connect', {
          method: 'POST',
          auth: true,
          ...platformOpt,
          body: {
            label: accountLabel || 'WhatsApp Sender',
            method: 'qr',
          },
        });
        const d = res.data || {};
        resolvedId = Number(d.account?.id || d.accountId || 0) || null;
        pairing = d.pairing || d;
      }

      if (pairing.status === 'connected' && resolvedId) {
        notifyConnectedOnce(resolvedId, pairing.phoneNumber || null);
        return;
      }
      setQrState({ ...pairing, accountId: resolvedId });
    } catch (err) {
      setErrorMsg(resolveErrorInfo(err).message);
    } finally {
      setLoading(false);
    }
  }, [accountId, accountLabel, notifyConnectedOnce, platformOpt]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      if (!open) {
        connectedHandledRef.current = false;
        setQrState(null);
        setErrorMsg(null);
        return;
      }
      startQrConnect();
    });
    return () => {
      active = false;
    };
  }, [open, startQrConnect]);

  useEffect(() => {
    if (
      !open ||
      !qrState?.accountId ||
      qrState.status === 'connected' ||
      qrState.status === 'disconnected' ||
      qrState.status === 'qr_expired'
    ) {
      return;
    }

    const unsub = socketClient.subscribe('whatsapp:status', (evt) => {
      if (Number(evt?.accountId) !== Number(qrState.accountId)) return;
      if (evt?.status === 'connected') {
        notifyConnectedOnce(Number(qrState.accountId), evt.phoneNumber || null);
      } else if (evt?.status === 'mismatch') {
        setErrorMsg(evt.error || 'The scanned phone number does not match this account.');
      }
    });

    const stopStream = subscribeWhatsappQrStream(qrState.accountId, {
      clientId: platformOpt.clientId,
      onUpdate: (d) => {
        if (d.status === 'connected') {
          notifyConnectedOnce(Number(qrState.accountId), d.phoneNumber || null);
          return;
        }
        setQrState((prev) => (prev ? { ...prev, ...d } : null));
      },
    });

    const timer = setInterval(async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const res = await apiRequest(`/whatsapp/${qrState.accountId}/qr`, { auth: true, ...platformOpt });
        const d = res.data || {};
        if (d.status === 'connected') {
          notifyConnectedOnce(Number(qrState.accountId), d.phoneNumber || null);
          return;
        }
        setQrState((prev) => (prev ? { ...prev, ...d } : null));
      } catch {
        // ignore transient poll error
      }
    }, 5000);

    return () => {
      stopStream();
      unsub();
      clearInterval(timer);
    };
  }, [open, qrState?.accountId, qrState?.status, notifyConnectedOnce, platformOpt]);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={[
        <Button key="refresh" icon={<ReloadOutlined />} onClick={startQrConnect} loading={loading}>
          Refresh QR
        </Button>,
        <Button key="close" onClick={onClose}>
          Close
        </Button>,
      ]}
      title={
        <Space>
          <QrcodeOutlined style={{ color: 'var(--neu-accent)' }} />
          <span>WhatsApp Not Connected — Scan QR to Login</span>
        </Space>
      }
    >
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Alert
          type="warning"
          showIcon
          message="WhatsApp is disconnected"
          description="Open WhatsApp on your phone → Linked Devices → Link a Device, and scan this QR code. Once linked, you can send PDFs immediately."
        />
        {errorMsg && <Alert type="error" showIcon message={errorMsg} />}

        <div
          style={{
            display: 'grid',
            placeItems: 'center',
            minHeight: 240,
            padding: 16,
            borderRadius: 16,
            background: 'var(--neu-surface)',
          }}
        >
          {loading ? (
            <Space direction="vertical" align="center" size={12}>
              <div className="neu-simple-spinner" aria-hidden="true" />
              <Text type="secondary">Generating WhatsApp QR code...</Text>
            </Space>
          ) : qrState?.status === 'qr_expired' ? (
            <Space direction="vertical" align="center" size={10}>
              <Text type="secondary">QR code expired. Click Refresh QR to generate a new one.</Text>
              <Button icon={<ReloadOutlined />} onClick={startQrConnect} loading={loading}>
                Refresh QR
              </Button>
            </Space>
          ) : qrState?.qrDataUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrState.qrDataUrl}
                alt="WhatsApp Login QR Code"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                style={{ width: 220, height: 220, borderRadius: 10, background: '#fff', padding: 8 }}
              />
            </>
          ) : (
            <Text type="secondary">
              {qrState?.lastError || 'Waiting for QR code from WhatsApp...'}
            </Text>
          )}
        </div>
      </Space>
    </Modal>
  );
}
