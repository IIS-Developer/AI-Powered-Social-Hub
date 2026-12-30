'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  ContactsOutlined,
  DeleteOutlined,
  EditOutlined,
  MessageOutlined,
  SendOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Descriptions,
  List,
  Space,
  Typography,
} from 'antd';
import AppShell from '../../../components/AppShell';
import { useAuth } from '../../../context/AuthContext';
import { useStatus } from '../../../context/StatusContext';
import { apiRequest, getAccessToken, getCachedResponse } from '../../../services/apiClient';
import { socketClient } from '../../../services/socketClient';
import { formatDateTime } from '../../../lib/format';
import { activeStatusColor } from '../../../lib/statusColors';
import { resolveErrorInfo } from '../../../lib/errorMessages';

import {
  ActionButton,
  AppButton,
  AppTable,
  CardSkeleton,
  IconActionButton,
  KpiStrip,
  PageContainer,
  PageToolbar,
  SectionErrorBoundary,
  SettingsSection,
  SettingsTabs,
  Sparkline,
  StatusDot,
  StatusTag,
} from '../../../components/shared';

const DashboardCharts = dynamic(() => import('../../../components/DashboardCharts'), {
  ssr: false,
  loading: () => <CardSkeleton rows={4} minHeight={240} />,
});
const { Text } = Typography;

function formatPdfOverlayStatus(rawStatus) {
  const status = String(rawStatus || '').trim();
  if (!status) return 'Ready';
  if (status === 'HTML_GENERATED_BROWSER_TIMEOUT_IN_SANDBOX') {
    return 'HTML Ready (headless render timed out in sandbox)';
  }
  return status.replace(/_/g, ' ');
}

