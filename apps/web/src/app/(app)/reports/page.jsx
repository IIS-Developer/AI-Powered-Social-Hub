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
import AppShell from '../../../components/AppShell';
import ModuleDisabledState, { useIsModuleEnabled } from '../../../components/ModuleDisabledState';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest, getCachedResponse } from '../../../services/apiClient';
import { formatDateTime } from '../../../lib/format';
import { activeStatusColor } from '../../../lib/statusColors';
import { notifyApiError } from '../../../lib/notify';

import { AppTable, ExportDataButton, PageHeader, SectionErrorBoundary, StatCard, StatusTag } from '../../../components/shared';
import AdminErrorLogsTab from '../../../components/super-admin/AdminErrorLogsTab';
const { Title, Text } = Typography;

export default function ReportsPage() {
  const { user, activeClientId, authReady } = useAuth();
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
  const [activeTab, setActiveTabState] = useState('deliveryLogs');

  useEffect(() => {
    if (!user?.id || typeof window === 'undefined') return;
    try {
      const saved = window.sessionStorage.getItem(`reports_tab_${user.id}`);
      if (saved) queueMicrotask(() => setActiveTabState(saved));
    } catch {
      // ignore
    }
  }, [user?.id]);

  const setActiveTab = (tab) => {
    setActiveTabState(tab);
    if (user?.id && typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem(`reports_tab_${user.id}`, tab);
      } catch {
        // ignore
      }
    }
  };

  const loadReports = useCallback(async () => {
    if (!user) return;
    let hasAllFresh = false;
    let hasAnyCache = false;
    if (user.role === 'super_admin') {
      const cachedAdmin = getCachedResponse('/admin/reports', { auth: true, allowStale: true });
      if (cachedAdmin) {
        hasAnyCache = true;
        const d = cachedAdmin.data?.data;
        setAdminReport(d);
        setDeliveryLogs(d?.deliveryLogs || []);
        setData({ campaigns: d?.campaigns || [], auditLogs: d?.auditLogs || [] });
        hasAllFresh = !cachedAdmin.isStale;
      }
    } else {
      const cachedOv = getCachedResponse('/reports/overview', { auth: true, allowStale: true });
      const cachedDl = getCachedResponse('/reports/delivery-logs', { auth: true, allowStale: true });
      if (cachedOv) {
        hasAnyCache = true;
        setData(cachedOv.data?.data);
      }
      if (cachedDl) {
        hasAnyCache = true;
        setDeliveryLogs(cachedDl.data?.data || []);
      }
      hasAllFresh = Boolean(cachedOv && !cachedOv.isStale && cachedDl && !cachedDl.isStale);
    }

    if (hasAnyCache) {
      setLoading(false);
      if (hasAllFresh) return;
    } else {
      setLoading(true);
    }

    try {
      const promises = [];
      if (user.role === 'super_admin') {
        promises.push(
          apiRequest('/admin/reports', { auth: true, fresh: hasAnyCache }).then((r) => {
            setAdminReport(r.data);
            setDeliveryLogs(r.data?.deliveryLogs || []);
            setData({ campaigns: r.data?.campaigns || [], auditLogs: r.data?.auditLogs || [] });
          })
        );
      } else {
        promises.push(apiRequest('/reports/overview', { auth: true, fresh: hasAnyCache }).then((r) => setData(r.data)));
        promises.push(apiRequest('/reports/delivery-logs', { auth: true, fresh: hasAnyCache }).then((r) => setDeliveryLogs(r.data || [])));
      }
      await Promise.all(promises);
    } catch (err) {
      if (!hasAnyCache) notifyApiError(err);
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
        <PageHeader icon={<BarChartOutlined />} chipClassName="chip--pink" title={<>Reports &amp; Usage</>} subtitle={<>Track contact imports, campaign results, generated PDFs, and quotas.</>}>
          <ExportDataButton
            filename="delivery-reports"
            title="Delivery Logs Report"
            columns={[
              { key: 'delivery_type', header: 'Type' },
              { key: 'recipient_name', header: 'Recipient' },
              { key: 'mobile_number', header: 'Mobile' },
              { key: 'status', header: 'Status' },
              { key: 'event_at', header: 'Time' },
            ]}
            rows={deliveryLogs.map((l) => ({
              delivery_type: l.delivery_type || '',
              recipient_name: l.recipient_name || '',
              mobile_number: l.mobile_number || '',
              status: l.status || '',
              event_at: l.event_at || '',
            }))}
          />
        </PageHeader>

        {authReady && !user && (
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
            <StatCard
              icon={<ContactsOutlined />}
              title="Contacts"
              value={displaySummary.contacts_count ?? displaySummary.contacts ?? 0}
              subtitle={isSuperAdmin ? `Across ${adminReport?.clientSummary?.length || 0} clients` : `${summary.imports_count ?? 0} Excel imports`}
            />
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <StatCard
              icon={<MessageOutlined />}
              chipClassName="chip chip--pink"
              title="Messages Sent"
              value={displaySummary.messages_sent ?? 0}
              suffix={!isSuperAdmin && limits.max_monthly_messages ? `/ ${limits.max_monthly_messages}` : ''}
              subtitle={isSuperAdmin ? 'Platform total' : `${summary.messages_failed ?? 0} failed`}
              progressPercent={!isSuperAdmin ? msgPct : undefined}
            />
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <StatCard
              icon={<FilePdfOutlined />}
              title="PDFs Generated"
              value={displaySummary.pdfs_generated ?? 0}
              suffix={!isSuperAdmin && limits.max_monthly_pdfs ? `/ ${limits.max_monthly_pdfs}` : ''}
              subtitle={isSuperAdmin ? 'Platform total' : `${summary.pdfs_failed ?? 0} failed`}
              progressPercent={!isSuperAdmin ? pdfPct : undefined}
            />
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <StatCard
              icon={<SendOutlined />}
              chipClassName="chip chip--pink"
              title="PDFs Delivered"
              value={displaySummary.pdfs_delivered ?? 0}
              subtitle={`Storage used: ${storageMb} MB`}
            />
          </Col>
        </Row>

        <SectionErrorBoundary title="Reports" onRetry={loadReports}>
        <Card className="neu-card" variant="borderless">
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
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
                            render: (s, rec) => {
                              const tagColor =
                                s === 'sent'
                                  ? 'green'
                                  : s === 'scheduled'
                                    ? 'purple'
                                    : s === 'processing'
                                      ? 'processing'
                                      : s === 'cancelled'
                                        ? 'default'
                                        : 'red';
                              const tagLabel =
                                s === 'sent'
                                  ? 'Sent'
                                  : s === 'scheduled'
                                    ? 'Scheduled'
                                    : s === 'processing'
                                      ? 'Sending'
                                      : s === 'cancelled'
                                        ? 'Cancelled'
                                        : 'Failed';
                              return (
                                <Space direction="vertical" size={2}>
                                  <Tag color={tagColor} style={{ margin: 0 }}>
                                    {tagLabel}
                                  </Tag>
                                  {rec.error_message && (
                                    <Text type="danger" style={{ fontSize: 11.5 }}>{rec.error_message}</Text>
                                  )}
                                </Space>
                              );
                            },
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
                  ]
                : []),
              ...(isSuperAdmin || (data?.failedJobs || []).length >= 0
                ? [
                    {
                      key: 'failedJobs',
                      label: `Failed Jobs (${((isSuperAdmin ? adminReport?.failedPdfJobs : data?.failedJobs) || []).length})`,
                      children: (
                        <AppTable
                          tableId="reports-failed-jobs"
                          size="small"
                          rowKey={(rec) => String(rec.id || `${rec.job_type || 'job'}-${rec.job_id || rec.created_at}`)}
                          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                          dataSource={(isSuperAdmin ? adminReport?.failedPdfJobs : data?.failedJobs) || []}
                          columns={[
                            {
                              title: 'Job',
                              dataIndex: 'job_name',
                              render: (name, rec) => (
                                <Space size={6} wrap>
                                  <Tag color="purple" style={{ margin: 0 }}>{rec.job_type || 'Job'}</Tag>
                                  <Text strong>{name || `#${rec.job_id ?? rec.id}`}</Text>
                                </Space>
                              ),
                            },
                            ...(isSuperAdmin
                              ? [
                                  {
                                    title: 'Client',
                                    dataIndex: 'client_name',
                                    render: (cname, rec) => cname || `#${rec.client_id}`,
                                  },
                                ]
                              : []),
                            {
                              title: 'Status',
                              dataIndex: 'status',
                              render: (s) => <StatusTag value={s} color={s === 'partial' ? 'orange' : 'red'} />,
                            },
                            { title: 'Failed', dataIndex: 'failed_count' },
                            {
                              title: 'Reason',
                              dataIndex: 'failure_reason',
                              render: (r) => (r ? <Text type="danger" style={{ fontSize: 12 }}>{r}</Text> : '—'),
                            },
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
              ...(isSuperAdmin
                ? [
                    {
                      key: 'error-logs',
                      label: 'Error Logs',
                      children: <AdminErrorLogsTab />,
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
