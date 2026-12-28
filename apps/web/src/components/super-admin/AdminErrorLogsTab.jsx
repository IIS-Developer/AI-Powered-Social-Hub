'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CopyOutlined, DeleteOutlined, EyeOutlined, ReloadOutlined } from '@ant-design/icons';
import { Popconfirm, Space, Tooltip, Typography } from 'antd';
import { apiRequest, getCachedResponse } from '../../services/apiClient';
import { notifyApiError, notifySuccess } from '../../lib/notify';
import { ActionButton, AppButton, AppSelect, AppTable, ExportDataButton, FormModal, SearchInput, StatusTag } from '../shared';

const { Text } = Typography;

const TYPE_COLORS = {
  frontend: 'purple',
  backend: 'red',
  worker: 'orange',
  whatsapp: 'green',
  database: 'volcano',
};

const SEVERITY_COLORS = {
  critical: 'red',
  error: 'volcano',
  warning: 'gold',
};

function formatIst(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
}

export default function AdminErrorLogsTab() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [q, setQ] = useState('');
  const [errorType, setErrorType] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [selectedLog, setSelectedLog] = useState(null);

  const loadLogs = useCallback(async () => {
    const qs = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (q.trim()) qs.set('q', q.trim());
    if (errorType !== 'all') qs.set('errorType', errorType);
    if (severity !== 'all') qs.set('severity', severity);
    const reqPath = `/admin/error-logs?${qs.toString()}`;
    const cached = getCachedResponse(reqPath, { auth: true, allowStale: true });
    if (cached) {
      setRows(cached.data?.data || []);
      setTotal(Number(cached.data?.meta?.total || 0));
      setSummary(cached.data?.meta?.summary || {});
      setLoading(false);
      if (!cached.isStale) return;
    } else {
      setLoading(true);
    }
    try {
      const res = await apiRequest(reqPath, { auth: true, fresh: Boolean(cached?.isStale) });
      setRows(res.data || []);
      setTotal(Number(res.meta?.total || 0));
      setSummary(res.meta?.summary || {});
    } catch (err) {
      if (!cached) notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, [page, limit, q, errorType, severity]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadLogs();
    });
    return () => {
      active = false;
    };
  }, [loadLogs]);

  const handlePrune = async () => {
    try {
      const res = await apiRequest('/admin/error-logs/prune?days=90', {
        method: 'DELETE',
        auth: true,
      });
      notifySuccess('Pruned old logs', res?.message || 'Old error logs pruned.');
      await loadLogs();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const fetchAllForExport = async () => {
    const qs = new URLSearchParams({ page: '1', limit: '100' });
    if (q.trim()) qs.set('q', q.trim());
    if (errorType !== 'all') qs.set('errorType', errorType);
    if (severity !== 'all') qs.set('severity', severity);
    const res = await apiRequest(`/admin/error-logs?${qs.toString()}`, { auth: true });
    return (res.data || []).map((r) => ({
      error_id: r.error_id,
      error_name: r.error_name,
      error_type: r.error_type,
      severity: r.severity,
      message: r.message,
      actor: [r.actor_role, r.actor_name, r.actor_email].filter(Boolean).join(' / ') || 'guest',
      client_name: r.client_name || 'Platform',
      source_path: r.source_path || '',
      created_at: formatIst(r.created_at),
    }));
  };

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Space wrap size={8}>
        <StatusTag value={`Total: ${summary.total ?? total}`} label={`Total: ${summary.total ?? total}`} />
        <StatusTag color="purple" value={`Frontend: ${summary.frontend_count ?? 0}`} label={`Frontend: ${summary.frontend_count ?? 0}`} />
        <StatusTag color="red" value={`Backend: ${summary.backend_count ?? 0}`} label={`Backend: ${summary.backend_count ?? 0}`} />
        <StatusTag color="orange" value={`Worker: ${summary.worker_count ?? 0}`} label={`Worker: ${summary.worker_count ?? 0}`} />
        <StatusTag color="green" value={`WhatsApp: ${summary.whatsapp_count ?? 0}`} label={`WhatsApp: ${summary.whatsapp_count ?? 0}`} />
        <StatusTag color="volcano" value={`DB: ${summary.database_count ?? 0}`} label={`DB: ${summary.database_count ?? 0}`} />
      </Space>

      <Space wrap size={8} style={{ justifyContent: 'space-between', width: '100%' }}>
        <Space wrap size={8}>
          <SearchInput
            placeholder="Search Error ID, message, route, email..."
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value);
            }}
            style={{ width: 260 }}
          />
          <AppSelect
            value={errorType}
            onChange={(v) => {
              setPage(1);
              setErrorType(v);
            }}
            style={{ width: 145 }}
            options={[
              { label: 'All Types', value: 'all' },
              { label: 'Frontend', value: 'frontend' },
              { label: 'Backend', value: 'backend' },
              { label: 'Worker', value: 'worker' },
              { label: 'WhatsApp', value: 'whatsapp' },
              { label: 'Database', value: 'database' },
            ]}
          />
          <AppSelect
            value={severity}
            onChange={(v) => {
              setPage(1);
              setSeverity(v);
            }}
            style={{ width: 145 }}
            options={[
              { label: 'All Severities', value: 'all' },
              { label: 'Critical', value: 'critical' },
              { label: 'Error', value: 'error' },
              { label: 'Warning', value: 'warning' },
            ]}
          />
          <AppButton icon={<ReloadOutlined />} onClick={loadLogs} loading={loading}>
            Refresh
          </AppButton>
        </Space>

        <Space wrap size={8}>
          <ExportDataButton
            filename="admin-error-logs"
            title="Website Error Logs"
            subtitle="Super Admin Error Audit Export"
            columns={[
              { key: 'error_id', header: 'Error ID' },
              { key: 'error_name', header: 'Error Name' },
              { key: 'error_type', header: 'Type' },
              { key: 'severity', header: 'Severity' },
              { key: 'message', header: 'Message' },
              { key: 'actor', header: 'User' },
              { key: 'client_name', header: 'Organization' },
              { key: 'source_path', header: 'Source Path' },
              { key: 'created_at', header: 'Date & Time (IST)' },
            ]}
            fetchRows={fetchAllForExport}
          />
          <Popconfirm
            title="Prune error logs older than 90 days?"
            okText="Prune"
            onConfirm={handlePrune}
          >
            <AppButton danger icon={<DeleteOutlined />}>
              Prune &gt; 90d
            </AppButton>
          </Popconfirm>
        </Space>
      </Space>

      <AppTable
        tableId="admin-error-logs"
        size="small"
        rowKey="id"
        loading={loading}
        dataSource={rows}
        pagination={{
          current: page,
          pageSize: limit,
          total,
          showSizeChanger: true,
          pageSizeOptions: ['10', '25', '50', '100'],
          onChange: (p, ps) => {
            setPage(p);
            setLimit(ps);
          },
        }}
        columns={[
          {
            title: 'Error ID',
            dataIndex: 'error_id',
            render: (v) => <Text code>{v}</Text>,
          },
          { title: 'Error Name', dataIndex: 'error_name' },
          {
            title: 'Type',
            dataIndex: 'error_type',
            render: (v) => <StatusTag value={v} color={TYPE_COLORS[v] || 'default'} />,
          },
          {
            title: 'Severity',
            dataIndex: 'severity',
            render: (v) => <StatusTag value={v} color={SEVERITY_COLORS[v] || 'default'} />,
          },
          {
            title: 'Message',
            dataIndex: 'message',
            ellipsis: true,
            render: (v) => (
              <Tooltip title={v}>
                <span>{String(v || '').slice(0, 70)}{String(v || '').length > 70 ? '…' : ''}</span>
              </Tooltip>
            ),
          },
          {
            title: 'User',
            render: (_, rec) => (
              <Space direction="vertical" size={0}>
                <Text style={{ fontSize: 12 }}>{rec.actor_name || rec.actor_role || 'guest'}</Text>
                {rec.actor_email && <Text type="secondary" style={{ fontSize: 11 }}>{rec.actor_email}</Text>}
              </Space>
            ),
          },
          {
            title: 'Organization',
            dataIndex: 'client_name',
            render: (v) => v || <Text type="secondary">Platform</Text>,
          },
          {
            title: 'Source',
            dataIndex: 'source_path',
            render: (v) => <Text type="secondary" style={{ fontSize: 12 }}>{v || '—'}</Text>,
          },
          {
            title: 'Date & Time',
            dataIndex: 'created_at',
            render: (v) => (
              <Tooltip title={v}>
                <span style={{ fontSize: 12 }}>{formatIst(v)}</span>
              </Tooltip>
            ),
          },
          {
            title: 'Details',
            render: (_, rec) => (
              <AppButton size="small" icon={<EyeOutlined />} onClick={() => setSelectedLog(rec)}>
                View
              </AppButton>
            ),
          },
        ]}
      />

      <FormModal
        open={Boolean(selectedLog)}
        onCancel={() => setSelectedLog(null)}
        footer={[
          <AppButton
            key="copy"
            icon={<CopyOutlined />}
            onClick={() => {
              if (selectedLog?.error_id && navigator?.clipboard) {
                navigator.clipboard.writeText(selectedLog.error_id).catch(() => {});
                notifySuccess('Copied', `Copied ${selectedLog.error_id}`);
              }
            }}
          >
            Copy Error ID
          </AppButton>,
          <ActionButton key="close" onClick={() => setSelectedLog(null)}>
            Close
          </ActionButton>,
        ]}
        width={700}
        title={selectedLog ? `Error ${selectedLog.error_id} — ${selectedLog.error_name}` : 'Error Details'}
      >
        {selectedLog && (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Space wrap>
              <StatusTag value={selectedLog.error_type} color={TYPE_COLORS[selectedLog.error_type] || 'default'} />
              <StatusTag value={selectedLog.severity} color={SEVERITY_COLORS[selectedLog.severity] || 'default'} />
              {selectedLog.http_status && <StatusTag value={`HTTP ${selectedLog.http_status}`} label={`HTTP ${selectedLog.http_status}`} />}
              <Text type="secondary">{formatIst(selectedLog.created_at)}</Text>
            </Space>
            <div>
              <Text strong>Message:</Text>
              <div style={{ marginTop: 4, padding: 10, background: '#f8fafc', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                <Text>{selectedLog.message}</Text>
              </div>
            </div>
            {selectedLog.stack_trace && (
              <div>
                <Text strong>Stack Trace:</Text>
                <pre style={{ marginTop: 4, padding: 10, background: '#0f172a', color: '#e2e8f0', borderRadius: 8, maxHeight: 240, overflow: 'auto', fontSize: 11.5 }}>
                  {selectedLog.stack_trace}
                </pre>
              </div>
            )}
            {selectedLog.metadata && Object.keys(selectedLog.metadata).length > 0 && (
              <div>
                <Text strong>Sanitized Metadata:</Text>
                <pre style={{ marginTop: 4, padding: 10, background: '#f8fafc', borderRadius: 8, border: '1px solid #e2e8f0', maxHeight: 160, overflow: 'auto', fontSize: 11.5 }}>
                  {JSON.stringify(selectedLog.metadata, null, 2)}
                </pre>
              </div>
            )}
          </Space>
        )}
      </FormModal>
    </Space>
  );
}