export default function DashboardPage() {
  const { user, limits, authReady } = useAuth();
  const { dbStatus, health, refreshHealth } = useStatus();
  const [blueprint, setBlueprint] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [adminDashboard, setAdminDashboard] = useState(null);
  const [clientOverview, setClientOverview] = useState(null);
  const [chartsData, setChartsData] = useState(null);
  const [chartsLoading, setChartsLoading] = useState(false);
  const [chartDays, setChartDays] = useState(30);
  const [apiError, setApiError] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadFoundation = useCallback(async () => {
    const cachedBlueprint = getCachedResponse('/foundation/blueprint', { auth: false, allowStale: true });
    if (cachedBlueprint) {
      setBlueprint(cachedBlueprint.data?.data ?? null);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setApiError(null);
    try {
      const [bRes] = await Promise.all([
        apiRequest('/foundation/blueprint'),
        refreshHealth({ silent: true }),
      ]);
      setBlueprint(bRes.data);
    } catch (err) {
      if (!cachedBlueprint) {
        setApiError(resolveErrorInfo(err).message);
      }
    } finally {
      setLoading(false);
    }
  }, [refreshHealth]);

  const loadAuthenticatedPanels = useCallback(async () => {
    if (!authReady || !user || !getAccessToken()) {
      setSessions([]);
      setAdminDashboard(null);
      return;
    }

    if (user.role === 'super_admin') {
      const [sessOutcome, dashOutcome] = await Promise.allSettled([
        apiRequest('/auth/sessions', { auth: true }),
        apiRequest('/admin/dashboard', { auth: true }),
      ]);
      setSessions(sessOutcome.status === 'fulfilled' ? sessOutcome.value.data || [] : []);
      setAdminDashboard(dashOutcome.status === 'fulfilled' ? dashOutcome.value.data || null : null);
      setClientOverview(null);
    } else {
      setAdminDashboard(null);
      const canViewReports = Boolean(user?.permissions?.includes('*') || user?.permissions?.includes('reports:view'));
      const [sessOutcome, ovOutcome] = await Promise.allSettled([
        apiRequest('/auth/sessions', { auth: true }),
        canViewReports ? apiRequest('/reports/overview', { auth: true }) : Promise.resolve({ data: null }),
      ]);
      setSessions(sessOutcome.status === 'fulfilled' ? sessOutcome.value.data || [] : []);
      setClientOverview(ovOutcome.status === 'fulfilled' ? ovOutcome.value?.data || null : null);
    }
  }, [authReady, user]);

  const lastFocusRefreshRef = useRef(0);
  const socketRefreshTimerRef = useRef(null);

  const loadCharts = useCallback(
    async ({ background = false, fresh = false } = {}) => {
      if (!authReady || !user || !getAccessToken()) {
        setChartsData(null);
        return;
      }
      const endpoint = user.role === 'super_admin' ? `/admin/charts?days=${chartDays}` : `/reports/charts?days=${chartDays}`;
      if (!background) setChartsLoading(true);
      try {
        const res = await apiRequest(endpoint, { auth: true, fresh });
        setChartsData(res?.data || null);
      } catch {
        if (!background) setChartsData((prev) => prev ?? null);
      } finally {
        if (!background) setChartsLoading(false);
      }
    },
    [authReady, user, chartDays]
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadFoundation();
    });
    return () => {
      active = false;
    };
  }, [loadFoundation]);

  useEffect(() => {
    const onRecovered = () => {
      loadFoundation();
      loadAuthenticatedPanels();
      loadCharts({ background: true, fresh: true });
    };
    window.addEventListener('sh:network-recovered', onRecovered);
    return () => window.removeEventListener('sh:network-recovered', onRecovered);
  }, [loadFoundation, loadAuthenticatedPanels, loadCharts]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadAuthenticatedPanels();
    });
    return () => {
      active = false;
    };
  }, [loadAuthenticatedPanels]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadCharts();
    });
    return () => {
      active = false;
    };
  }, [loadCharts]);

  useEffect(() => {
    if (!authReady || !user || !getAccessToken()) return undefined;
    const maybeRefreshOnFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 10_000) return;
      lastFocusRefreshRef.current = now;
      loadAuthenticatedPanels();
      loadCharts({ background: true, fresh: true });
    };
    window.addEventListener('focus', maybeRefreshOnFocus);
    document.addEventListener('visibilitychange', maybeRefreshOnFocus);
    return () => {
      window.removeEventListener('focus', maybeRefreshOnFocus);
      document.removeEventListener('visibilitychange', maybeRefreshOnFocus);
    };
  }, [authReady, user, loadAuthenticatedPanels, loadCharts]);

  useEffect(() => {
    if (!authReady || !user || !getAccessToken()) return undefined;
    const scheduleSocketRefresh = () => {
      if (socketRefreshTimerRef.current) clearTimeout(socketRefreshTimerRef.current);
      socketRefreshTimerRef.current = setTimeout(() => {
        loadAuthenticatedPanels();
        loadCharts({ background: true, fresh: true });
      }, 1500);
    };
    const events = ['campaign:progress', 'pdf:job:progress', 'pdf:delivery:progress', 'whatsapp:status'];
    const unsubs = events.map((evt) => socketClient.subscribe(evt, scheduleSocketRefresh));
    return () => {
      if (socketRefreshTimerRef.current) clearTimeout(socketRefreshTimerRef.current);
      unsubs.forEach((unsub) => {
        if (typeof unsub === 'function') unsub();
      });
    };
  }, [authReady, user, loadAuthenticatedPanels, loadCharts]);

  const handleRevokeSession = async (sessionId) => {
    try {
      await apiRequest(`/auth/sessions/${sessionId}`, { method: 'DELETE', auth: true });
      await loadAuthenticatedPanels();
    } catch (err) {
      setApiError(resolveErrorInfo(err).message);
    }
  };

  const totals = adminDashboard?.totals || {};

  return (
    <AppShell>
      <PageContainer>
        <PageToolbar
          left={
            <Space wrap size={12}>
              {user && (
                <Text strong style={{ fontSize: 13.5, color: 'var(--neu-heading)' }}>
                  Welcome, {user.fullName}
                </Text>
              )}
              <StatusDot
                status={dbStatus === 'online' ? 'Database Connected' : dbStatus === 'offline' ? 'Database Offline' : 'Checking…'}
                color={dbStatus === 'online' ? 'green' : dbStatus === 'offline' ? 'red' : 'default'}
              />
            </Space>
          }
          right={
            <Space wrap size={6}>
              <Link href="/contacts"><AppButton size="small" icon={<ContactsOutlined />}>Contacts</AppButton></Link>
              <Link href="/template-studio"><ActionButton size="small" icon={<EditOutlined />}>Template Studio</ActionButton></Link>
              <Link href="/campaigns"><AppButton size="small" icon={<SendOutlined />}>Campaigns</AppButton></Link>
            </Space>
          }
        />

        {apiError && <Alert type="error" showIcon message={apiError} />}

        {authReady && !user && (
          <Alert
            type="info"
            showIcon
            message="Sign in to access your organization data"
            action={
              <Link href="/login">
                <ActionButton size="small">Sign In</ActionButton>
              </Link>
            }
          />
        )}

        {/* Key Numbers Row (Clean 4-column KPI strip) */}
        {user?.role === 'super_admin' && adminDashboard && (
          <KpiStrip
            items={[
              { label: 'Active Clients', value: totals.active_clients ?? 0, hint: `${totals.inactive_clients ?? 0} suspended` },
              { label: 'Team Users', value: totals.total_users ?? 0, hint: `${totals.connected_whatsapp_accounts ?? 0} WhatsApp linked` },
              {
                label: 'Messages Sent',
                value: totals.messages_sent ?? 0,
                hint: `${totals.failed_jobs ?? 0} failed jobs`,
                trend: chartsData?.platformMessagesPerDay?.sent ? <Sparkline data={chartsData.platformMessagesPerDay.sent} /> : null,
              },
              {
                label: 'PDFs Generated',
                value: totals.pdfs_generated ?? 0,
                hint: `${Math.round(Number(totals.storage_bytes || 0) / 1024)} KB used`,
                trend: chartsData?.platformPdfsPerDay ? <Sparkline data={chartsData.platformPdfsPerDay} color="#0D9488" /> : null,
              },
            ]}
          />
        )}

        {user && user.role === 'client_admin' && (limits || clientOverview?.summary) && (
          <>
            <KpiStrip
              items={[
                {
                  label: 'Contacts',
                  value: clientOverview?.summary?.contacts_count ?? 0,
                  hint: limits ? `Limit: ${limits.max_users ?? 0} users` : undefined,
                  trend: chartsData?.contactsPerDay ? <Sparkline data={chartsData.contactsPerDay} color="#2563EB" /> : null,
                },
                {
                  label: 'WhatsApp Lines',
                  value: clientOverview?.summary?.whatsapp_accounts_count ?? 0,
                  suffix: limits ? `/ ${limits.max_whatsapp_accounts ?? 0}` : undefined,
                },
                {
                  label: 'Messages Sent',
                  value: clientOverview?.summary?.messages_sent ?? 0,
                  suffix: limits ? `/ ${limits.max_monthly_messages ?? 0}` : undefined,
                  hint: limits?.max_monthly_messages > 0
                    ? `${Math.min(100, Math.round(((clientOverview?.summary?.messages_sent ?? 0) / limits.max_monthly_messages) * 100))}% of limit`
                    : undefined,
                  trend: chartsData?.messagesPerDay?.sent ? <Sparkline data={chartsData.messagesPerDay.sent} /> : null,
                },
                {
                  label: 'PDFs Generated',
                  value: clientOverview?.summary?.pdfs_generated ?? 0,
                  suffix: limits ? `/ ${limits.max_monthly_pdfs ?? 0}` : undefined,
                  hint: limits?.max_monthly_pdfs > 0
                    ? `${Math.min(100, Math.round(((clientOverview?.summary?.pdfs_generated ?? 0) / limits.max_monthly_pdfs) * 100))}% of limit`
                    : undefined,
                  trend: chartsData?.pdfsPerDay ? <Sparkline data={chartsData.pdfsPerDay} color="#0D9488" /> : null,
                },
              ]}
            />

            {(clientOverview?.summary?.contacts_count ?? 0) === 0 && (clientOverview?.summary?.pdfs_generated ?? 0) === 0 && (
              <SettingsSection title="Getting Started Checklist" description="Complete these 3 quick steps to send your first personalized PDF or WhatsApp campaign:">
                <Space wrap size={8}>
                  <Link href="/contacts"><AppButton size="small" icon={<ContactsOutlined />}>1. Import Contacts</AppButton></Link>
                  <Link href="/template-studio"><AppButton size="small" icon={<EditOutlined />}>2. Design or Upload PDF</AppButton></Link>
                  <Link href="/whatsapp"><ActionButton size="small" icon={<MessageOutlined />}>3. Link WhatsApp &amp; Send</ActionButton></Link>
                </Space>
              </SettingsSection>
            )}
          </>
        )}

        {user && user.role === 'client_staff' && (
          <SettingsSection title="Your Permitted Workspace Tools">
            <Space wrap size={8}>
              {(user.permissions || []).includes('contacts:view') && (
                <Link href="/contacts"><AppButton size="small" icon={<ContactsOutlined />}>Contacts &amp; Groups</AppButton></Link>
              )}
              {((user.permissions || []).includes('whatsapp:view') || (user.permissions || []).includes('campaigns:view')) && (
                <Link href="/whatsapp"><AppButton size="small" icon={<MessageOutlined />}>WhatsApp Campaigns</AppButton></Link>
              )}
              {(user.permissions || []).includes('pdf_templates:view') && (
                <Link href="/template-studio"><ActionButton size="small" icon={<EditOutlined />}>Template Studio</ActionButton></Link>
              )}
              {(user.permissions || []).includes('pdf_generation:view') && (
                <Link href="/template-studio"><AppButton size="small" icon={<SendOutlined />}>Send PDFs</AppButton></Link>
              )}
            </Space>
          </SettingsSection>
        )}

        {/* Overview Charts (lazy-loaded below the fold) */}
        {user && (
          <SectionErrorBoundary title="Activity Charts">
            <DashboardCharts
              user={user}
              days={chartDays}
              onDaysChange={setChartDays}
              data={chartsData}
              loading={chartsLoading}
            />
          </SectionErrorBoundary>
        )}

        {/* Secondary Info Consolidated into Clean Tabs */}
        {user && (
          <SectionErrorBoundary title="Dashboard Overview" onRetry={loadFoundation}>
            <SettingsTabs
              items={[
                ...(user.role === 'super_admin' && adminDashboard
                  ? [
                      {
                        key: 'clients',
                        label: `Client Usage (${adminDashboard.clientUsage?.length || 0})`,
                        children: (
                            <AppTable
                              tableId="dashboard-client-usage"
                              size="small"
                              rowKey="id"
                              dataSource={adminDashboard.clientUsage || []}
                              columns={[
                                { title: 'Organization', dataIndex: 'name' },
                                {
                                  title: 'Status',
                                  dataIndex: 'status',
                                  render: (s) => <StatusTag value={s} color={activeStatusColor(s)} />,
                                },
                                { title: 'Users', dataIndex: 'users' },
                                { title: 'WhatsApp', dataIndex: 'connected_wa' },
                                { title: 'Messages', dataIndex: 'messages_sent' },
                                { title: 'PDFs', dataIndex: 'pdfs_generated' },
                              ]}
                            />
                        ),
                      },
                      {
                        key: 'audit',
                        label: 'Recent Activity',
                        children: (
                            <AppTable
                              tableId="dashboard-activity"
                              size="small"
                              rowKey="id"
                              dataSource={adminDashboard.recentAuditLogs || []}
                              columns={[
                                { title: 'Action', dataIndex: 'action', render: (a) => <StatusTag value={a} color="purple" /> },
                                { title: 'Actor', dataIndex: 'actor_type' },
                                { title: 'Target', dataIndex: 'entity_type' },
                                {
                                  title: 'Time',
                                  dataIndex: 'created_at',
                                  render: (v) => formatDateTime(v),
                                },
                              ]}
                            />
                        ),
                      },
                    ]
                  : []),
                {
                  key: 'account',
                  label: 'Workspace & Plan',
                  children: (
                    <div className="neu-table-surface">
                      <Descriptions column={1} size="small" bordered>
                        <Descriptions.Item label="Signed In As">{user.fullName} ({user.email})</Descriptions.Item>
                        <Descriptions.Item label="Account Role">
                          <StatusTag
                            color="purple"
                            value={user.role === 'super_admin' ? 'Platform Super Admin' : user.role === 'client_admin' ? 'Workspace Owner' : 'Team Staff'}
                            label={user.role === 'super_admin' ? 'Platform Super Admin' : user.role === 'client_admin' ? 'Workspace Owner' : 'Team Staff'}
                          />
                        </Descriptions.Item>
                        <Descriptions.Item label="Workspace">
                          {user.clientId ? user.clientName : 'Platform Super Admin'}
                        </Descriptions.Item>
                        <Descriptions.Item label="Available Features">
                          <Space wrap>
                            {(() => {
                              const MODULE_NAMES = {
                                '*': 'Full Platform Access',
                                dashboard: 'Overview',
                                contacts: 'Contacts & Groups',
                                dynamic_fields: 'Custom Fields',
                                whatsapp: 'WhatsApp Accounts',
                                campaigns: 'WhatsApp Campaigns',
                                pdf_templates: 'Template Studio',
                                pdf_generation: 'Bulk PDF Generation',
                                pdf_delivery: 'Send PDFs',
                                reports: 'Reports & Delivery Logs',
                                users: 'Team & Permissions',
                                whats_new: "What's New",
                              };
                              const list = (user.enabledModules || []).filter((m) => m !== 'dashboard');
                              if (list.length === 0) return <StatusTag color="blue" value="Standard Workspace" label="Standard Workspace" />;
                              return list.map((m) => (
                                <StatusTag key={m} color="blue" value={MODULE_NAMES[m] || m} label={MODULE_NAMES[m] || m} />
                              ));
                            })()}
                          </Space>
                        </Descriptions.Item>
                      </Descriptions>
                    </div>
                  ),
                },
                {
                  key: 'devices',
                  label: `Active Logins (${sessions.length})`,
                  children: (
                      <AppTable
                        tableId="dashboard-sessions"
                        size="small"
                        rowKey="id"
                        dataSource={sessions}
                        columns={[
                          {
                            title: 'Device',
                            dataIndex: 'device_name',
                            render: (v, rec) => (
                              <Space>
                                <Text>{v || 'Browser'}</Text>
                                {rec.isCurrent && <StatusTag color="green" value="Current" label="Current" />}
                              </Space>
                            ),
                          },
                          { title: 'IP', dataIndex: 'ip_address' },
                          {
                            title: 'Last Active',
                            dataIndex: 'last_seen_at',
                            render: (v) => formatDateTime(v),
                          },
                          {
                            title: 'Action',
                            render: (_, rec) =>
                              !rec.isCurrent ? (
                                <IconActionButton
                                  size="small"
                                  danger
                                  title="Sign Out Session"
                                  description="Revoke and sign out this active device session."
                                  aria-label={`End session ${rec.id}`}
                                  icon={<DeleteOutlined />}
                                  onClick={() => handleRevokeSession(rec.id)}
                                />
                              ) : (
                                <Text type="secondary">Active</Text>
                              ),
                          },
                        ]}
                      />
                  ),
                },
                ...(user.role === 'super_admin'
                  ? [
                      {
                        key: 'system',
                        label: 'System Diagnostics',
                        children: (
                          <Space direction="vertical" size={12} style={{ width: '100%' }}>
                            <Text>
                              Database: <strong>{dbStatus === 'online' ? 'Connected' : dbStatus === 'offline' ? 'Disconnected' : 'Checking…'}</strong> · Tables:{' '}
                              <strong>{health?.postgres?.tablesCount ?? health?.postgres?.tablesDetected ?? 0}</strong> · Gujarati/Hindi PDF Overlay:{' '}
                              <strong>{formatPdfOverlayStatus(blueprint?.fontTestReport?.htmlOverlayEngineTest?.status)}</strong>
                            </Text>
                            {blueprint?.fontTestReport?.samples?.length > 0 && (
                              <div className="neu-table-surface">
                                <List
                                  size="small"
                                  dataSource={blueprint.fontTestReport.samples}
                                  renderItem={(item) => (
                                    <List.Item>
                                      <StatusTag color="blue" value={item.script} label={item.script} />
                                      <Text>{item.text}</Text>
                                    </List.Item>
                                  )}
                                />
                              </div>
                            )}
                          </Space>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </SectionErrorBoundary>
        )}
      </PageContainer>
    </AppShell>
  );
}