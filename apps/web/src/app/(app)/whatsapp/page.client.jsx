'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  DisconnectOutlined,
  LinkOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Avatar,
  Col,
  Row,
  Space,
  Spin,
  Typography,
} from 'antd';
import AppShell from '../../../components/AppShell';
import ModuleDisabledState, { useIsModuleEnabled } from '../../../components/ModuleDisabledState';
import { useAuth } from '../../../context/AuthContext';
import { useSessionTab } from '../../../hooks/useSessionTab';
import { apiRequest, clearGetCache, getCachedResponse } from '../../../services/apiClient';
import { subscribeWhatsappQrStream } from '../../../lib/whatsappQrStream';
import { socketClient } from '../../../services/socketClient';
import { hasPermission } from '../../../lib/permissions';
import { formatDateTime, formatDisplayPhone, formatSenderNumberDisplay } from '../../../lib/format';
import { notifyApiError, notifyError, notifySuccess, notifyWarning } from '../../../lib/notify';
import { PERMISSIONS } from '@social-hub/shared';

import {
  ActionButton,
  AppButton,
  AppInput,
  AppSelect,
  AppTable,
  ConfirmDeleteButton,
  ExportDataButton,
  FilterBar,
  FormModal,
  IconActionButton,
  PageContainer,
  PageToolbar,
  SearchInput,
  SectionErrorBoundary,
  SettingsTabs,
  StatusDot,
} from '../../../components/shared';
const { Text, Paragraph } = Typography;


