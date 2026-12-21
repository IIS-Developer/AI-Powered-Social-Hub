'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  BarChartOutlined,
  ContactsOutlined,
  FilePdfOutlined,
  MessageOutlined,
  ReloadOutlined,
  SearchOutlined,
  SendOutlined,
} from '@ant-design/icons';
import {Alert, Button, Card, Col, Input, Row, Segmented, Select, Space, Statistic, Tabs, Tag, Typography} from 'antd';
import AppShell from '../../components/AppShell';
import ModuleDisabledState, { useIsModuleEnabled } from '../../components/ModuleDisabledState';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../services/apiClient';
import { formatDateTime } from '../../lib/format';
import { activeStatusColor } from '../../lib/statusColors';
import { notifyApiError } from '../../lib/notify';

import { AppTable, PageHeader, SectionErrorBoundary, StatusTag } from '../../components/shared';
const { Title, Text } = Typography;

export default function ReportsPage() {
  const { user, activeClientId } = useAuth();
  const reportsEnabled = useIsModuleEnabled('reports');
  const [data, setData] = useState(null);
  const [deliveryLogs, setDeliveryLogs] = useState([]);
  const [logStatusFilter, setLogStatusFilter] = useState('all');
  const [logTypeFilter, setLogTypeFilter] = useState('all');
  const [logSearch, setLogSearch] = useState('');
  const [campSearch, setCampSearch] = useState('');
  const [campStatusFilter, setCampStatusFilter] = useState('all');
  const [clientSearch, setClientSearch] = useState('');
  const [clientStatusFilter, setClientStatusFilter] = useState('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('all');
  const [auditActorFilter, setAuditActorFilter] = useState('all');
  const [adminReport, setAdminReport] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadReports = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const promises = [];
      if (user.role === 'super_admin') {
        promises.push(
          apiRequest('/admin/reports', { auth: true }).then((r) => {
            setAdminReport(r.data);
            setDeliveryLogs(r.data?.deliveryLogs || []);
            setData({ campaigns: r.data?.campaigns || [], auditLogs: r.data?.auditLogs || [] });
          })
        );
      } else {
        promises.push(apiRequest('/reports/overview', { auth: true }).then((r) => setData(r.data)));
        promises.push(apiRequest('/reports/delivery-logs', { auth: true }).then((r) => setDeliveryLogs(r.data || [])));
      }
      await Promise.all(promises);
    } catch (err) {
      notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadReports();
    });
    return () => {
      active = false;
    };
  }, [loadReports]);

  const isSuperAdmin = user?.role === 'super_admin';
  const summary = data?.summary || {};
  const limits = data?.limits || {};
  const platformTotals = (adminReport?.clientSummary || []).reduce(
    (acc, c) => ({
      contacts: acc.contacts + Number(c.contacts || 0),
      messages_sent: acc.messages_sent + Number(c.messages_sent || 0),
      pdfs_generated: acc.pdfs_generated + Number(c.pdfs_generated || 0),
      pdfs_delivered: acc.pdfs_delivered + Number(c.pdfs_delivered || 0),
      storage_bytes: acc.storage_bytes + Number(c.storage_bytes || 0),
    }),
    { contacts: 0, messages_sent: 0, pdfs_generated: 0, pdfs_delivered: 0, storage_bytes: 0 }
  );
  const displaySummary = isSuperAdmin ? platformTotals : summary;
  const storageMb = Math.round(Number(displaySummary.storage_bytes || 0) / 1048576);
  const msgPct = limits.max_monthly_messages
    ? Math.min(100, Math.round((Number(summary.messages_total || 0) / limits.max_monthly_messages) * 100))
    : 0;
  const pdfPct = limits.max_monthly_pdfs
    ? Math.min(100, Math.round((Number(summary.pdfs_generated || 0) / limits.max_monthly_pdfs) * 100))
    : 0;

  return (
    <AppShell>
      {!reportsEnabled ? (
        <ModuleDisabledState featureName="Reports" />
      ) : (
      <Space direction="vertical" size={20} style={{ width: '100%' }}>
        <PageHeader icon={<BarChartOutlined />} chipClassName="chip--pink" title={<>Reports &amp; Usage</>} subtitle={<>Track contact imports, campaign results, generated PDFs, and quotas.</>} />

        {!user && (
          <Alert
            type="info"
            showIcon
            message="Sign in to view usage reports"
            action={
              <Link href="/login">
                <Button size="small" type="primary">Sign In</Button>
              </Link>
            }
          />
        )}


        <Row gutter={[20, 20]}>
          <Col xs={24} sm={12} lg={6}>
            <Card className="neu-card" variant="borderless">
              <Space align="start">
                <span className="chip" aria-hidden="true"><ContactsOutlined /></span>
                <div>
                  <Statistic title="Contacts" value={displaySummary.contacts_count ?? displaySummary.contacts ?? 0} />
                  <Text style={{ fontSize: 12 }}>
                    {isSuperAdmin ? `Across ${adminReport?.clientSummary?.length || 0} clients` : `${summary.imports_count ?? 0} Excel imports`}
                  </Text>
                </div>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <Card className="neu-card" variant="borderless">
              <Space align="start" style={{ width: '100%' }}>
                <span className="chip chip--pink" aria-hidden="true"><MessageOutlined /></span>
                <div style={{ flex: 1 }}>
                  <Statistic
                    title="Messages Sent"
                    value={displaySummary.messages_sent ?? 0}
                    suffix={!isSuperAdmin && limits.max_monthly_messages ? `/ ${limits.max_monthly_messages}` : ''}
                  />
                  <Text style={{ fontSize: 12 }}>
                    {isSuperAdmin ? 'Platform total' : `${summary.messages_failed ?? 0} failed`}
                  </Text>
                  {!isSuperAdmin && (
                    <div className="progress" style={{ marginTop: 6 }}>
                      <div className="progress__fill" style={{ width: `${msgPct}%` }} />
                    </div>
                  )}
                </div>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <Card className="neu-card" variant="borderless">
              <Space align="start" style={{ width: '100%' }}>
                <span className="chip" aria-hidden="true"><FilePdfOutlined /></span>
                <div style={{ flex: 1 }}>
                  <Statistic
                    title="PDFs Generated"
                    value={displaySummary.pdfs_generated ?? 0}
                    suffix={!isSuperAdmin && limits.max_monthly_pdfs ? `/ ${limits.max_monthly_pdfs}` : ''}
                  />
                  <Text style={{ fontSize: 12 }}>
                    {isSuperAdmin ? 'Platform total' : `${summary.pdfs_failed ?? 0} failed`}
                  </Text>
                  {!isSuperAdmin && (
                    <div className="progress" style={{ marginTop: 6 }}>
                      <div className="progress__fill" style={{ width: `${pdfPct}%` }} />
                    </div>
                  )}
                </div>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <Card className="neu-card" variant="borderless">
              <Space align="start">
                <span className="chip chip--pink" aria-hidden="true"><SendOutlined /></span>
                <div>
                  <Statistic title="PDFs Delivered" value={displaySummary.pdfs_delivered ?? 0} />
                  <Text style={{ fontSize: 12 }}>Storage used: {storageMb} MB</Text>
                </div>
              </Space>
            </Card>
          </Col>
        </Row>

        <SectionErrorBoundary title="Reports" onRetry={loadReports}>
        <Card className="neu-card" variant="borderless">
          <Tabs
            items={[
              {
                key: 'deliveryLogs',
                label: `Delivery Logs (${deliveryLogs.length})`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                      <Input
                        allowClear
                        prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
                        placeholder="Search recipient, phone, PDF filename, or message..."
                        value={logSearch}
                        onChange={(e) => setLogSearch(e.target.value)}
                        style={{ maxWidth: 340 }}
                      />
                      <Space wrap>
                        <Segmented
                          size="small"
                          value={logTypeFilter}
                          onChange={(v) => setLogTypeFilter(v)}
                          options={[
                            { label: 'All Types', value: 'all' },
                            { label: 'PDFs', value: 'pdf' },
                            { label: 'Messages', value: 'message' },
                          ]}
                        />
                        <Segmented
                          size="small"
                          value={logStatusFilter}
                          onChange={(v) => setLogStatusFilter(v)}
                          options={[
                            { label: 'All Status', value: 'all' },
                            { label: 'Sent', value: 'sent' },
                            { label: 'Failed', value: 'failed' },
                          ]}
                        />
                      </Space>
                    </div>
                      <AppTable
                        tableId="reports-messages"
                        size="small"
                        rowKey="log_id"
                        loading={loading}
                        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                        dataSource={deliveryLogs.filter((row) => {
                          if (logTypeFilter !== 'all' && row.delivery_type !== logTypeFilter) return false;
                          if (logStatusFilter !== 'all' && row.status !== logStatusFilter) return false;
                          const q = logSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            String(row.recipient_name || '').toLowerCase().includes(q) ||
                            String(row.recipient_mobile || '').toLowerCase().includes(q) ||
                            String(row.item_summary || '').toLowerCase().includes(q)
                          );
                        })}
                        columns={[
                          {
                            title: 'Recipient',
                            dataIndex: 'recipient_name',
                            render: (name, rec) => (
                              <div>
                                <Text strong>{name}</Text>
                                <div style={{ fontSize: 12, color: 'var(--neu-muted)' }}>{rec.recipient_mobile}</div>
                              </div>
                            ),
                          },
                          {
                            title: 'Type',
                            dataIndex: 'delivery_type',
                            width: 96,
                            render: (t) => (
                              <Tag color={t === 'pdf' ? 'purple' : 'blue'}>
                                {t === 'pdf' ? 'PDF' : 'Message'}
                              </Tag>
                            ),
                          },
                          {
                            title: 'File / Message',
                            dataIndex: 'item_summary',
                            ellipsis: true,
                          },
                          {
                            title: 'Sender',
                            dataIndex: 'sender_label',
                            render: (s, rec) => (
                              <div>
                                <div>{s || '—'}</div>
                                {isSuperAdmin && rec.client_name && (
                                  <div style={{ fontSize: 11.5, color: 'var(--neu-muted)' }}>{rec.client_name}</div>
                                )}
                              </div>
                            ),
                          },
                          {
                            title: 'Status',
                            dataIndex: 'status',
                            render: (s, rec) => (
                              <Space direction="vertical" size={2}>
                                <Tag color={s === 'sent' ? 'green' : 'red'} style={{ margin: 0 }}>
                                  {s === 'sent' ? 'Sent' : 'Failed'}
                                </Tag>
                                {rec.error_message && (
                                  <Text type="danger" style={{ fontSize: 11.5 }}>{rec.error_message}</Text>
                                )}
                              </Space>
                            ),
                          },
                          {
                            title: 'Time',
                            dataIndex: 'event_at',
                            render: (v) => formatDateTime(v),
                          },
                        ]}
                      />
                  </Space>
                ),
              },
              {
                key: 'campaigns',
                label: `Campaigns (${data?.campaigns?.length || 0})`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Space wrap>
                      <Input
                        allowClear
                        prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
                        placeholder="Search campaign name..."
                        value={campSearch}
                        onChange={(e) => setCampSearch(e.target.value)}
                        style={{ width: 260 }}
                      />
                      <Select
                        style={{ width: 170 }}
                        value={campStatusFilter}
                        onChange={setCampStatusFilter}
                        options={[
                          { value: 'all', label: 'All Statuses' },
                          ...Array.from(new Set((data?.campaigns || []).map((c) => c.status).filter(Boolean))).map((s) => ({
                            value: s,
                            label: String(s).toUpperCase(),
                          })),
                        ]}
                      />
                    </Space>
                      <AppTable
                        tableId="reports-campaigns"
                        size="small"
                        rowKey="id"
                        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                        dataSource={(data?.campaigns || []).filter((c) => {
                          if (campStatusFilter !== 'all' && c.status !== campStatusFilter) return false;
                          const q = campSearch.trim().toLowerCase();
                          return !q || String(c.name || '').toLowerCase().includes(q);
                        })}
                      columns={[
                        {
                          title: 'Campaign',
                          dataIndex: 'name',
                          render: (n, rec) => (
                            <div>
                              <Text strong>{n}</Text>
                              {isSuperAdmin && rec.client_name && (
                                <div style={{ fontSize: 11.5, color: 'var(--neu-muted)' }}>{rec.client_name}</div>
                              )}
                            </div>
                          ),
                        },
                        { title: 'Recipients', dataIndex: 'total_recipients' },
                        { title: 'Sent', dataIndex: 'sent_count' },
                        { title: 'Delivered', dataIndex: 'delivered_count' },
                        { title: 'Read', dataIndex: 'read_count' },
                        { title: 'Failed', dataIndex: 'failed_count' },
                        { title: 'Status', dataIndex: 'status', render: (s) => <Tag>{s}</Tag> },
                      ]}
                    />
                  </Space>
                ),
              },
              ...(adminReport
                ? [
                    {
                      key: 'clients',
                      label: `All Clients (${adminReport.clientSummary?.length || 0})`,
                      children: (
                        <Space direction="vertical" size={12} style={{ width: '100%' }}>
                          <Space wrap>
                            <Input
                              allowClear
                              prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
                              placeholder="Search client name..."
                              value={clientSearch}
                              onChange={(e) => setClientSearch(e.target.value)}
                              style={{ width: 260 }}
                            />
                            <Select
                              style={{ width: 170 }}
                              value={clientStatusFilter}
                              onChange={setClientStatusFilter}
                              options={[
                                { value: 'all', label: 'All Statuses' },
                                ...Array.from(new Set((adminReport.clientSummary || []).map((c) => c.status).filter(Boolean))).map((s) => ({
                                  value: s,
                                  label: String(s).toUpperCase(),
                                })),
                              ]}
                            />
                          </Space>
                            <AppTable
                              tableId="reports-storage"
                              size="small"
                              rowKey="id"
                              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                              dataSource={(adminReport.clientSummary || []).filter((c) => {
                                if (clientStatusFilter !== 'all' && c.status !== clientStatusFilter) return false;
                                const q = clientSearch.trim().toLowerCase();
                                return !q || String(c.name || '').toLowerCase().includes(q);
                              })}
                            columns={[
                              { title: 'Client', dataIndex: 'name', render: (n) => <Text strong>{n}</Text> },
                              { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag value={s} color={activeStatusColor(s)} /> },
                              { title: 'Contacts', dataIndex: 'contacts' },
                              { title: 'Msgs Sent', dataIndex: 'messages_sent' },
                              { title: 'PDFs Built', dataIndex: 'pdfs_generated' },
                              { title: 'PDFs Delivered', dataIndex: 'pdfs_delivered' },
                              {
                                title: 'Storage',
                                dataIndex: 'storage_bytes',
                                render: (b) => `${Math.round(Number(b || 0) / 1048576)} MB`,
                              },
                            ]}
                          />
                        </Space>
                      ),
                    },
                    {
                      key: 'failedJobs',
                      label: `Failed Jobs (${adminReport.failedPdfJobs?.length || 0})`,
                      children: (
                          <AppTable
                            tableId="reports-failed-jobs"
                            size="small"
                            rowKey="id"
                            pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                            dataSource={adminReport.failedPdfJobs || []}
                            columns={[
                              { title: 'Job', dataIndex: 'id', render: (id) => `#${id}` },
                              { title: 'Client ID', dataIndex: 'client_id' },
                              { title: 'Status', dataIndex: 'status', render: (s) => <Tag color="red">{s}</Tag> },
                              { title: 'Failed', dataIndex: 'failed_count' },
                              { title: 'Created', dataIndex: 'created_at', render: (v) => formatDateTime(v) },
                            ]}
                          />
                      ),
                    },
                  ]
                : []),
              ...((isSuperAdmin ? adminReport?.auditLogs : data?.auditLogs)
                ? [
                    {
                      key: 'audit',
                      label: `Audit Logs (${((isSuperAdmin ? adminReport?.auditLogs : data?.auditLogs) || []).length})`,
                      children: (() => {
                        const auditRows = (isSuperAdmin ? adminReport?.auditLogs : data?.auditLogs) || [];
                        return (
                        <Space direction="vertical" size={12} style={{ width: '100%' }}>
                          <Space wrap>
                            <Input
                              allowClear
                              prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
                              placeholder="Search action, actor, entity, or client..."
                              value={auditSearch}
                              onChange={(e) => setAuditSearch(e.target.value)}
                              style={{ width: 280 }}
                            />
                            <Select
                              showSearch
                              style={{ width: 220 }}
                              value={auditActionFilter}
                              onChange={setAuditActionFilter}
                              options={[
                                { value: 'all', label: 'All Actions' },
                                ...Array.from(new Set(auditRows.map((l) => l.action).filter(Boolean))).map((a) => ({
                                  value: a,
                                  label: a,
                                })),
                              ]}
                            />
                            <Select
                              style={{ width: 190 }}
                              value={auditActorFilter}
                              onChange={setAuditActorFilter}
                              options={[
                                { value: 'all', label: 'All Actors' },
                                ...Array.from(new Set(auditRows.map((l) => l.actor_name || l.actor_type).filter(Boolean))).map((a) => ({
                                  value: a,
                                  label: a,
                                })),
                              ]}
                            />
                          </Space>
                            <AppTable
                              tableId="reports-audit-logs"
                              size="small"
                              rowKey="id"
                              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                              dataSource={auditRows.filter((l) => {
                                if (auditActionFilter !== 'all' && l.action !== auditActionFilter) return false;
                                const actorLabel = l.actor_name || l.actor_type;
                                if (auditActorFilter !== 'all' && actorLabel !== auditActorFilter) return false;
                                const q = auditSearch.trim().toLowerCase();
                                if (!q) return true;
                                return (
                                  String(l.action || '').toLowerCase().includes(q) ||
                                  String(l.actor_name || '').toLowerCase().includes(q) ||
                                  String(l.actor_type || '').toLowerCase().includes(q) ||
                                  String(l.entity_type || '').toLowerCase().includes(q) ||
                                  String(l.client_name || l.client_id || 'platform').toLowerCase().includes(q)
                                );
                              })}
                              columns={[
                                { title: 'Action', dataIndex: 'action', render: (a) => <Tag color="purple">{a}</Tag> },
                                {
                                  title: 'Actor',
                                  dataIndex: 'actor_type',
                                  render: (t, rec) => (
                                    <div>
                                      <Text strong>{rec.actor_name || t}</Text>
                                      {rec.actor_role && (
                                        <div style={{ fontSize: 11.5, color: 'var(--neu-muted)' }}>
                                          {rec.actor_role === 'client_admin' ? 'Client Admin' : 'Client Staff'}
                                        </div>
                                      )}
                                    </div>
                                  ),
                                },
                                { title: 'Entity', dataIndex: 'entity_type' },
                                ...(isSuperAdmin
                                  ? [{ title: 'Client', dataIndex: 'client_name', render: (v, rec) => v || rec.client_id || 'Platform' }]
                                  : []),
                                { title: 'Time', dataIndex: 'created_at', render: (v) => formatDateTime(v) },
                              ]}
                            />
                        </Space>
                        );
                      })(),
                    },
                  ]
                : []),
            ]}
          />
        </Card>
        </SectionErrorBoundary>
      </Space>
      )}
    </AppShell>
  );
}
