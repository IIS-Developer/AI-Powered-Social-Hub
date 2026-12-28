'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircleOutlined,
  ContactsOutlined,
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  MessageOutlined,
  ReloadOutlined,
  SendOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  List,
  Row,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import AppShell from '../../../components/AppShell';
import { useAuth } from '../../../context/AuthContext';
import { useStatus } from '../../../context/StatusContext';
import { apiRequest, getAccessToken, getCachedResponse } from '../../../services/apiClient';
import { formatDateTime } from '../../../lib/format';
import { activeStatusColor } from '../../../lib/statusColors';
import { resolveErrorInfo } from '../../../lib/errorMessages';
import { SectionErrorBoundary } from '../../../components/shared';

import { AppTable, PageHeader, StatCard, StatusTag } from '../../../components/shared';
const { Title, Paragraph, Text } = Typography;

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
    };
    window.addEventListener('sh:network-recovered', onRecovered);
    return () => window.removeEventListener('sh:network-recovered', onRecovered);
  }, [loadFoundation, loadAuthenticatedPanels]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadAuthenticatedPanels();
    });
    return () => {
      active = false;
    };
  }, [loadAuthenticatedPanels]);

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
      <Space direction="vertical" size={24} style={{ width: '100%' }}>
        <PageHeader
          title={user ? `Welcome, ${user.fullName}` : 'Overview'}
          subtitle="Manage contacts, design personalized PDFs, and send WhatsApp campaigns from one workspace."
        >
          <Space wrap>
            <Tag
              color={dbStatus === 'online' ? 'green' : dbStatus === 'offline' ? 'red' : 'default'}
              icon={
                dbStatus === 'online' ? (
                  <CheckCircleOutlined />
                ) : dbStatus === 'offline' ? (
                  <ExclamationCircleOutlined />
                ) : (
                  <SyncOutlined spin />
                )
              }
              style={{ padding: '4px 12px', fontSize: 12.5, minWidth: 164, textAlign: 'center' }}
            >
              {dbStatus === 'online'
                ? 'Database Connected'
                : dbStatus === 'offline'
                  ? 'Database Offline'
                  : 'Checking…'}
            </Tag>
          </Space>
        </PageHeader>

        {apiError && <Alert type="error" showIcon message={apiError} />}

        {authReady && !user && (
          <Card className="neu-card" variant="borderless">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <Text strong style={{ fontSize: 15, display: 'block', color: 'var(--neu-heading)' }}>
                  Sign in to access your organization data
                </Text>
                <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)' }}>
                  Sign in with your organization credentials to manage clients, contacts, WhatsApp, and PDFs.
                </Text>
              </div>
              <Link href="/login">
                <Button type="primary" size="large">Sign In</Button>
              </Link>
            </div>
          </Card>
        )}

        {/* 3 Clear Next-Step Cards */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: 16,
          }}
        >
          <Card className="neu-card" variant="borderless" style={{ height: '100%', minWidth: 0 }}>
            <Space align="center" size={10} style={{ marginBottom: 8 }}>
              <span className="chip chip--sm" aria-hidden="true"><ContactsOutlined /></span>
              <Text strong style={{ fontSize: 15, color: 'var(--neu-heading)' }}>1. Prepare Contacts</Text>
            </Space>
            <Paragraph style={{ fontSize: 13.5, color: 'var(--neu-text)', marginBottom: 12 }}>
              Import your Excel list, block duplicates, and organize recipients into groups.
            </Paragraph>
            <Link href="/contacts">
              <Button>Open Contacts</Button>
            </Link>
          </Card>

          <Card className="neu-card" variant="borderless" style={{ height: '100%', minWidth: 0 }}>
            <Space align="center" size={10} style={{ marginBottom: 8 }}>
              <span className="chip chip--sm chip--pink" aria-hidden="true"><EditOutlined /></span>
              <Text strong style={{ fontSize: 15, color: 'var(--neu-heading)' }}>2. Design PDFs</Text>
            </Space>
            <Paragraph style={{ fontSize: 13.5, color: 'var(--neu-text)', marginBottom: 12 }}>
              Upload a PDF template, place fields visually, and auto-fill from Excel or groups.
            </Paragraph>
            <Link href="/template-studio">
              <Button type="primary" style={{ maxWidth: '100%', whiteSpace: 'normal', height: 'auto', minHeight: 34 }}>
                Open Template Studio
              </Button>
            </Link>
          </Card>

          <Card className="neu-card" variant="borderless" style={{ height: '100%', minWidth: 0 }}>
            <Space align="center" size={10} style={{ marginBottom: 8 }}>
              <span className="chip chip--sm" aria-hidden="true"><MessageOutlined /></span>
              <Text strong style={{ fontSize: 15, color: 'var(--neu-heading)' }}>3. Send on WhatsApp</Text>
            </Space>
            <Paragraph style={{ fontSize: 13.5, color: 'var(--neu-text)', marginBottom: 12 }}>
              Link your WhatsApp number via QR or pairing code and send campaigns or PDFs.
            </Paragraph>
            <Space wrap size={8}>
              <Link href="/campaigns"><Button>Campaigns</Button></Link>
              <Link href="/template-studio"><Button icon={<SendOutlined />}>Send PDFs</Button></Link>
            </Space>
          </Card>
        </div>

        {/* Key Numbers Row (Clean 4-column KPI strip) */}
        {user?.role === 'super_admin' && adminDashboard && (
          <Row gutter={[20, 20]}>
            <Col xs={12} md={6}>
              <StatCard
                title="Active Clients"
                value={totals.active_clients ?? 0}
                subtitle={`${totals.inactive_clients ?? 0} suspended`}
                subtitleStyle={{ color: 'var(--neu-muted)' }}
              />
            </Col>
            <Col xs={12} md={6}>
              <StatCard
                title="Team Users"
                value={totals.total_users ?? 0}
                subtitle={`${totals.connected_whatsapp_accounts ?? 0} WhatsApp linked`}
                subtitleStyle={{ color: 'var(--neu-muted)' }}
              />
            </Col>
            <Col xs={12} md={6}>
              <StatCard
                title="Messages Sent"
                value={totals.messages_sent ?? 0}
                subtitle={`${totals.failed_jobs ?? 0} failed jobs`}
                subtitleStyle={{ color: 'var(--neu-muted)' }}
              />
            </Col>
            <Col xs={12} md={6}>
              <StatCard
                title="PDFs Generated"
                value={totals.pdfs_generated ?? 0}
                subtitle={`${Math.round(Number(totals.storage_bytes || 0) / 1024)} KB used`}
                subtitleStyle={{ color: 'var(--neu-muted)' }}
              />
            </Col>
          </Row>
        )}

        {user && user.role === 'client_admin' && (limits || clientOverview?.summary) && (
          <>
            <Row gutter={[20, 20]}>
              <Col xs={12} md={6}>
                <Card className="neu-card" variant="borderless">
                  <Statistic
                    title="Contacts"
                    value={clientOverview?.summary?.contacts_count ?? 0}
                  />
                  {limits && (
                    <Text style={{ fontSize: 12, color: 'var(--neu-muted)' }}>
                      Team limit: {limits.max_users ?? 0} users
                    </Text>
                  )}
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card className="neu-card" variant="borderless">
                  <Statistic
                    title="WhatsApp Lines"
                    value={clientOverview?.summary?.whatsapp_accounts_count ?? 0}
                    suffix={limits ? `/ ${limits.max_whatsapp_accounts ?? 0}` : undefined}
                  />
                  {limits?.max_whatsapp_accounts > 0 && (
                    <div className="progress" style={{ marginTop: 8 }}>
                      <div
                        className="progress__fill"
                        style={{
                          width: `${Math.min(100, Math.round(((clientOverview?.summary?.whatsapp_accounts_count ?? 0) / limits.max_whatsapp_accounts) * 100))}%`,
                        }}
                      />
                    </div>
                  )}
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card className="neu-card" variant="borderless">
                  <Statistic
                    title="Messages Sent"
                    value={clientOverview?.summary?.messages_sent ?? 0}
                    suffix={limits ? `/ ${limits.max_monthly_messages ?? 0}` : undefined}
                  />
                  {limits?.max_monthly_messages > 0 && (() => {
                    const msgPct = Math.min(100, Math.round(((clientOverview?.summary?.messages_sent ?? 0) / limits.max_monthly_messages) * 100));
                    return (
                      <>
                        <div className="progress" style={{ marginTop: 8 }}>
                          <div
                            className="progress__fill"
                            style={{
                              width: `${msgPct}%`,
                              ...(msgPct >= 80 ? { background: '#D97706' } : {}),
                            }}
                          />
                        </div>
                        {msgPct >= 80 && (
                          <Text type="warning" style={{ fontSize: 11.5, display: 'block', marginTop: 4 }}>
                            {msgPct}% of monthly message limit used
                          </Text>
                        )}
                      </>
                    );
                  })()}
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card className="neu-card" variant="borderless">
                  <Statistic
                    title="PDFs Generated"
                    value={clientOverview?.summary?.pdfs_generated ?? 0}
                    suffix={limits ? `/ ${limits.max_monthly_pdfs ?? 0}` : undefined}
                  />
                  {limits?.max_monthly_pdfs > 0 && (() => {
                    const pdfPct = Math.min(100, Math.round(((clientOverview?.summary?.pdfs_generated ?? 0) / limits.max_monthly_pdfs) * 100));
                    return (
                      <>
                        <div className="progress" style={{ marginTop: 8 }}>
                          <div
                            className="progress__fill"
                            style={{
                              width: `${pdfPct}%`,
                              ...(pdfPct >= 80 ? { background: '#D97706' } : {}),
                            }}
                          />
                        </div>
                        {pdfPct >= 80 && (
                          <Text type="warning" style={{ fontSize: 11.5, display: 'block', marginTop: 4 }}>
                            {pdfPct}% of monthly PDF limit used
                          </Text>
                        )}
                      </>
                    );
                  })()}
                </Card>
              </Col>
            </Row>

            {(clientOverview?.summary?.contacts_count ?? 0) === 0 && (clientOverview?.summary?.pdfs_generated ?? 0) === 0 && (
              <Card className="neu-card" variant="borderless" title="Getting Started Checklist">
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <Text type="secondary">Complete these 3 quick steps to send your first personalized PDF or WhatsApp campaign:</Text>
                  <Space wrap size={12}>
                    <Link href="/contacts"><Button icon={<ContactsOutlined />}>1. Import Contacts</Button></Link>
                    <Link href="/template-studio"><Button icon={<EditOutlined />}>2. Design or Upload PDF</Button></Link>
                    <Link href="/whatsapp"><Button type="primary" icon={<MessageOutlined />}>3. Link WhatsApp &amp; Send</Button></Link>
                  </Space>
                </Space>
              </Card>
            )}
          </>
        )}

        {user && user.role === 'client_staff' && (
          <Card className="neu-card" variant="borderless" title="Your Permitted Workspace Tools">
            <Space wrap size={12}>
              {(user.permissions || []).includes('contacts:view') && (
                <Link href="/contacts"><Button icon={<ContactsOutlined />}>Contacts &amp; Groups</Button></Link>
              )}
              {((user.permissions || []).includes('whatsapp:view') || (user.permissions || []).includes('campaigns:view')) && (
                <Link href="/whatsapp"><Button icon={<MessageOutlined />}>WhatsApp Campaigns</Button></Link>
              )}
              {(user.permissions || []).includes('pdf_templates:view') && (
                <Link href="/template-studio"><Button type="primary" icon={<EditOutlined />}>Template Studio</Button></Link>
              )}
              {(user.permissions || []).includes('pdf_generation:view') && (
                <Link href="/template-studio"><Button icon={<SendOutlined />}>Send PDFs</Button></Link>
              )}
            </Space>
          </Card>
        )}

        {/* Secondary Info Consolidated into Clean Tabs */}
        {user && (
          <SectionErrorBoundary title="Dashboard Overview" onRetry={loadFoundation}>
          <Card className="neu-card" variant="borderless">
            <Tabs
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
                              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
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
                              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                              dataSource={adminDashboard.recentAuditLogs || []}
                              columns={[
                                { title: 'Action', dataIndex: 'action', render: (a) => <Tag color="purple">{a}</Tag> },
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
                          <Tag color="purple">
                            {user.role === 'super_admin'
                              ? 'Platform Super Admin'
                              : user.role === 'client_admin'
                                ? 'Workspace Owner'
                                : 'Team Staff'}
                          </Tag>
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
                              if (list.length === 0) return <Tag color="blue">Standard Workspace</Tag>;
                              return list.map((m) => (
                                <Tag key={m} color="blue">
                                  {MODULE_NAMES[m] || m}
                                </Tag>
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
                        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                        dataSource={sessions}
                        columns={[
                          {
                            title: 'Device',
                            dataIndex: 'device_name',
                            render: (v, rec) => (
                              <Space>
                                <Text>{v || 'Browser'}</Text>
                                {rec.isCurrent && <Tag color="green">Current</Tag>}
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
                                <Button
                                  size="small"
                                  danger
                                  aria-label={`End session ${rec.id}`}
                                  icon={<DeleteOutlined />}
                                  onClick={() => handleRevokeSession(rec.id)}
                                >
                                  Sign Out
                                </Button>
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
                                      <Tag color="blue">{item.script}</Tag>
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
          </Card>
          </SectionErrorBoundary>
        )}
      </Space>
    </AppShell>
  );
}