function formatMsgTime(v) {
  if (!v) return '';
  const d = new Date(v);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function getAccountStatusLabel(status, liveStatus) {
  const live = String(liveStatus || status || '').toLowerCase();
  const raw = String(status || '').toLowerCase();
  if (live === 'active' || raw === 'connected') return 'ACTIVE';
  if (live === 'qr_ready' || raw === 'qr_ready') return 'QR READY';
  if (live === 'qr_expired' || raw === 'qr_expired') return 'QR EXPIRED';
  if (live === 'needs_reconnect' || raw === 'needs_reconnect') return 'NEEDS RECONNECT';
  if (live === 'connecting' || raw === 'connecting') return 'CONNECTING';
  return 'OFFLINE';
}

const STATUS_TICK = {
  sent: { icon: '✓', color: '#8696A0' },
  delivered: { icon: '✓✓', color: '#53BDEB' },
  read: { icon: '✓✓', color: '#53BDEB' },
  failed: { icon: '⚠', color: '#EA0038' },
};

export default function WhatsAppPage() {
  const { modal } = AntdApp.useApp();
  const { user, activeClientId, authReady } = useAuth();
  const whatsappEnabled = useIsModuleEnabled('whatsapp');
  const isStaff = user?.role === 'client_staff';
  const canWaAdd = hasPermission(user, PERMISSIONS.WHATSAPP_ADD);
  const canWaEdit = hasPermission(user, PERMISSIONS.WHATSAPP_EDIT);
  const canAssignStaff = !isStaff && canWaEdit;
  const canWaView = hasPermission(user, PERMISSIONS.WHATSAPP_VIEW);

  const [accounts, setAccounts] = useState([]);
  const [accountSearch, setAccountSearch] = useState('');
  const [accountStatusFilter, setAccountStatusFilter] = useState('all');
  const [staffUsers, setStaffUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useSessionTab('whatsapp_tab', 'accounts', user?.id);

  const [connectingLoading, setConnectingLoading] = useState(false);
  const [qrInfo, setQrInfo] = useState(null);
  const [qrLabelDraft, setQrLabelDraft] = useState('');
  const [staffModalAccount, setStaffModalAccount] = useState(null);
  const [assignedUserIds, setAssignedUserIds] = useState([]);

  // Sent messages viewer state
  const [sentMessages, setSentMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [selectedContactKey, setSelectedContactKey] = useState(null);
  const [msgSearch, setMsgSearch] = useState('');
  const waLockRef = useRef(false);
  const connectedNoticeRef = useRef({ accountId: null, ts: 0 });

  const emitConnectedNotice = useCallback((accountId, displayLabel) => {
    const accId = Number(accountId);
    const now = new Date().getTime();
    const prev = connectedNoticeRef.current;
    if (prev.accountId === accId && now - prev.ts < 15_000) {
      return;
    }
    connectedNoticeRef.current = { accountId: accId, ts: now };
    notifySuccess('Connected', `WhatsApp connected (${displayLabel || 'Active'})!`, {
      key: `wa-connected-${accId}`,
    });
  }, []);

  const platformOpt = useMemo(
    () => (user?.role === 'super_admin' ? { clientId: false } : {}),
    [user?.role]
  );

  const loadData = useCallback(async () => {
    if (!user) return;
    const waClientOpt = user.role === 'super_admin' ? { clientId: false } : {};
    const cachedAcc = getCachedResponse('/whatsapp/accounts', { auth: true, allowStale: true, ...waClientOpt });
    const cachedMsg = canWaView
      ? getCachedResponse('/whatsapp/messages?limit=100', { auth: true, allowStale: true, ...waClientOpt })
      : null;
    if (cachedAcc) {
      setAccounts(cachedAcc.data?.data || []);
      setLoading(false);
    } else {
      setLoading(true);
    }
    if (canWaView) {
      if (cachedMsg) {
        const msgPayload = cachedMsg.data?.data;
        setSentMessages(Array.isArray(msgPayload) ? msgPayload : msgPayload?.items || []);
        setMessagesLoading(false);
      } else {
        setMessagesLoading(true);
      }
    }
    try {
      const [aRes, uRes, mRes] = await Promise.all([
        apiRequest('/whatsapp/accounts', { auth: true, fresh: true, ...waClientOpt }).catch(() => ({ data: [] })),
        user.role === 'client_admin' && canWaEdit
          ? apiRequest('/users', { auth: true }).catch(() => ({ data: [] }))
          : Promise.resolve({ data: [] }),
        canWaView
          ? apiRequest('/whatsapp/messages?limit=100', { auth: true, ...waClientOpt }).catch(() => ({ data: [] }))
          : Promise.resolve({ data: [] }),
      ]);
      setAccounts(aRes.data || []);
      setStaffUsers(uRes.data || []);
      const msgPayload = mRes.data;
      setSentMessages(Array.isArray(msgPayload) ? msgPayload : msgPayload?.items || []);
    } catch (err) {
      notifyApiError(err);
    } finally {
      setLoading(false);
      setMessagesLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [user, activeClientId, canWaView, canWaEdit]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  useEffect(() => {
    if (!user) return;
    const handleSpecialOutcome = (evt) => {
      if (!evt) return false;
      const tempId = Number(evt.relinkedFromTempId || evt.accountId);
      if (evt.relinked || evt.status === 'relinked') {
        const realId = Number(evt.relinkedToAccountId || evt.accountId);
        const now = Date.now();
        const prev = connectedNoticeRef.current;
        if (prev.accountId === realId && now - prev.ts < 15_000) return true;
        connectedNoticeRef.current = { accountId: realId, ts: now };
        setQrInfo(null);
        setAccounts((prevList) => prevList.filter((a) => Number(a.id) !== tempId));
        clearGetCache('/whatsapp/accounts');
        notifySuccess(
          'Re-linked',
          `Re-linked to your existing offline account (${evt.label || 'WhatsApp'} · ${evt.phoneNumber || ''}). No duplicate was created.`,
          { key: `wa-relinked-${realId}` }
        );
        loadData();
        return true;
      }
      if (evt.status === 'already_connected' || evt.code === 'PHONE_ALREADY_CONNECTED') {
        setQrInfo(null);
        setAccounts((prevList) => prevList.filter((a) => Number(a.id) !== tempId));
        clearGetCache('/whatsapp/accounts');
        notifyWarning('Already Connected', evt.error || `This number is already active on ${evt.label || 'another account'}.`);
        loadData();
        return true;
      }
      if (evt.status === 'not_assigned' || evt.code === 'WHATSAPP_NOT_ASSIGNED') {
        setQrInfo(null);
        setAccounts((prevList) => prevList.filter((a) => Number(a.id) !== tempId));
        clearGetCache('/whatsapp/accounts');
        notifyError('Not Assigned', evt.error || 'Ask your Client Admin for access to this offline WhatsApp account.');
        loadData();
        return true;
      }
      return false;
    };

    const unsubWa = socketClient.subscribe('whatsapp:status', (evt) => {
      if (evt?.status === 'mismatch') {
        if (qrInfo?.accountId && Number(evt.accountId) === Number(qrInfo.accountId)) {
          setQrInfo(null);
        }
        modal.error({
          title: 'Wrong WhatsApp Number',
          content: evt.error || 'The scanned phone number does not match this account.',
          okText: 'OK',
        });
        loadData();
        return;
      }
      if (handleSpecialOutcome(evt)) return;
      if (evt?.status === 'connected' && qrInfo?.accountId && Number(evt.accountId) === Number(qrInfo.accountId)) {
        const now = Date.now();
        const prev = connectedNoticeRef.current;
        if (prev.accountId === Number(evt.accountId) && now - prev.ts < 15_000) {
          return;
        }
        connectedNoticeRef.current = { accountId: Number(evt.accountId), ts: now };
        setQrInfo(null);
        clearGetCache('/whatsapp/accounts');
        notifySuccess('Connected', `WhatsApp connected (${evt.phoneNumber || 'Active'})!`, {
          key: `wa-connected-${evt.accountId}`,
        });
        loadData();
        return;
      }
      clearGetCache('/whatsapp/accounts');
      loadData();
    });
    return () => unsubWa();
  }, [user, qrInfo?.accountId, loadData, modal]);

  useEffect(() => {
    if (!user || !qrInfo?.accountId || qrInfo.status === 'connected' || qrInfo.status === 'disconnected' || qrInfo.status === 'qr_expired') return;

    const handleConnected = async (d) => {
      if (d?.relinked || d?.status === 'relinked') {
        const realId = Number(d.relinkedToAccountId || d.accountId);
        const tempId = Number(d.relinkedFromTempId || qrInfo.accountId);
        setQrInfo(null);
        setAccounts((prevList) => prevList.filter((a) => Number(a.id) !== tempId));
        clearGetCache('/whatsapp/accounts');
        notifySuccess(
          'Re-linked',
          `Re-linked to your existing offline account (${d.label || 'WhatsApp'} · ${d.phoneNumber || ''}). No duplicate was created.`,
          { key: `wa-relinked-${realId}` }
        );
        await loadData();
        return;
      }
      if (d?.status === 'already_connected' || d?.code === 'PHONE_ALREADY_CONNECTED') {
        setQrInfo(null);
        setAccounts((prevList) => prevList.filter((a) => Number(a.id) !== Number(qrInfo.accountId)));
        clearGetCache('/whatsapp/accounts');
        notifyWarning('Already Connected', d.error || `This number is already active on ${d.label || 'another account'}.`);
        await loadData();
        return;
      }
      if (d?.status === 'not_assigned' || d?.code === 'WHATSAPP_NOT_ASSIGNED') {
        setQrInfo(null);
        setAccounts((prevList) => prevList.filter((a) => Number(a.id) !== Number(qrInfo.accountId)));
        clearGetCache('/whatsapp/accounts');
        notifyError('Not Assigned', d.error || 'Ask your Client Admin for access to this offline WhatsApp account.');
        await loadData();
        return;
      }
      const accId = Number(qrInfo.accountId);
      setQrInfo(null);
      clearGetCache('/whatsapp/accounts');
      emitConnectedNotice(accId, d.phoneNumber || d.label || qrInfo.label || 'Active');
      await loadData();
    };

    const stopStream = subscribeWhatsappQrStream(qrInfo.accountId, {
      clientId: platformOpt.clientId,
      onUpdate: (d) => {
        if (
          d.status === 'connected' ||
          d.status === 'relinked' ||
          d.relinked ||
          d.status === 'already_connected' ||
          d.status === 'not_assigned'
        ) {
          void handleConnected(d);
          return;
        }
        setQrInfo((prev) => (prev ? { ...prev, ...d } : null));
      },
    });

    const timer = setInterval(async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const res = await apiRequest(`/whatsapp/${qrInfo.accountId}/qr`, { auth: true, ...platformOpt });
        const d = res.data || {};
        if (
          d.status === 'connected' ||
          d.status === 'relinked' ||
          d.relinked ||
          d.status === 'already_connected' ||
          d.status === 'not_assigned'
        ) {
          await handleConnected(d);
          return;
        }
        setQrInfo((prev) => (prev ? { ...prev, ...d } : null));
      } catch {
        // ignore transient poll failure while connecting
      }
    }, 5000);
    return () => {
      stopStream();
      clearInterval(timer);
    };
  }, [user, qrInfo?.accountId, qrInfo?.status, qrInfo?.label, loadData, platformOpt, emitConnectedNotice]);

  const handleQuickConnect = async (force = false) => {
    if (waLockRef.current) return;
    waLockRef.current = true;
    setConnectingLoading(true);
    const existingLabels = new Set(
      accounts.map((a) => String(a?.label || '').trim().toLowerCase()).filter(Boolean)
    );
    let slotNum = accounts.length + 1;
    while (existingLabels.has(`whatsapp account ${slotNum}`)) {
      slotNum += 1;
    }
    const autoLabel = `WhatsApp Account ${slotNum}`;
    try {
      const res = await apiRequest('/whatsapp/connect', {
        method: 'POST',
        auth: true,
        ...platformOpt,
        body: { label: autoLabel, method: 'qr', dailyCap: 250, ...(force ? { force: true } : {}) },
      });
      const pairing = res.data.pairing || {};
      const acc = res.data.account || {};
      if (pairing.status === 'connected') {
        setQrInfo(null);
        emitConnectedNotice(acc.id, pairing.phoneNumber || acc.label || 'Active');
      } else {
        setQrInfo({ accountId: acc.id, label: acc.label, ...pairing });
        setQrLabelDraft(acc.label);
      }
      await loadData();
    } catch (err) {
      if (err.code === 'ALREADY_CONNECTED') {
        const linkedAs = err.details?.[0]?.phoneNumber || err.details?.[0]?.label || 'an active line';
        modal.confirm({
          title: 'WhatsApp Already Connected',
          content: `This number is already connected as ${linkedAs}.`,
          okText: 'Connect anyway',
          cancelText: 'Cancel',
          onOk: () => handleQuickConnect(true),
        });
        return;
      }
      notifyApiError(err);
    } finally {
      waLockRef.current = false;
      setConnectingLoading(false);
    }
  };

  const handleOpenQrModal = async (rec) => {
    try {
      const res = await apiRequest(`/whatsapp/${rec.id}/qr`, { auth: true, ...platformOpt });
      const d = res.data || {};
      if (d.status === 'connected') {
        setQrInfo(null);
        emitConnectedNotice(rec.id, d.phoneNumber || rec.label || 'Active');
        await loadData();
        return;
      }
      setQrInfo({ accountId: rec.id, label: rec.label, ...d });
      setQrLabelDraft(rec.label);
    } catch (err) {
      notifyApiError(err);
      await loadData();
    }
  };

  const handleQrLabelBlur = async () => {
    const draft = String(qrLabelDraft || '').trim();
    if (!qrInfo?.accountId || draft.length < 2 || draft === qrInfo.label) return;
    try {
      await apiRequest(`/whatsapp/${qrInfo.accountId}`, {
        method: 'PATCH',
        auth: true,
        ...platformOpt,
        body: { label: draft },
      });
      setQrInfo((prev) => (prev ? { ...prev, label: draft } : prev));
      setAccounts((prev) => prev.map((a) => (Number(a.id) === Number(qrInfo.accountId) ? { ...a, label: draft } : a)));
      clearGetCache('/whatsapp');
      await loadData();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleDisconnect = async (accountId) => {
    try {
      const res = await apiRequest(`/whatsapp/${accountId}/disconnect`, { method: 'POST', auth: true, ...platformOpt });
      setQrInfo(null);
      notifyWarning('Disconnected', res?.message || `WhatsApp account "${accounts.find((a) => a.id === accountId)?.label || accountId}" logged out.`);
      await loadData();
    } catch (err) {
      notifyApiError(err);
      await loadData();
    }
  };

  const handleDeleteAccount = async (accountId) => {
    try {
      const res = await apiRequest(`/whatsapp/${accountId}`, { method: 'DELETE', auth: true, ...platformOpt });
      notifySuccess('Deleted', res?.message || 'WhatsApp account removed.');
      await loadData();
    } catch (err) {
      notifyApiError(err);
      await loadData();
    }
  };

  const handleReconnect = async (rec, force = false) => {
    try {
      const res = await apiRequest(`/whatsapp/${rec.id}/reconnect`, {
        method: 'POST',
        auth: true,
        ...platformOpt,
        ...(force ? { body: { force: true } } : {}),
      });
      const d = res.data || {};
      if (d.status === 'connected') {
        setQrInfo(null);
        emitConnectedNotice(rec.id, d.phoneNumber || rec.label || 'Active');
      } else {
        setQrInfo({ accountId: rec.id, label: rec.label, ...d });
        setQrLabelDraft(rec.label);
      }
      await loadData();
    } catch (err) {
      if (err.code === 'ALREADY_CONNECTED') {
        const linkedAs = err.details?.[0]?.phoneNumber || rec.phone_number || rec.label;
        modal.confirm({
          title: 'WhatsApp Already Connected',
          content: `This number is already connected as ${linkedAs}.`,
          okText: 'Reconnect anyway',
          cancelText: 'Cancel',
          onOk: () => handleReconnect(rec, true),
        });
        return;
      }
      notifyApiError(err);
    }
  };

  const openStaffAssignModal = async (rec) => {
    try {
      const res = await apiRequest(`/whatsapp/${rec.id}/users`, { auth: true });
      setAssignedUserIds((res.data || []).map((u) => Number(u.user_id)));
      setStaffModalAccount(rec);
    } catch (err) {
      notifyApiError(err);
      await loadData();
    }
  };

  const handleSaveStaffAssignment = async () => {
    if (!staffModalAccount) return;
    try {
      await apiRequest(`/whatsapp/${staffModalAccount.id}/users`, {
        method: 'PUT',
        auth: true,
        body: { userIds: assignedUserIds },
      });
      notifySuccess('Access updated', `Staff access updated for WhatsApp account "${staffModalAccount.label}".`);
      setStaffModalAccount(null);
    } catch (err) {
      notifyApiError(err);
      await loadData();
    }
  };

  // ---- Sent messages viewer ----
  const conversations = useMemo(() => {
    const map = new Map();
    const q = msgSearch.trim().toLowerCase();
    for (const m of sentMessages) {
      const fallbackKey = `system-${m.whatsapp_account_id || m.account_id || 'general'}`;
      const key = String(m.contact_id || m.contact_mobile || m.recipient_mobile || fallbackKey);
      const name = m.contact_name || m.contact_mobile || m.recipient_mobile || 'Document / System Delivery';
      const mobile = m.contact_mobile || m.recipient_mobile || '';
      if (q && !name.toLowerCase().includes(q) && !String(mobile).includes(q)) continue;
      if (!map.has(key)) {
        map.set(key, { key, contactId: m.contact_id, name, mobile, messages: [] });
      }
      map.get(key).messages.push(m);
    }
    // messages are DESC; reverse each thread to chronological for display
    for (const c of map.values()) c.messages.reverse();
    return Array.from(map.values()).sort((a, b) => {
      const at = new Date(a.messages[a.messages.length - 1]?.created_at || 0).getTime();
      const bt = new Date(b.messages[b.messages.length - 1]?.created_at || 0).getTime();
      return bt - at;
    });
  }, [sentMessages, msgSearch]);

  const activeConversation = conversations.find((c) => c.key === selectedContactKey) || conversations[0] || null;

  useEffect(() => {
    let active = true;
    if (conversations.length === 0) {
      if (selectedContactKey !== null) {
        queueMicrotask(() => {
          if (active) setSelectedContactKey(null);
        });
      }
      return () => {
        active = false;
      };
    }
    if (!conversations.some((c) => c.key === selectedContactKey)) {
      const firstKey = conversations[0].key;
      queueMicrotask(() => {
        if (active) setSelectedContactKey(firstKey);
      });
    }
    return () => {
      active = false;
    };
  }, [conversations, selectedContactKey]);

  const renderAccountsTable = () => {
    const accStatuses = Array.from(
      new Set(accounts.map((a) => getAccountStatusLabel(a.status, a.live_status)))
    );
    const filteredAccounts = accounts.filter((a) => {
      const statusLabel = getAccountStatusLabel(a.status, a.live_status);
      const q = accountSearch.trim().toLowerCase();
      if (q) {
        const hay = `${a.label || ''} ${a.phone_number || ''} ${a.status || ''} ${statusLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (accountStatusFilter !== 'all' && statusLabel !== accountStatusFilter) {
        return false;
      }
      return true;
    });
    return (
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <FilterBar>
          <SearchInput
            placeholder="Search sender name or number..."
            value={accountSearch}
            onChange={(e) => setAccountSearch(e.target.value)}
          />
          <AppSelect
            value={accountStatusFilter}
            onChange={setAccountStatusFilter}
            style={{ width: 160 }}
            options={[
              { label: 'All Statuses', value: 'all' },
              ...accStatuses.map((s) => ({ label: s, value: s })),
            ]}
          />
        </FilterBar>
          <AppTable
            tableId="whatsapp-accounts"
            size="small"
            rowKey="id"
            loading={loading}
            scroll={{ x: 'max-content' }}
            dataSource={filteredAccounts}
        columns={[
          { title: 'Sender Name', dataIndex: 'label', render: (v) => <Text strong>{v}</Text> },
          {
            title: 'Sender Number',
            dataIndex: 'phone_number',
            render: (_, rec) => {
              const info = formatSenderNumberDisplay(rec);
              return info.isLinked ? info.text : <Text type="secondary">{info.text}</Text>;
            },
          },
          {
            title: 'Status',
            dataIndex: 'status',
            render: (s, rec) => {
              const label = getAccountStatusLabel(s, rec.live_status);
              if (label === 'ACTIVE') return <StatusDot status="ACTIVE" color="green" />;
              if (label === 'QR READY') return <StatusDot status="QR READY" color="processing" />;
              if (label === 'CONNECTING') return <StatusDot status="CONNECTING" color="blue" />;
              return <StatusDot status="OFFLINE" color="default" />;
            },
          },
          { title: 'Sent Today', render: (_, rec) => `${rec.messages_sent_today} / ${rec.daily_cap}` },
          {
            title: 'Last Used',
            dataIndex: 'last_activity_at',
            render: (v) => formatDateTime(v),
          },
          {
            title: 'Action',
            render: (_, rec) => {
              if (!canWaEdit) return <Text type="secondary">View only</Text>;
              const live = rec.live_status || rec.status;
              const isOnlineOrPending =
                live === 'active' || rec.status === 'connected' || live === 'qr_ready' || live === 'connecting';
              return (
                <Space size={6}>
                  {live === 'qr_ready' && rec.status !== 'connected' && (
                    <IconActionButton
                      size="small"
                      icon={<QrcodeOutlined />}
                      title="Show QR / Code"
                      description="Open the QR code scanner to link this WhatsApp number."
                      onClick={() => handleOpenQrModal(rec)}
                    />
                  )}
                  {live !== 'active' && rec.status !== 'connected' && (
                    <IconActionButton
                      size="small"
                      variant={live === 'qr_ready' ? 'default' : 'primary'}
                      icon={<LinkOutlined />}
                      title="Reconnect"
                      description="Generate a fresh QR code to reconnect this WhatsApp account."
                      onClick={() => handleReconnect(rec)}
                    />
                  )}
                  {isOnlineOrPending && (
                    <ConfirmDeleteButton
                      size="small"
                      title="Log out & unlink this WhatsApp?"
                      description="This signs out the Linked Device session on WhatsApp and logs the event."
                      okText="Log Out"
                      icon={<DisconnectOutlined />}
                      tooltipTitle="Log Out"
                      tooltipDescription="Disconnect and unlink this WhatsApp device."
                      ariaLabel={`Log out ${rec.label}`}
                      onConfirm={() => handleDisconnect(rec.id)}
                    />
                  )}
                  {live !== 'active' && rec.status !== 'connected' && (
                    <ConfirmDeleteButton
                      size="small"
                      title="Remove this WhatsApp entry?"
                      description="Hides this offline/unlinked sender from your workspace."
                      okText="Remove"
                      tooltipTitle="Remove"
                      tooltipDescription="Remove this offline WhatsApp sender from your workspace."
                      ariaLabel={`Remove ${rec.label}`}
                      onConfirm={() => handleDeleteAccount(rec.id)}
                    />
                  )}
                </Space>
              );
            },
          },
        ]}
      />
      </Space>
    );
  };

  const renderMessagesViewer = () => (
    <Row gutter={[0, 0]} style={{ minHeight: 480 }}>
      {/* Left: conversation list */}
      <Col xs={24} md={8} lg={7} style={{ borderRight: '1px solid rgba(208,208,208,0.5)', minWidth: 0 }}>
        <div style={{ padding: '10px 12px' }}>
          <SearchInput
            size="small"
            placeholder="Search contacts..."
            value={msgSearch}
            onChange={(e) => setMsgSearch(e.target.value)}
            style={{ width: '100%' }}
          />
        </div>
        <div style={{ maxHeight: 560, overflowY: 'auto' }}>
          {conversations.length === 0 && !messagesLoading && (
            <Text type="secondary" style={{ display: 'block', padding: 16, fontSize: 13 }}>
              No sent messages yet. Campaigns and PDF deliveries will appear here.
            </Text>
          )}
          {conversations.map((c) => {
            const last = c.messages[c.messages.length - 1];
            const active = activeConversation?.key === c.key;
            return (
              <div
                key={c.key}
                onClick={() => setSelectedContactKey(c.key)}
                style={{
                  display: 'flex',
                  gap: 10,
                  padding: '10px 12px',
                  cursor: 'pointer',
                  background: active ? 'rgba(123,104,238,0.10)' : 'transparent',
                  borderBottom: '1px solid rgba(208,208,208,0.35)',
                }}
              >
                <Avatar style={{ background: 'linear-gradient(135deg, var(--neu-accent), var(--neu-accent-end))', flexShrink: 0 }}>
                  {String(c.name || '?').charAt(0).toUpperCase()}
                </Avatar>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <Text strong ellipsis style={{ fontSize: 13.5 }}>{c.name}</Text>
                    <Text type="secondary" style={{ fontSize: 11, flexShrink: 0 }}>{formatMsgTime(last?.created_at)}</Text>
                  </div>
                  <Text type="secondary" ellipsis style={{ fontSize: 12, display: 'block' }}>
                    {last?.account_label ? `${last.account_label}: ` : ''}
                    {String(last?.content || '').slice(0, 60)}
                  </Text>
                </div>
              </div>
            );
          })}
        </div>
      </Col>

      {/* Right: message bubbles */}
      <Col xs={24} md={16} lg={17} style={{ minWidth: 0 }}>
        {!activeConversation ? (
          <div style={{ display: 'grid', placeItems: 'center', height: 480, color: 'var(--neu-muted)' }}>
            <Text type="secondary">Select a conversation to view sent messages.</Text>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', height: 560 }}>
            <div
              style={{
                padding: '10px 16px',
                borderBottom: '1px solid rgba(208,208,208,0.5)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <Avatar style={{ background: 'linear-gradient(135deg, var(--neu-accent), var(--neu-accent-end))' }}>
                {String(activeConversation.name || '?').charAt(0).toUpperCase()}
              </Avatar>
              <div>
                <Text strong style={{ display: 'block', fontSize: 14 }}>{activeConversation.name}</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {activeConversation.mobile
                    ? `${formatDisplayPhone(activeConversation.mobile)} · `
                    : ''}
                  {activeConversation.messages.length} message{activeConversation.messages.length === 1 ? '' : 's'}
                </Text>
              </div>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px', background: '#EFEAE2' }}>
              {activeConversation.messages.map((m) => {
                const tick = STATUS_TICK[m.status] || STATUS_TICK.sent;
                return (
                  <div key={m.id} style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
                    <div
                      style={{
                        maxWidth: '75%',
                        background: '#D9FDD3',
                        color: '#111B21',
                        padding: '8px 12px 6px',
                        borderRadius: '12px 2px 12px 12px',
                        boxShadow: '0 1px 1px rgba(0,0,0,0.12)',
                        fontSize: 14,
                        lineHeight: 1.45,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                      }}
                    >
                      {m.content}
                      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 4, marginTop: 3, fontSize: 11, color: '#667781' }}>
                        {m.account_label && <span style={{ fontStyle: 'italic' }}>{m.account_label} · </span>}
                        <span>{formatMsgTime(m.sent_at || m.created_at)}</span>
                        <span
                          title={m.status === 'sent' ? 'Delivery not confirmed' : undefined}
                          style={{ color: tick.color, fontWeight: 700 }}
                        >
                          {tick.icon}
                        </span>
                        {m.status === 'failed' && m.error_message && (
                          <span title={m.error_message}> ({m.error_message.slice(0, 30)})</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Col>
    </Row>
  );

  return (
    <AppShell>
      {!whatsappEnabled ? (
        <ModuleDisabledState featureName="WhatsApp" />
      ) : (
        <PageContainer scrollMode="table">
          {authReady && !user && (
            <Alert
              type="info"
              showIcon
              message="Sign in to manage WhatsApp accounts"
              action={
                <Link href="/login">
                  <ActionButton size="small">Sign In</ActionButton>
                </Link>
              }
            />
          )}

            <SettingsTabs
              activeKey={activeTab}
              onChange={setActiveTab}
              tabBarExtraContent={{
                right: (
                  <Space size={8} align="center">
                    <ExportDataButton
                      iconOnly
                      tooltipTitle="Export WhatsApp Accounts"
                      tooltipDescription="Download sender accounts and daily message counts as Excel or PDF."
                      filename="whatsapp-accounts"
                      title="WhatsApp Accounts"
                      columns={[
                        { key: 'label', header: 'Sender Name' },
                        { key: 'phone_number', header: 'Sender Number' },
                        { key: 'status', header: 'Status' },
                        { key: 'messages_sent_today', header: 'Sent Today' },
                        { key: 'daily_cap', header: 'Daily Cap' },
                      ]}
                      rows={accounts.map((a) => ({
                        label: a.label,
                        phone_number: formatSenderNumberDisplay(a).text,
                        status: getAccountStatusLabel(a.status, a.live_status),
                        messages_sent_today: a.messages_sent_today ?? 0,
                        daily_cap: a.daily_cap ?? 0,
                      }))}
                    />
                    {user && canWaAdd && (
                      <IconActionButton
                        variant="primary"
                        icon={<QrcodeOutlined />}
                        title="Connect WhatsApp"
                        description="Link a new WhatsApp sender phone via QR code or pairing code."
                        loading={connectingLoading}
                        onClick={() => handleQuickConnect()}
                      />
                    )}
                  </Space>
                ),
              }}
              items={[
                {
                  key: 'accounts',
                  label: `WhatsApp Accounts (${accounts.length})`,
                  children: (
                    <SectionErrorBoundary title="WhatsApp Accounts" onRetry={loadData}>
                      {renderAccountsTable()}
                    </SectionErrorBoundary>
                  ),
                },
                ...(canWaView
                  ? [{
                      key: 'messages',
                      label: `Sent Messages (${conversations.length})`,
                      children: messagesLoading ? (
                        <div style={{ padding: 40, textAlign: 'center' }}><Spin /></div>
                      ) : (
                        <SectionErrorBoundary title="Sent Messages" onRetry={loadData}>
                          {renderMessagesViewer()}
                        </SectionErrorBoundary>
                      ),
                    }]
                  : []),
              ]}
            />
        </PageContainer>
      )}

      {/* QR / pairing modal */}
      <FormModal
        open={Boolean(qrInfo)}
        onCancel={() => setQrInfo(null)}
        footer={[
          <AppButton
            key="refresh"
            icon={<ReloadOutlined />}
            onClick={() => qrInfo && handleOpenQrModal({ id: qrInfo.accountId, label: qrInfo.label })}
          >
            Refresh QR / Status
          </AppButton>,
        ]}
        title={qrInfo ? `WhatsApp Link — ${qrInfo.label}` : 'WhatsApp Pairing'}
      >
        {qrInfo && (
          <Space direction="vertical" size={14} style={{ width: '100%', textAlign: 'center' }}>
            <Text type="secondary" style={{ fontSize: 12.5 }}>
              If this number was linked before and is currently offline, scanning it here will automatically re-link your existing account.
            </Text>
            {qrInfo.lastError && <Alert type="warning" showIcon message={qrInfo.lastError} />}
            <div style={{ textAlign: 'left' }}>
              <Text type="secondary" style={{ fontSize: 12.5, display: 'block', marginBottom: 4 }}>
                Account name (shown in your WhatsApp list — edit anytime)
              </Text>
              <AppInput
                value={qrLabelDraft}
                onChange={(e) => setQrLabelDraft(e.target.value)}
                onBlur={handleQrLabelBlur}
                onPressEnter={handleQrLabelBlur}
                maxLength={150}
                placeholder="e.g. Main WhatsApp Number"
              />
            </div>
            <div className="neu-well" style={{ textAlign: 'center' }}>
              {qrInfo.status === 'qr_expired' ? (
                <div style={{ padding: '20px 0', textAlign: 'center' }}>
                  <Paragraph style={{ marginBottom: 12 }}>QR expired.</Paragraph>
                  <ActionButton
                    onClick={() =>
                      handleReconnect({ id: qrInfo.accountId, label: qrInfo.label, phone_number: qrInfo.phoneNumber })
                    }
                  >
                    Get new QR
                  </ActionButton>
                </div>
              ) : qrInfo.qrDataUrl ? (
                <>
                  <div
                    style={{
                      display: 'inline-block',
                      padding: 12,
                      background: '#ffffff',
                      borderRadius: 16,
                      boxShadow: '0 6px 16px rgba(0,0,0,0.08)',
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrInfo.qrDataUrl}
                      alt="WhatsApp QR Code"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      style={{ width: 240, height: 240, display: 'block' }}
                    />
                  </div>
                  <Paragraph style={{ marginTop: 12, marginBottom: 4 }}>
                    Open <strong>WhatsApp → Linked Devices → Link a Device</strong> on your phone and scan this live WhatsApp QR code.
                  </Paragraph>
                </>
              ) : (
                <div style={{ padding: '20px 0', textAlign: 'center' }}>
                  <div className="neu-simple-spinner" aria-hidden="true" />
                  <Paragraph style={{ marginTop: 12, marginBottom: 0 }}>Connecting to WhatsApp...</Paragraph>
                </div>
              )}
            </div>
            <Space style={{ justifyContent: 'center' }}>
              <Spin size="small" />
              <Text type="secondary">
                Live status: <strong>{String(qrInfo.status || 'connecting').toUpperCase()}</strong> (auto-checks every 2.5s)
              </Text>
            </Space>
          </Space>
        )}
      </FormModal>

      {/* Staff assign modal */}
      <FormModal
        open={Boolean(staffModalAccount)}
        onCancel={() => setStaffModalAccount(null)}
        onOk={handleSaveStaffAssignment}
        title={staffModalAccount ? `Assign Staff — ${staffModalAccount.label}` : 'Assign Staff'}
        okText="Save Assignments"
      >
        <AppSelect
          mode="multiple"
          style={{ width: '100%' }}
          placeholder="Select staff members..."
          value={assignedUserIds}
          onChange={setAssignedUserIds}
          options={staffUsers
            .filter((u) => u.is_active && u.user_type === 'client_staff')
            .map((u) => ({ value: Number(u.id), label: `${u.full_name} (${u.email})` }))}
        />
      </FormModal>
    </AppShell>
  );
}