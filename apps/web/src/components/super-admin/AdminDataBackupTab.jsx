'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CloudDownloadOutlined, DatabaseOutlined, LockOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Progress, Space, Typography } from 'antd';
import { apiDownloadBlob, apiRequest, apiUpload } from '../../services/apiClient';
import { notifyApiError, notifySuccess, notifyWarning } from '../../lib/notify';
import { formatDateTime } from '../../lib/format';
import {
  ActionButton,
  AppButton,
  AppInput,
  AppTable,
  FieldRow,
  FormModal,
  InlineAlert,
  SettingsSection,
  StatusTag,
} from '../shared';

const { Text } = Typography;

export default function AdminDataBackupTab() {
  const [config, setConfig] = useState({ backupEnabled: true, restoreEnabled: false, hasServerKey: false, maxMb: 100 });
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(false);

  const [backupPassword, setBackupPassword] = useState('');
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [activeJobId, setActiveJobId] = useState(null);

  const [restoreFile, setRestoreFile] = useState(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [validating, setValidating] = useState(false);
  const [preview, setPreview] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [executingRestore, setExecutingRestore] = useState(false);
  const [safetyJobId, setSafetyJobId] = useState(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, jobsRes] = await Promise.all([
        apiRequest('/admin/backup/config', { auth: true }),
        apiRequest('/admin/backup/jobs', { auth: true }),
      ]);
      setConfig(cfgRes?.data || {});
      setJobs(jobsRes?.data || []);
    } catch (err) {
      notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => loadAll());
  }, [loadAll]);

  useEffect(() => {
    if (!activeJobId) return undefined;
    const timer = setInterval(async () => {
      try {
        const res = await apiRequest(`/admin/backup/jobs/${activeJobId}`, { auth: true });
        const job = res?.data;
        if (job) {
          setJobs((prev) => [job, ...prev.filter((j) => Number(j.id) !== Number(job.id))]);
          if (job.status === 'completed' || job.status === 'failed') {
            setActiveJobId(null);
            if (job.status === 'completed') notifySuccess('Job completed', job.stage || 'Ready');
            else notifyWarning('Job failed', job.error_message || 'Operation failed');
          }
        }
      } catch {
        // ignore transient poll error
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [activeJobId]);

  const handleCreateBackup = async () => {
    if (!backupPassword) {
      notifyWarning('Password required', 'Enter your Super Admin password to authorize backup.');
      return;
    }
    setCreatingBackup(true);
    try {
      const res = await apiRequest('/admin/backup', {
        method: 'POST',
        auth: true,
        body: { password: backupPassword, passphrase: backupPassphrase },
      });
      setBackupPassword('');
      const jobId = res?.data?.jobId;
      if (jobId) {
        setActiveJobId(jobId);
        notifySuccess('Backup started', `Job #${jobId} is exporting tables.`);
      }
      await loadAll();
    } catch (err) {
      notifyApiError(err);
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleDownloadBackup = async (jobId) => {
    try {
      const blob = await apiDownloadBlob(`/admin/backup/${jobId}/download`, { auth: true });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `social-hub-backup-${jobId}.shbak`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleValidateRestore = async () => {
    if (!restoreFile) {
      notifyWarning('File required', 'Select a .shbak backup file first.');
      return;
    }
    setValidating(true);
    try {
      const fd = new FormData();
      fd.append('backupFile', restoreFile);
      fd.append('passphrase', restorePassphrase);
      const res = await apiUpload('/admin/backup/restore/validate', fd, { auth: true });
      setPreview(res?.data || null);
      notifySuccess('Backup validated', 'Review table row counts below before confirming restore.');
    } catch (err) {
      setPreview(null);
      notifyApiError(err);
    } finally {
      setValidating(false);
    }
  };

  const handleExecuteRestore = async () => {
    if (!preview?.restoreToken) return;
    setExecutingRestore(true);
    try {
      const res = await apiRequest('/admin/backup/restore/execute', {
        method: 'POST',
        auth: true,
        body: {
          restoreToken: preview.restoreToken,
          password: restorePassword,
          confirmPhrase,
        },
      });
      setConfirmOpen(false);
      setRestorePassword('');
      setConfirmPhrase('');
      setPreview(null);
      if (res?.data?.safetyBackupJobId) setSafetyJobId(res.data.safetyBackupJobId);
      if (res?.data?.jobId) setActiveJobId(res.data.jobId);
      notifySuccess('Restore started', 'Safety backup created. All users will need to sign in again after restore.');
      await loadAll();
    } catch (err) {
      notifyApiError(err);
    } finally {
      setExecutingRestore(false);
    }
  };

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <InlineAlert
        type="info"
        message="Logical Encrypted Database Backup (.shbak)"
        description="Files stored on Cloudinary (PDFs, images) are NOT included in this database backup. WhatsApp credentials remain encrypted with ENCRYPTION_KEY; restoring onto another environment requires the same ENCRYPTION_KEY. Transient sessions (user_devices, send_verification_tokens) are excluded."
      />

      <SettingsSection
        title="Create Encrypted Backup"
        description={`AES-256-GCM encrypted JSZip of business tables (max ${config.maxMb || 100} MB, limit 3/hour).`}
        extra={
          <AppButton size="small" icon={<ReloadOutlined />} onClick={loadAll} loading={loading}>
            Refresh
          </AppButton>
        }
      >
        {!config.backupEnabled ? (
          <InlineAlert type="warning" message="Database backup is disabled on this server (BACKUP_ENABLED=false)." />
        ) : (
          <FieldRow columns={3}>
            <AppInput.Password
              prefix={<LockOutlined />}
              placeholder="Super Admin password (required)"
              value={backupPassword}
              onChange={(e) => setBackupPassword(e.target.value)}
              autoComplete="new-password"
            />
            <AppInput.Password
              placeholder={config.hasServerKey ? 'Optional passphrase (or uses server key)' : 'Encryption passphrase (required)'}
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              autoComplete="new-password"
            />
            <ActionButton
              icon={<DatabaseOutlined />}
              loading={creatingBackup}
              onClick={handleCreateBackup}
            >
              Create Encrypted Backup
            </ActionButton>
          </FieldRow>
        )}
      </SettingsSection>

      <SettingsSection
        title="Restore Database"
        description="Two-step validated restore with mandatory pre-restore safety backup and maintenance mode."
      >
        {!config.restoreEnabled ? (
          <InlineAlert
            type="warning"
            message="Restore is OFF by default (BACKUP_RESTORE_ENABLED=false). Enable it explicitly on the server when performing disaster recovery."
          />
        ) : (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <FieldRow columns={3}>
              <input
                type="file"
                accept=".shbak"
                aria-label="Select .shbak backup file"
                onChange={(e) => setRestoreFile(e.target.files?.[0] || null)}
              />
              <AppInput.Password
                placeholder="Decryption passphrase (if used)"
                value={restorePassphrase}
                onChange={(e) => setRestorePassphrase(e.target.value)}
                autoComplete="new-password"
              />
              <AppButton icon={<UploadOutlined />} loading={validating} onClick={handleValidateRestore}>
                Step 1: Validate &amp; Preview
              </AppButton>
            </FieldRow>

            {preview && (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <InlineAlert
                  type="warning"
                  message={`Validated backup from ${formatDateTime(preview.createdAt)} (migration ${preview.latestMigration}). Restoring will replace all database rows and sign out all users.`}
                  action={
                    <ActionButton danger size="small" onClick={() => setConfirmOpen(true)}>
                      Step 2: Confirm Restore
                    </ActionButton>
                  }
                />
                <AppTable
                  tableId="backup-restore-preview"
                  size="small"
                  rowKey="name"
                  pagination={{ pageSize: 10 }}
                  dataSource={preview.tables || []}
                  columns={[
                    { title: 'Table', dataIndex: 'name' },
                    { title: 'Current Rows', dataIndex: 'currentRows' },
                    { title: 'Backup Rows', dataIndex: 'backupRows' },
                  ]}
                />
              </Space>
            )}

            {safetyJobId && (
              <InlineAlert
                type="success"
                message={`Pre-restore safety backup #${safetyJobId} created.`}
                action={
                  <AppButton size="small" icon={<CloudDownloadOutlined />} onClick={() => handleDownloadBackup(safetyJobId)}>
                    Download Safety Backup
                  </AppButton>
                }
              />
            )}
          </Space>
        )}
      </SettingsSection>

      <AppTable
        tableId="admin-backup-jobs"
        size="small"
        rowKey="id"
        loading={loading}
        dataSource={jobs}
        columns={[
          { title: 'Job', dataIndex: 'id', width: 70, render: (id) => `#${id}` },
          { title: 'Type', dataIndex: 'job_type', width: 95, render: (t) => <StatusTag value={t} color={t === 'restore' ? 'orange' : 'purple'} /> },
          {
            title: 'Status',
            dataIndex: 'status',
            width: 120,
            render: (s) => (
              <StatusTag
                value={s}
                color={s === 'completed' ? 'green' : s === 'failed' ? 'red' : 'processing'}
              />
            ),
          },
          {
            title: 'Progress',
            dataIndex: 'progress',
            width: 160,
            render: (p, rec) => (
              <div>
                <Progress percent={Number(p || 0)} size="small" status={rec.status === 'failed' ? 'exception' : undefined} />
                {rec.stage && <Text type="secondary" style={{ fontSize: 11 }}>{rec.stage}</Text>}
              </div>
            ),
          },
          {
            title: 'Size',
            dataIndex: 'size_bytes',
            width: 95,
            render: (b) => (b ? `${Math.max(1, Math.round(Number(b) / 1024))} KB` : '—'),
          },
          { title: 'Migration', dataIndex: 'latest_migration', width: 140, render: (v) => v || '—' },
          { title: 'Created', dataIndex: 'created_at', render: (v) => formatDateTime(v) },
          {
            title: 'Action',
            width: 120,
            render: (_, rec) =>
              rec.job_type === 'backup' && rec.status === 'completed' ? (
                <AppButton size="small" icon={<CloudDownloadOutlined />} onClick={() => handleDownloadBackup(rec.id)}>
                  Download
                </AppButton>
              ) : null,
          },
        ]}
      />

      <FormModal
        open={confirmOpen}
        title="Confirm Database Restore"
        okText="Execute Restore"
        okButtonProps={{ danger: true, loading: executingRestore }}
        onCancel={() => setConfirmOpen(false)}
        onOk={handleExecuteRestore}
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <InlineAlert
            type="error"
            message="This will replace all database tables with the backup contents. A mandatory safety backup will be created first."
          />
          <AppInput
            placeholder="Type RESTORE to confirm"
            value={confirmPhrase}
            onChange={(e) => setConfirmPhrase(e.target.value)}
          />
          <AppInput.Password
            placeholder="Enter your Super Admin password"
            value={restorePassword}
            onChange={(e) => setRestorePassword(e.target.value)}
            autoComplete="new-password"
          />
        </Space>
      </FormModal>
    </Space>
  );
}
