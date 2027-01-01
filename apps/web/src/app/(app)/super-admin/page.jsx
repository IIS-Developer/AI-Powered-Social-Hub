'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppstoreOutlined,
  CheckOutlined,
  CopyOutlined,
  EditOutlined,
  EyeOutlined,
  FormOutlined,
  PlusOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Card,
  Checkbox,
  Col,
  Row,
  Segmented,
  Space,
  Switch,
  Typography,
} from 'antd';
import {
  DEFAULT_CLIENT_LIMITS,
  PERMISSIONS,
  PLATFORM_MODULES,
  normalizeUsername,
  suggestUsernameFromEmail,
  validateUsernameFormat,
} from '@social-hub/shared';
import AppShell from '../../../components/AppShell';
import { useAuth } from '../../../context/AuthContext';
import { useSessionTab } from '../../../hooks/useSessionTab';
import { apiRequest, getCachedResponse } from '../../../services/apiClient';
import { CLIENT_ROLE_OPTIONS, MODULE_LABELS } from '../../../lib/permissions';
import { applyFieldErrors, notifyApiError, notifySuccess, notifyWarning } from '../../../lib/notify';
import { resolveErrorInfo } from '../../../lib/errorMessages';

import {
  ActionButton,
  AppButton,
  AppDropdown,
  AppForm,
  AppInput,
  AppSelect,
  AppTable,
  ClientQuotaFields,
  ExportDataButton,
  FormModal,
  IconActionButton,
  PageContainer,
  PageToolbar,
  PhoneNumberInput,
  SettingsTabs,
  StatusTag,
  validatePhoneValue,
} from '../../../components/shared';
const { Title, Text } = Typography;

const INDUSTRY_OPTIONS = [
  { value: 'Retail & E-Commerce', label: 'Retail & E-Commerce' },
  { value: 'Wedding & Event Studios', label: 'Wedding & Event Studios' },
  { value: 'Schools & Colleges', label: 'Schools & Colleges' },
  { value: 'Election & Civic Outreach', label: 'Election & Civic Outreach' },
  { value: 'Healthcare & Clinics', label: 'Healthcare & Clinics' },
  { value: 'Real Estate & Builders', label: 'Real Estate & Builders' },
  { value: 'NGOs & Community', label: 'NGOs & Community' },
  { value: 'Travel & Hospitality', label: 'Travel & Hospitality' },
  { value: 'Coaching & Training Institutes', label: 'Coaching & Training Institutes' },
  { value: 'Manufacturing & Local Services', label: 'Manufacturing & Local Services' },
  { value: 'Businesses (General)', label: 'Businesses (General)' },
  { value: 'Other (Custom)', label: 'Other (Custom)' },
];

/** Returns true when a stored value is not in the preset list (legacy or free-text custom). */
function isCustomIndustry(value) {
  if (!value) return false;
  return !INDUSTRY_OPTIONS.some((o) => o.value === value);
}


const ACTION_LABELS = {
  view: 'View',
  add: 'Add / Create',
  edit: 'Edit / Update',
  delete: 'Delete / Deactivate',
  import: 'Import Excel / CSV',
  export: 'Export Data',
  send: 'Send / Deliver',
};

const PERMISSION_GROUPS = Object.values(PERMISSIONS).reduce((acc, code) => {
  const [mod, action] = String(code).split(':');
  const existing = acc.find((g) => g.module === mod);
  const item = {
    code,
    label: `${ACTION_LABELS[action] || action}`,
  };
  if (existing) {
    existing.items.push(item);
  } else {
    acc.push({
      module: mod,
      title: MODULE_LABELS[mod] || mod,
      items: [item],
    });
  }
  return acc;
}, []);

export default function SuperAdminPage() {
  const { user, refreshClientsForSuperAdmin } = useAuth();
  const [clients, setClients] = useState([]);
  const [releases, setReleases] = useState([]);
  const [clientSearch, setClientSearch] = useState('');
  const [clientStatusFilter, setClientStatusFilter] = useState('all');
  const [clientIndustryFilter, setClientIndustryFilter] = useState('all');
  const [releaseSearch, setReleaseSearch] = useState('');
  const [releaseStatusFilter, setReleaseStatusFilter] = useState('all');
  const [releaseModuleFilter, setReleaseModuleFilter] = useState('all');
  const [activeTab, setActiveTab] = useSessionTab('superadmin_tab', 'clients', user?.id);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState(null);

  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [slugTouched, setSlugTouched] = useState(false);
  const [adminUsernameTouched, setAdminUsernameTouched] = useState(false);
  const [assignUsernameTouched, setAssignUsernameTouched] = useState(false);
  const [shopSlugPreview, setShopSlugPreview] = useState('');
  const [welcomeKit, setWelcomeKit] = useState(null);
  const [kitCopied, setKitCopied] = useState(false);
  const [editingClient, setEditingClient] = useState(null);
  const [modulesClient, setModulesClient] = useState(null);
  const [selectedModules, setSelectedModules] = useState([]);
  const [assignAdminClient, setAssignAdminClient] = useState(null);
  const [limitsModalClient, setLimitsModalClient] = useState(null);
  const [releaseModalOpen, setReleaseModalOpen] = useState(false);
  const [editingRelease, setEditingRelease] = useState(null);
  const [previewRelease, setPreviewRelease] = useState(null);
  const [releaseTargetType, setReleaseTargetType] = useState('all_clients');
  const [adminAccessClient, setAdminAccessClient] = useState(null);
  const [adminAccessUsers, setAdminAccessUsers] = useState([]);
  const [selectedAdminUserId, setSelectedAdminUserId] = useState(null);
  const [adminDeniedCodes, setAdminDeniedCodes] = useState([]);
  const [adminAccessLoading, setAdminAccessLoading] = useState(false);

  // Industry "Other (Custom)" reveal state
  const [createIndustryCustom, setCreateIndustryCustom] = useState(false);
  const [editIndustryCustom, setEditIndustryCustom] = useState(false);

  const [clientForm] = AppForm.useForm();
  const [editForm] = AppForm.useForm();
  const [assignForm] = AppForm.useForm();
  const [limitsForm] = AppForm.useForm();
  const [releaseForm] = AppForm.useForm();

  const loadClients = useCallback(async () => {
    if (!user || user.role !== 'super_admin') return;
    const cachedClients = getCachedResponse('/admin/clients', { auth: true, clientId: false, allowStale: true });
    const cachedReleases = getCachedResponse('/admin/releases', { auth: true, allowStale: true });
    if (cachedClients) {
      setClients(cachedClients.data?.data || []);
    }
    if (cachedReleases) {
      setReleases(cachedReleases.data?.data || []);
    }
    if (cachedClients && cachedReleases) {
      setLoading(false);
      if (!cachedClients.isStale && !cachedReleases.isStale) return;
    } else {
      setLoading(true);
    }
    try {
      const [list, relRes] = await Promise.all([
        refreshClientsForSuperAdmin(),
        apiRequest('/admin/releases', { auth: true, fresh: Boolean(cachedReleases?.isStale) }),
      ]);
      setClients(list);
      setReleases(relRes.data || []);
    } catch (err) {
      if (!cachedClients) notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, [user, refreshClientsForSuperAdmin]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadClients();
    });
    return () => {
      active = false;
    };
  }, [loadClients]);

  const loadAdminAccessOverrides = async (clientId, userId) => {
    setAdminAccessLoading(true);
    try {
      const res = await apiRequest(`/users/${userId}/permissions`, {
        auth: true,
        clientId,
        fresh: true,
      });
      const overrides = res.data?.overrides || {};
      setAdminDeniedCodes(
        Object.entries(overrides)
          .filter(([, effect]) => effect === 'deny')
          .map(([code]) => code)
      );
    } catch (err) {
      setModalError(resolveErrorInfo(err).message);
    } finally {
      setAdminAccessLoading(false);
    }
  };

  const openClientAdminAccessModal = async (clientRec) => {
    setModalError(null);
    setAdminAccessClient(clientRec);
    setAdminAccessUsers([]);
    setSelectedAdminUserId(null);
    setAdminDeniedCodes([]);
    setAdminAccessLoading(true);
    try {
      const usersRes = await apiRequest('/users', { auth: true, clientId: clientRec.id, fresh: true });
      const admins = (usersRes.data || []).filter((u) => u.user_type === 'client_admin');
      setAdminAccessUsers(admins);
      if (admins.length > 0) {
        const primary = admins.find((a) => a.is_active !== false) || admins[0];
        setSelectedAdminUserId(Number(primary.id));
        await loadAdminAccessOverrides(clientRec.id, primary.id);
      } else {
        setAdminAccessLoading(false);
      }
    } catch (err) {
      setModalError(resolveErrorInfo(err).message);
      setAdminAccessLoading(false);
    }
  };

  const handleSaveClientAdminAccess = async () => {
    if (!adminAccessClient || !selectedAdminUserId) return;
    setSubmitting(true);
    setModalError(null);
    try {
      const overrides = adminDeniedCodes.map((code) => ({ code, effect: 'deny' }));
      await apiRequest(`/users/${selectedAdminUserId}/permissions`, {
        method: 'PUT',
        auth: true,
        clientId: adminAccessClient.id,
        body: { overrides },
      });
      const targetUser = adminAccessUsers.find((u) => Number(u.id) === Number(selectedAdminUserId));
      notifySuccess('Access updated', `Updated Client Admin access for ${targetUser?.full_name || adminAccessClient.name}.`);
      setAdminAccessClient(null);
    } catch (err) {
      setModalError(resolveErrorInfo(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateClient = async (values) => {
    setModalError(null);
    setSubmitting(true);
    try {
      const industryValue =
        values.industry === 'Other (Custom)'
          ? (values.industryCustom || '').trim() || 'Other (Custom)'
          : values.industry;
      const res = await apiRequest('/admin/clients', {
        method: 'POST',
        auth: true,
        body: {
          clientCode: values.code.trim().toLowerCase(),
          name: values.name.trim(),
          industryType: industryValue,
          contactEmail: values.contactEmail?.trim() || undefined,
          contactPhone: values.contactPhone?.trim() || undefined,
          adminFullName: values.adminFullName?.trim() || undefined,
          adminEmail: values.adminEmail?.trim() || undefined,
          adminUsername: values.adminUsername?.trim() ? normalizeUsername(values.adminUsername) : undefined,
          adminPassword: values.adminPassword || undefined,
          enabledModules: values.enabledModules,
          limits: {
            maxUsers: Number(values.maxUsers ?? DEFAULT_CLIENT_LIMITS.maxUsers),
            maxDevicesPerUser: Number(values.maxDevicesPerUser ?? DEFAULT_CLIENT_LIMITS.maxDevicesPerUser),
            maxWhatsappAccounts: Number(values.maxWhatsappAccounts ?? DEFAULT_CLIENT_LIMITS.maxWhatsappAccounts),
            maxMonthlyMessages: Number(values.maxMonthlyMessages ?? DEFAULT_CLIENT_LIMITS.maxMonthlyMessages),
            maxMonthlyPdfs: Number(values.maxMonthlyPdfs ?? DEFAULT_CLIENT_LIMITS.maxMonthlyPdfs),
            maxStorageMb: Number(values.maxStorageMb ?? DEFAULT_CLIENT_LIMITS.maxStorageMb),
          },
        },
      });
      notifySuccess('Workspace created', `Created client workspace "${values.name.trim()}".`);
      clientForm.resetFields();
      setSlugTouched(false);
      setAdminUsernameTouched(false);
      setShopSlugPreview('');
      setClientModalOpen(false);
      setCreateIndustryCustom(false);
      setKitCopied(false);
      setWelcomeKit(res.data || null);
      await loadClients();
    } catch (err) {
      applyFieldErrors(clientForm, err, { slug: 'code', clientCode: 'code', username: 'adminUsername' });
      setModalError(resolveErrorInfo(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditClient = async (values) => {
    if (!editingClient) return;
    setModalError(null);
    setSubmitting(true);
    try {
      const industryValue =
        values.industryType === 'Other (Custom)'
          ? (values.industryTypeCustom || '').trim() || 'Other (Custom)'
          : values.industryType?.trim() || '';
      await apiRequest(`/admin/clients/${editingClient.id}`, {
        method: 'PUT',
        auth: true,
        body: {
          name: values.name.trim(),
          industryType: industryValue,
          contactEmail: values.contactEmail?.trim() || '',
          contactPhone: values.contactPhone?.trim() || '',
        },
      });
      setEditingClient(null);
      setEditIndustryCustom(false);
      notifySuccess('Client updated', 'Client details updated.');
      await loadClients();
    } catch (err) {
      applyFieldErrors(editForm, err);
      setModalError(resolveErrorInfo(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (record, checked) => {
    try {
      await apiRequest(`/admin/clients/${record.id}/status`, {
        method: 'PATCH',
        auth: true,
        body: { status: checked ? 'active' : 'suspended' },
      });
      if (checked) {
        notifySuccess('Workspace activated', `${record.name} is now active.`);
      } else {
        notifyWarning('Workspace suspended', `${record.name} is now suspended.`);
      }
      await loadClients();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleSaveModules = async () => {
    if (!modulesClient) return;
    setModalError(null);
    setSubmitting(true);
    try {
      await apiRequest(`/admin/clients/${modulesClient.id}/modules`, {
        method: 'PUT',
        auth: true,
        body: { enabledModules: selectedModules },
      });
      setModulesClient(null);
      notifySuccess('Modules updated', `Updated enabled modules for ${modulesClient.name}.`);
      await loadClients();
    } catch (err) {
      setModalError(resolveErrorInfo(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignAdmin = async (values) => {
    if (!assignAdminClient) return;
    setModalError(null);
    setSubmitting(true);
    try {
      await apiRequest(`/admin/clients/${assignAdminClient.id}/assign-admin`, {
        method: 'POST',
        auth: true,
        body: {
          fullName: values.fullName.trim(),
          email: values.email.trim(),
          username: normalizeUsername(values.username || ''),
          password: values.password,
        },
      });
      assignForm.resetFields();
      setAssignUsernameTouched(false);
      setAssignAdminClient(null);
      notifySuccess('Admin assigned', `Assigned Client Admin to ${assignAdminClient.name}.`);
      await loadClients();
    } catch (err) {
      applyFieldErrors(assignForm, err);
      setModalError(resolveErrorInfo(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveLimits = async (values) => {
    if (!limitsModalClient) return;
    setModalError(null);
    setSubmitting(true);
    try {
      await apiRequest(`/admin/clients/${limitsModalClient.id}/limits`, {
        method: 'PUT',
        auth: true,
        body: values,
      });
      setLimitsModalClient(null);
      notifySuccess('Limits updated', `Updated limits for ${limitsModalClient.name}.`);
      await loadClients();
    } catch (err) {
      applyFieldErrors(limitsForm, err);
      setModalError(resolveErrorInfo(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const openEditReleaseModal = (rel) => {
    setModalError(null);
    setEditingRelease(rel);
    const tType = rel.targets?.[0]?.targetType || 'all_clients';
    setReleaseTargetType(tType);
    releaseForm.setFieldsValue({
      version: rel.version,
      title: rel.title,
      status: rel.status === 'unpublished' ? 'draft' : rel.status,
      moduleKey: rel.module_key || undefined,
      targetType: tType,
      targetClientIds: (rel.targets || []).filter((t) => t.clientId).map((t) => Number(t.clientId)),
      targetRoleNames: (rel.targets || []).filter((t) => t.roleName).map((t) => t.roleName),
      notesMarkdown: rel.notes_markdown || (Array.isArray(rel.highlights) ? rel.highlights.join('\n') : ''),
    });
    setReleaseModalOpen(true);
  };

  const handleSaveRelease = async (values) => {
    setModalError(null);
    setSubmitting(true);
    const body = {
      version: values.version.trim(),
      title: values.title.trim(),
      notesMarkdown: values.notesMarkdown,
      highlights: values.notesMarkdown.split('\n').map((s) => s.trim()).filter(Boolean),
      moduleKey: values.moduleKey || null,
      targetType: values.targetType,
      targetClientIds: values.targetClientIds || [],
      targetRoleNames: values.targetRoleNames || [],
      status: values.status || 'published',
    };
    try {
      if (editingRelease) {
        await apiRequest(`/admin/releases/${editingRelease.id}`, {
          method: 'PUT',
          auth: true,
          body,
        });
        notifySuccess('Release updated', `Updated release v${body.version}.`);
      } else {
        await apiRequest('/admin/releases', {
          method: 'POST',
          auth: true,
          body,
        });
        notifySuccess('Release saved', `${values.status === 'draft' ? 'Saved draft' : 'Published'} release v${body.version}.`);
      }
      releaseForm.resetFields();
      setEditingRelease(null);
      setReleaseTargetType('all_clients');
      setReleaseModalOpen(false);
      await loadClients();
    } catch (err) {
      setModalError(resolveErrorInfo(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleReleaseStatus = async (rel) => {
    const nextStatus = rel.status === 'published' ? 'unpublished' : 'published';
    try {
      await apiRequest(`/admin/releases/${rel.id}/status`, {
        method: 'PATCH',
        auth: true,
        body: { status: nextStatus },
      });
      if (nextStatus === 'published') {
        notifySuccess('Release published', `Release v${rel.version} is now published.`);
      } else {
        notifyWarning('Release unpublished', `Release v${rel.version} is now unpublished.`);
      }
      await loadClients();
    } catch (err) {
      notifyApiError(err);
    }
  };

  return (
    <AppShell>
      <PageContainer scrollMode="table">
        {user?.role !== 'super_admin' && (
          <Alert
            type="warning"
            showIcon
            message="Super Admin Sign-In Required"
            action={
              <Link href="/admin/login">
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
                  <IconActionButton
                    icon={<RocketOutlined style={{ color: 'var(--neu-warning)' }} />}
                    title="Publish Release"
                    description="Create and publish a release note or announcement to workspaces."
                    disabled={user?.role !== 'super_admin'}
                    onClick={() => {
                      setModalError(null);
                      setEditingRelease(null);
                      releaseForm.resetFields();
                      releaseForm.setFieldsValue({
                        targetType: 'all_clients',
                        status: 'published',
                        targetClientIds: [],
                        targetRoleNames: [],
                      });
                      setReleaseTargetType('all_clients');
                      setReleaseModalOpen(true);
                    }}
                  />
                  <IconActionButton
                    variant="primary"
                    icon={<PlusOutlined />}
                    title="Create Client"
                    description="Provision a new client organization workspace with limits and modules."
                    disabled={user?.role !== 'super_admin'}
                    onClick={() => {
                      setModalError(null);
                      setClientModalOpen(true);
                    }}
                  />
                </Space>
              ),
            }}
            items={[
              {
                key: 'clients',
                label: `Organizations (${clients.length})`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Space wrap size={8}>
                      <AppInput
                        allowClear
                        prefix={<SearchOutlined />}
                        placeholder="Search organization, slug, or industry..."
                        value={clientSearch}
                        onChange={(e) => setClientSearch(e.target.value)}
                        style={{ width: 280 }}
                      />
                      <AppSelect
                        value={clientIndustryFilter}
                        onChange={setClientIndustryFilter}
                        style={{ width: 185 }}
                        options={[
                          { label: 'All Industries', value: 'all' },
                          ...Array.from(new Set(clients.map((c) => c.industry_type || 'General'))).map((ind) => ({
                            label: ind,
                            value: ind,
                          })),
                        ]}
                      />
                      <AppSelect
                        value={clientStatusFilter}
                        onChange={setClientStatusFilter}
                        style={{ width: 155 }}
                        options={[
                          { label: 'All Statuses', value: 'all' },
                          { label: 'Active', value: 'active' },
                          { label: 'Suspended', value: 'suspended' },
                        ]}
                      />
                      <ExportDataButton
                        filename="organizations"
                        title="Organizations"
                        subtitle="Super Admin Workspaces Export"
                        columns={[
                          { key: 'name', header: 'Shop Name' },
                          { key: 'client_code', header: 'Slug' },
                          { key: 'industry_type', header: 'Industry' },
                          { key: 'status', header: 'Status' },
                          { key: 'contact_email', header: 'Contact Email' },
                          { key: 'contact_phone', header: 'Contact Phone' },
                        ]}
                        rows={clients.map((c) => ({
                          name: c.name,
                          client_code: c.client_code,
                          industry_type: c.industry_type || 'General',
                          status: c.is_active ? 'active' : 'suspended',
                          contact_email: c.contact_email || '',
                          contact_phone: c.contact_phone || '',
                        }))}
                      />
                    </Space>
                      <AppTable
                        tableId="superadmin-clients"
                        size="small"
                        rowKey="id"
                        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                        dataSource={clients.filter((c) => {
                          const q = clientSearch.trim().toLowerCase();
                          if (q) {
                            const hay = `${c.name || ''} ${c.slug || ''} ${c.client_code || ''} ${c.industry_type || ''}`.toLowerCase();
                            if (!hay.includes(q)) return false;
                          }
                          if (clientIndustryFilter !== 'all' && (c.industry_type || 'General') !== clientIndustryFilter) return false;
                          const isActive = c.is_active !== false && c.status !== 'suspended';
                          if (clientStatusFilter === 'active' && !isActive) return false;
                          if (clientStatusFilter === 'suspended' && isActive) return false;
                          return true;
                        })}
                      columns={[
                        {
                          title: 'Organization',
                          dataIndex: 'name',
                          render: (name, rec) => (
                            <div>
                              <Text strong>{name}</Text>
                              <div style={{ fontSize: 12, color: 'var(--neu-muted)' }}>
                                {rec.client_code} · {rec.industry_type || 'General'} ·{' '}
                                <a
                                  href={`/shop/${rec.client_code}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ color: 'var(--neu-accent)' }}
                                >
                                  /shop/{rec.client_code}
                                </a>
                              </div>
                            </div>
                          ),
                        },
                        { title: 'Users', dataIndex: 'user_count' },
                        { title: 'Contacts', dataIndex: 'contact_count' },
                        { title: 'PDFs', dataIndex: 'generated_pdf_count' },
                        {
                          title: 'Active',
                          dataIndex: 'status',
                          sorter: false,
                          render: (s, rec) => (
                            <Switch
                              size="small"
                              aria-label={`Toggle client ${rec.name} active`}
                              checked={s === 'active'}
                              onChange={(checked) => handleToggleStatus(rec, checked)}
                            />
                          ),
                        },
                        {
                          title: 'Actions',
                          render: (_, rec) => (
                            <AppDropdown
                              menu={{
                                items: [
                                  {
                                    key: 'edit',
                                    icon: <EditOutlined />,
                                    label: 'Edit Organization',
                                    onClick: () => {
                                      const storedIndustry = rec.industry_type || '';
                                      const isCustom = isCustomIndustry(storedIndustry);
                                      setEditIndustryCustom(isCustom);
                                      setEditingClient(rec);
                                      editForm.setFieldsValue({
                                        name: rec.name || '',
                                        industryType: isCustom ? 'Other (Custom)' : storedIndustry,
                                        industryTypeCustom: isCustom ? storedIndustry : '',
                                        contactEmail: rec.contact_email || '',
                                        contactPhone: rec.contact_phone || '',
                                      });
                                    },
                                  },
                                  {
                                    key: 'modules',
                                    icon: <AppstoreOutlined />,
                                    label: 'Enable / Disable Modules',
                                    onClick: () => {
                                      setModulesClient(rec);
                                      setSelectedModules(rec.enabled_modules || []);
                                    },
                                  },
                                  {
                                    key: 'admin',
                                    icon: <UserAddOutlined />,
                                    label: 'Assign Client Admin',
                                    onClick: () => setAssignAdminClient(rec),
                                  },
                                  {
                                    key: 'client-admin-access',
                                    icon: <SafetyCertificateOutlined />,
                                    label: 'Client Admin Access',
                                    onClick: () => openClientAdminAccessModal(rec),
                                  },
                                  {
                                    key: 'dynamic-fields',
                                    icon: <FormOutlined />,
                                    label: <Link href={`/dynamic-fields?clientId=${rec.id}`}>Dynamic Fields</Link>,
                                  },
                                  {
                                    key: 'limits',
                                    label: 'Usage Quotas',
                                    onClick: () => {
                                      setLimitsModalClient(rec);
                                      limitsForm.setFieldsValue({
                                        maxUsers: rec.max_users ?? DEFAULT_CLIENT_LIMITS.maxUsers,
                                        maxDevicesPerUser: rec.max_devices_per_user ?? DEFAULT_CLIENT_LIMITS.maxDevicesPerUser,
                                        maxWhatsappAccounts: rec.max_whatsapp_accounts ?? DEFAULT_CLIENT_LIMITS.maxWhatsappAccounts,
                                        maxMonthlyMessages: rec.max_monthly_messages ?? DEFAULT_CLIENT_LIMITS.maxMonthlyMessages,
                                        maxMonthlyPdfs: rec.max_monthly_pdfs ?? DEFAULT_CLIENT_LIMITS.maxMonthlyPdfs,
                                        maxStorageMb: rec.max_storage_mb ?? DEFAULT_CLIENT_LIMITS.maxStorageMb,
                                      });
                                    },
                                  },
                                ],
                              }}
                            >
                              <AppButton size="small" aria-label={`Manage ${rec.name}`}>
                                Manage ▾
                              </AppButton>
                            </AppDropdown>
                          ),
                        },
                      ]}
                    />
                  </Space>
                ),
              },
              {
                key: 'releases',
                label: `Release Notes (${releases.length})`,
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Space wrap size={8}>
                      <AppInput
                        allowClear
                        prefix={<SearchOutlined />}
                        placeholder="Search version, title, or module..."
                        value={releaseSearch}
                        onChange={(e) => setReleaseSearch(e.target.value)}
                        style={{ width: 260 }}
                      />
                      <AppSelect
                        value={releaseModuleFilter}
                        onChange={setReleaseModuleFilter}
                        style={{ width: 185 }}
                        options={[
                          { label: 'All Modules', value: 'all' },
                          ...Array.from(new Set(releases.map((r) => r.module_key).filter(Boolean))).map((m) => ({
                            label: MODULE_LABELS[m] || m.replace(/_/g, ' ').toUpperCase(),
                            value: m,
                          })),
                        ]}
                      />
                      <AppSelect
                        value={releaseStatusFilter}
                        onChange={setReleaseStatusFilter}
                        style={{ width: 165 }}
                        options={[
                          { label: 'All Statuses', value: 'all' },
                          { label: 'Published', value: 'published' },
                          { label: 'Draft', value: 'draft' },
                          { label: 'Unpublished', value: 'unpublished' },
                        ]}
                      />
                    </Space>
                      <AppTable
                        tableId="superadmin-releases"
                        size="small"
                        rowKey="id"
                        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                        dataSource={releases.filter((r) => {
                          const q = releaseSearch.trim().toLowerCase();
                          if (q) {
                            const hay = `${r.version || ''} ${r.title || ''} ${r.module_key || ''}`.toLowerCase();
                            if (!hay.includes(q)) return false;
                          }
                          if (releaseModuleFilter !== 'all' && r.module_key !== releaseModuleFilter) return false;
                          if (releaseStatusFilter !== 'all' && String(r.status || 'draft').toLowerCase() !== releaseStatusFilter) return false;
                          return true;
                        })}
                      columns={[
                        { title: 'Version', dataIndex: 'version', render: (v) => <StatusTag tone="accent" label={`v${v}`} /> },
                        { title: 'Title', dataIndex: 'title' },
                        { title: 'Module', dataIndex: 'module_key', render: (m) => m || 'All' },
                        {
                          title: 'Targets',
                          dataIndex: 'targets',
                          render: (ts) => (ts || []).map((t, idx) => <StatusTag key={idx} tone="accent" label={t.targetType} />),
                        },
                        { title: 'Views', dataIndex: 'view_count' },
                        {
                          title: 'Published',
                          dataIndex: 'status',
                          sorter: false,
                          render: (s, rec) => (
                            <Space>
                              <Switch
                                size="small"
                                aria-label={`Toggle release v${rec.version} published`}
                                checked={s === 'published'}
                                onChange={() => toggleReleaseStatus(rec)}
                              />
                              <AppButton
                                size="small"
                                icon={<EditOutlined />}
                                aria-label={`Edit release v${rec.version}`}
                                onClick={() => openEditReleaseModal(rec)}
                              />
                              <AppButton
                                size="small"
                                icon={<EyeOutlined />}
                                aria-label={`Preview release v${rec.version}`}
                                onClick={() => setPreviewRelease(rec)}
                              />
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Space>
                ),
              },
            ]}
          />
      </PageContainer>

      {/* Create Client */}
      <FormModal
        open={clientModalOpen}
        width={680}
        confirmLoading={submitting}
        onCancel={() => {
          setClientModalOpen(false);
          setSlugTouched(false);
          setShopSlugPreview('');
          setCreateIndustryCustom(false);
          setModalError(null);
        }}
        onOk={() => clientForm.submit()}
        okText="Create Shop"
        title="Create Shop (1-Step Provisioning)"
        styles={{ body: { maxHeight: '72vh', overflowY: 'auto', paddingRight: 4 } }}
      >
        {modalError && <Alert type="error" showIcon message={modalError} style={{ marginBottom: 12 }} />}
        <AppForm
          form={clientForm}
          layout="vertical"
          onFinish={handleCreateClient}
          onValuesChange={(changed) => {
            if ('code' in changed) {
              setShopSlugPreview(String(changed.code || '').toLowerCase());
            } else if ('name' in changed && !slugTouched) {
              const autoSlug = String(changed.name || '')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '')
                .slice(0, 40);
              setShopSlugPreview(autoSlug);
              setTimeout(() => {
                clientForm.setFieldsValue({ code: autoSlug });
              }, 0);
            }
          }}
          initialValues={{
            industry: 'Businesses',
            ...DEFAULT_CLIENT_LIMITS,
            enabledModules: PLATFORM_MODULES.map((m) => m.key),
          }}
        >
          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <AppForm.Item label="Shop Name" name="name" rules={[{ required: true, whitespace: true, message: 'Enter shop name' }]}>
                <AppInput placeholder="e.g. Royal Celebrations" />
              </AppForm.Item>
            </Col>
            <Col xs={24} sm={12}>
              <AppForm.Item
                label="Shop Slug (subdomain)"
                name="code"
                rules={[
                  { required: true, message: 'Enter a unique shop slug' },
                  { pattern: /^[a-z0-9][a-z0-9-]{2,40}$/, message: '3–41 lowercase letters, numbers, or hyphens' },
                ]}
              >
                <AppInput
                  placeholder="e.g. royalcelebrations"
                  onChange={() => setSlugTouched(true)}
                />
              </AppForm.Item>
            </Col>
          </Row>

          {shopSlugPreview && (
            <div className="inset" style={{ marginBottom: 14, padding: '8px 12px', fontSize: 12.5 }}>
              <div>
                <Text type="secondary">Shop URL: </Text>
                <Text strong>
                  {typeof window !== 'undefined'
                    ? `${window.location.origin}/shop/${shopSlugPreview}`
                    : `/shop/${shopSlugPreview}`}
                </Text>
              </div>
              {typeof window !== 'undefined' &&
                (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && (
                  <div style={{ marginTop: 4 }}>
                    <Text type="secondary">Local Subdomain URL: </Text>
                    <Text code>
                      {`${window.location.protocol}//${shopSlugPreview}.localhost${window.location.port ? `:${window.location.port}` : ''}/login`}
                    </Text>
                  </div>
                )}
            </div>
          )}

          <Row gutter={12}>
            <Col xs={24} sm={8}>
              <AppForm.Item label="Industry" name="industry">
                <AppSelect
                  options={INDUSTRY_OPTIONS}
                  onChange={(val) => setCreateIndustryCustom(val === 'Other (Custom)')}
                />
              </AppForm.Item>
              {createIndustryCustom && (
                <AppForm.Item
                  name="industryCustom"
                  rules={[{ required: true, whitespace: true, message: 'Enter custom industry name' }]}
                  style={{ marginTop: -16 }}
                >
                  <AppInput placeholder="Enter custom industry name" maxLength={100} autoComplete="off" />
                </AppForm.Item>
              )}
            </Col>
            <Col xs={24} sm={8}>
              <AppForm.Item label="Contact Email" name="contactEmail" rules={[{ type: 'email', message: 'Valid email required' }]}>
                <AppInput placeholder="Optional" autoComplete="off" />
              </AppForm.Item>
            </Col>
            <Col xs={24} sm={8}>
              <AppForm.Item
                label="Contact Phone"
                name="contactPhone"
                rules={[{ validator: (_, val) => validatePhoneValue(val, { required: false }) }]}
              >
                <PhoneNumberInput placeholder="Optional" />
              </AppForm.Item>
            </Col>
          </Row>

          <AppForm.Item label="Services to Enable" name="enabledModules">
            <Checkbox.Group style={{ width: '100%' }}>
              <Row gutter={[8, 6]}>
                {PLATFORM_MODULES.map((m) => (
                  <Col xs={12} sm={8} key={m.key}>
                    <Checkbox value={m.key}>{m.label}</Checkbox>
                  </Col>
                ))}
              </Row>
            </Checkbox.Group>
          </AppForm.Item>

          <Row gutter={10}>
            <Col xs={24} sm={12}>
              <AppForm.Item label="Client Admin Name" name="adminFullName">
                <AppInput placeholder="e.g. Aarav Mehta" />
              </AppForm.Item>
            </Col>
            <Col xs={24} sm={12}>
              <AppForm.Item label="Client Admin Email" name="adminEmail" rules={[{ type: 'email', message: 'Valid email required' }]}>
                <AppInput
                  placeholder="owner@shop.com"
                  autoComplete="new-password"
                  onChange={(e) => {
                    if (!adminUsernameTouched) {
                      clientForm.setFieldValue('adminUsername', suggestUsernameFromEmail(e.target.value || ''));
                    }
                  }}
                />
              </AppForm.Item>
            </Col>
            <Col xs={24} sm={12}>
              <AppForm.Item
                label="Client Admin Username"
                name="adminUsername"
                validateFirst
                rules={[
                  {
                    validator: (_, val) => {
                      const hasEmail = Boolean(clientForm.getFieldValue('adminEmail')?.trim());
                      if (!val || !String(val).trim()) {
                        return hasEmail ? Promise.reject(new Error('Username is required when creating an admin')) : Promise.resolve();
                      }
                      const err = validateUsernameFormat(val);
                      return err ? Promise.reject(new Error(err)) : Promise.resolve();
                    },
                  },
                ]}
              >
                <AppInput
                  placeholder="e.g. aarav.mehta"
                  autoComplete="off"
                  onChange={() => setAdminUsernameTouched(true)}
                />
              </AppForm.Item>
            </Col>
            <Col xs={24} sm={12}>
              <AppForm.Item label="Password" name="adminPassword" rules={[{ min: 6, message: 'Min 6 characters' }]}>
                <AppInput.Password placeholder="Auto-generated if blank" autoComplete="new-password" />
              </AppForm.Item>
            </Col>
          </Row>

          <div className="inset" style={{ marginTop: 4, padding: '12px 14px 2px', borderRadius: 'var(--neu-radius-sm)' }}>
            <Text strong style={{ display: 'block', marginBottom: 10, fontSize: 13.5, color: 'var(--neu-heading)' }}>
              Quotas &amp; Limits
            </Text>
            <ClientQuotaFields />
          </div>
        </AppForm>
      </FormModal>

      {/* Welcome Kit Modal */}
      <FormModal
        open={Boolean(welcomeKit)}
        width={560}
        onCancel={() => setWelcomeKit(null)}
        title={welcomeKit ? `Shop Ready — ${welcomeKit.name}` : 'Welcome Kit'}
        footer={[
          <AppButton
            key="copy"
            type="primary"
            icon={kitCopied ? <CheckOutlined /> : <CopyOutlined />}
            onClick={() => {
              if (!welcomeKit) return;
              const primaryUrl = welcomeKit.shopUrls?.pathUrl || welcomeKit.shopUrls?.subdomainUrl || '';
              const secondaryUrl = welcomeKit.shopUrls?.subdomainUrl || '';
              const lines = [
                `Welcome to ${welcomeKit.name}!`,
                `Shop URL: ${primaryUrl}`,
                ...(secondaryUrl && secondaryUrl !== primaryUrl ? [`Subdomain URL: ${secondaryUrl}`] : []),
                `Workspace Slug: ${welcomeKit.client_code}`,
                ...(welcomeKit.initialAdmin
                  ? [
                      `Admin Email: ${welcomeKit.initialAdmin.email}`,
                      ...(welcomeKit.initialAdmin.username ? [`Admin Username: ${welcomeKit.initialAdmin.username}`] : []),
                      `Password: ${welcomeKit.initialAdmin.temporaryPassword}`,
                    ]
                  : []),
              ];
              navigator.clipboard?.writeText(lines.join('\n')).then(() => setKitCopied(true)).catch(() => {});
            }}
          >
            {kitCopied ? 'Copied!' : 'Copy Welcome Kit'}
          </AppButton>,
          <AppButton key="close" onClick={() => setWelcomeKit(null)}>
            Done
          </AppButton>,
        ]}
      >
        {welcomeKit && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert type="success" showIcon message="Workspace provisioned and ready for your client." />
            <div className="inset" style={{ padding: '12px 14px' }}>
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <div>
                  <Text type="secondary">Shop URL: </Text>
                  <Text strong copyable>
                    {welcomeKit.shopUrls?.pathUrl || welcomeKit.shopUrls?.subdomainUrl}
                  </Text>
                </div>
                {welcomeKit.shopUrls?.subdomainUrl &&
                  welcomeKit.shopUrls?.pathUrl &&
                  welcomeKit.shopUrls.subdomainUrl !== welcomeKit.shopUrls.pathUrl && (
                    <div>
                      <Text type="secondary">Subdomain URL: </Text>
                      <Text code copyable>{welcomeKit.shopUrls.subdomainUrl}</Text>
                    </div>
                  )}
                <div><Text type="secondary">Workspace Slug: </Text><Text code>{welcomeKit.client_code}</Text></div>
                {welcomeKit.initialAdmin && (
                  <>
                    <div><Text type="secondary">Admin Email: </Text><Text strong copyable>{welcomeKit.initialAdmin.email}</Text></div>
                    {welcomeKit.initialAdmin.username && (
                      <div><Text type="secondary">Admin Username: </Text><Text code copyable>{welcomeKit.initialAdmin.username}</Text></div>
                    )}
                    <div><Text type="secondary">Password: </Text><Text code copyable>{welcomeKit.initialAdmin.temporaryPassword}</Text></div>
                  </>
                )}
              </Space>
            </div>
          </Space>
        )}
      </FormModal>

      {/* Edit Client */}
      <FormModal
        open={Boolean(editingClient)}
        confirmLoading={submitting}
        onCancel={() => {
          setEditingClient(null);
          setEditIndustryCustom(false);
          setModalError(null);
        }}
        onOk={() => editForm.submit()}
        title="Edit Client Details"
      >
        {modalError && <Alert type="error" showIcon message={modalError} style={{ marginBottom: 12 }} />}
        <AppForm form={editForm} layout="vertical" onFinish={handleEditClient}>
          <AppForm.Item label="Organization Name" name="name" rules={[{ required: true, whitespace: true, message: 'Organization name required' }]}><AppInput /></AppForm.Item>
          <AppForm.Item label="Industry" name="industryType">
            <AppSelect
              options={INDUSTRY_OPTIONS}
              onChange={(val) => setEditIndustryCustom(val === 'Other (Custom)')}
            />
          </AppForm.Item>
          {editIndustryCustom && (
            <AppForm.Item
              name="industryTypeCustom"
              rules={[{ required: true, whitespace: true, message: 'Enter custom industry name' }]}
              style={{ marginTop: -16 }}
            >
              <AppInput placeholder="Enter custom industry name" maxLength={100} autoComplete="off" />
            </AppForm.Item>
          )}
          <AppForm.Item label="Contact Email" name="contactEmail" rules={[{ type: 'email', message: 'Valid email required' }]}><AppInput /></AppForm.Item>
          <AppForm.Item
            label="Contact Phone"
            name="contactPhone"
            rules={[{ validator: (_, val) => validatePhoneValue(val, { required: false }) }]}
          >
            <PhoneNumberInput placeholder="Optional" />
          </AppForm.Item>
        </AppForm>
      </FormModal>

      {/* Toggle Modules */}
      <FormModal
        open={Boolean(modulesClient)}
        confirmLoading={submitting}
        onCancel={() => {
          setModulesClient(null);
          setModalError(null);
        }}
        onOk={handleSaveModules}
        title={modulesClient ? `Enabled Modules: ${modulesClient.name}` : 'Modules'}
      >
        {modalError && <Alert type="error" showIcon message={modalError} style={{ marginBottom: 12 }} />}
        <Checkbox.Group
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          value={selectedModules}
          onChange={(vals) => setSelectedModules(vals)}
        >
          {PLATFORM_MODULES.map((m) => (
            <Checkbox key={m.key} value={m.key}>
              {m.label} (<Text code>{m.key}</Text>)
            </Checkbox>
          ))}
        </Checkbox.Group>
      </FormModal>

      {/* Assign Client Admin */}
      <FormModal
        open={Boolean(assignAdminClient)}
        confirmLoading={submitting}
        onCancel={() => {
          setAssignAdminClient(null);
          setAssignUsernameTouched(false);
          setModalError(null);
          assignForm.resetFields();
        }}
        onOk={() => assignForm.submit()}
        title={assignAdminClient ? `Assign Client Admin: ${assignAdminClient.name}` : 'Assign Admin'}
      >
        {modalError && <Alert type="error" showIcon message={modalError} style={{ marginBottom: 12 }} />}
        <AppForm form={assignForm} layout="vertical" onFinish={handleAssignAdmin}>
          <AppForm.Item label="Full Name" name="fullName" rules={[{ required: true, whitespace: true }]}><AppInput /></AppForm.Item>
          <AppForm.Item label="Email" name="email" rules={[{ required: true, type: 'email' }]}>
            <AppInput
              onChange={(e) => {
                if (!assignUsernameTouched) {
                  assignForm.setFieldValue('username', suggestUsernameFromEmail(e.target.value || ''));
                }
              }}
            />
          </AppForm.Item>
          <AppForm.Item
            label="Username"
            name="username"
            validateFirst
            rules={[
              { required: true, whitespace: true, message: 'Please enter a username' },
              {
                validator: (_, val) => {
                  if (!val || !String(val).trim()) return Promise.resolve();
                  const err = validateUsernameFormat(val);
                  return err ? Promise.reject(new Error(err)) : Promise.resolve();
                },
              },
            ]}
          >
            <AppInput placeholder="e.g. aarav.mehta" onChange={() => setAssignUsernameTouched(true)} />
          </AppForm.Item>
          <AppForm.Item label="Password" name="password" rules={[{ required: true, min: 6 }]}><AppInput.Password /></AppForm.Item>
        </AppForm>
      </FormModal>

      {/* Edit Quotas */}
      <FormModal
        open={Boolean(limitsModalClient)}
        confirmLoading={submitting}
        onCancel={() => {
          setLimitsModalClient(null);
          setModalError(null);
        }}
        onOk={() => limitsForm.submit()}
        title={limitsModalClient ? `Edit Quotas: ${limitsModalClient.name}` : 'Edit Quotas'}
      >
        {modalError && <Alert type="error" showIcon message={modalError} style={{ marginBottom: 12 }} />}
        <AppForm form={limitsForm} layout="vertical" onFinish={handleSaveLimits}>
          <ClientQuotaFields />
        </AppForm>
      </FormModal>

      {/* Publish / Edit Release */}
      <FormModal
        open={releaseModalOpen}
        confirmLoading={submitting}
        onCancel={() => {
          setReleaseModalOpen(false);
          setEditingRelease(null);
          setModalError(null);
        }}
        onOk={() => releaseForm.submit()}
        title={editingRelease ? `Edit Release — v${editingRelease.version}` : "Create What's New Release"}
      >
        {modalError && <Alert type="error" showIcon message={modalError} style={{ marginBottom: 12 }} />}
        <AppForm form={releaseForm} layout="vertical" onFinish={handleSaveRelease} initialValues={{ targetType: 'all_clients', status: 'published' }}>
          <Row gutter={10}>
            <Col span={8}><AppForm.Item label="Semantic Version" name="version" rules={[{ required: true }]}><AppInput placeholder="e.g. 1.4.0" /></AppForm.Item></Col>
            <Col span={8}>
              <AppForm.Item label="Status" name="status">
                <AppSelect options={[
                  { value: 'published', label: 'Publish Now' },
                  { value: 'draft', label: 'Save as Draft' },
                ]} />
              </AppForm.Item>
            </Col>
            <Col span={8}>
              <AppForm.Item label="Related Module" name="moduleKey">
                <AppSelect allowClear showSearch optionFilterProp="label" options={PLATFORM_MODULES.map((m) => ({ value: m.key, label: m.label }))} />
              </AppForm.Item>
            </Col>
          </Row>
          <AppForm.Item label="Title" name="title" rules={[{ required: true }]}><AppInput /></AppForm.Item>
          <AppForm.Item label="Target Audience" name="targetType">
            <AppSelect
              onChange={(v) => setReleaseTargetType(v)}
              options={[
                { value: 'all_clients', label: 'All Clients' },
                { value: 'client', label: 'Specific Clients' },
                { value: 'role', label: 'Specific Role' },
              ]}
            />
          </AppForm.Item>
          {releaseTargetType === 'client' && (
            <AppForm.Item label="Select Clients" name="targetClientIds" rules={[{ required: true }]}>
              <AppSelect mode="multiple" showSearch optionFilterProp="label" options={clients.map((c) => ({ value: Number(c.id), label: c.name }))} />
            </AppForm.Item>
          )}
          {releaseTargetType === 'role' && (
            <AppForm.Item label="Select Roles" name="targetRoleNames" rules={[{ required: true }]}>
              <AppSelect mode="multiple" options={CLIENT_ROLE_OPTIONS} />
            </AppForm.Item>
          )}
          <AppForm.Item label="Highlights (one bullet per line)" name="notesMarkdown" rules={[{ required: true }]}>
            <AppInput.TextArea rows={3} />
          </AppForm.Item>
        </AppForm>
      </FormModal>

      <FormModal
        open={Boolean(adminAccessClient)}
        width={760}
        confirmLoading={submitting}
        onCancel={() => setAdminAccessClient(null)}
        onOk={handleSaveClientAdminAccess}
        okButtonProps={{ disabled: !selectedAdminUserId || adminAccessLoading }}
        okText="Save Access"
        title={adminAccessClient ? `Client Admin Access — ${adminAccessClient.name}` : 'Client Admin Access'}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {modalError && <Alert type="error" showIcon message={modalError} />}
          {adminAccessLoading ? (
            <div style={{ padding: 24, textAlign: 'center' }}>Loading Client Admin permissions...</div>
          ) : adminAccessUsers.length === 0 ? (
            <Alert
              type="warning"
              showIcon
              message="No Client Admin assigned"
              description="Assign a Client Admin to this organization first before restricting their page or action permissions."
            />
          ) : (
            <>
              <div
                className="inset"
                style={{
                  padding: '12px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {adminAccessUsers.length > 1 ? (
                    <AppSelect
                      style={{ minWidth: 260 }}
                      value={selectedAdminUserId}
                      onChange={(uid) => {
                        setSelectedAdminUserId(uid);
                        loadAdminAccessOverrides(adminAccessClient.id, uid);
                      }}
                      options={adminAccessUsers.map((a) => ({
                        value: Number(a.id),
                        label: `${a.full_name} (${a.email})`,
                      }))}
                    />
                  ) : (
                    <>
                      <Text strong style={{ fontSize: 14 }}>{adminAccessUsers[0].full_name}</Text>
                      <Text type="secondary" style={{ fontSize: 12.5 }}>{adminAccessUsers[0].email}</Text>
                    </>
                  )}
                </div>
                <Space size={8} wrap>
                  <StatusTag
                    tone={adminDeniedCodes.length === 0 ? 'success' : 'warning'}
                    label={adminDeniedCodes.length === 0 ? 'Full Access' : `${adminDeniedCodes.length} restricted`}
                  />
                  {adminDeniedCodes.length > 0 && (
                    <AppButton size="small" onClick={() => setAdminDeniedCodes([])}>
                      Reset All
                    </AppButton>
                  )}
                </Space>
              </div>

              <Text type="secondary" style={{ fontSize: 12.5 }}>
                Toggle off any page or action to restrict this Client Admin without disabling the module for their organization.
              </Text>

              <Row gutter={[16, 16]}>
                {PERMISSION_GROUPS.filter((g) => (adminAccessClient?.enabled_modules || []).includes(g.module)).map((group) => {
                  const groupCodes = group.items.map((i) => i.code);
                  const deniedInGroup = groupCodes.filter((c) => adminDeniedCodes.includes(c)).length;
                  const allAllowed = deniedInGroup === 0;
                  return (
                    <Col xs={24} sm={12} key={group.module}>
                      <Card
                        size="small"
                        className="neu-card"
                        variant="borderless"
                        style={{ height: '100%' }}
                        title={
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <Space size={6}>
                              <Text strong style={{ fontSize: 14 }}>{group.title}</Text>
                              {deniedInGroup > 0 && (
                                <StatusTag tone="warning" label={`${deniedInGroup} denied`} />
                              )}
                            </Space>
                            <Switch
                              size="small"
                              checked={allAllowed}
                              aria-label={`Toggle all ${group.title} permissions`}
                              onChange={(checked) => {
                                setAdminDeniedCodes((prev) =>
                                  checked
                                    ? prev.filter((c) => !groupCodes.includes(c))
                                    : Array.from(new Set([...prev, ...groupCodes]))
                                );
                              }}
                            />
                          </div>
                        }
                      >
                        <Space direction="vertical" size={10} style={{ width: '100%' }}>
                          {group.items.map((item) => {
                            const allowed = !adminDeniedCodes.includes(item.code);
                            return (
                              <div
                                key={item.code}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 10,
                                  opacity: allowed ? 1 : 0.72,
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 13.5,
                                    color: allowed ? 'var(--neu-text)' : 'var(--neu-danger)',
                                    textDecoration: allowed ? 'none' : 'line-through',
                                  }}
                                >
                                  {item.label}
                                </Text>
                                <Switch
                                  size="small"
                                  checked={allowed}
                                  aria-label={`${group.title} ${item.label}`}
                                  onChange={(checked) => {
                                    setAdminDeniedCodes((prev) =>
                                      checked ? prev.filter((c) => c !== item.code) : [...prev.filter((c) => c !== item.code), item.code]
                                    );
                                  }}
                                />
                              </div>
                            );
                          })}
                        </Space>
                      </Card>
                    </Col>
                  );
                })}
              </Row>
            </>
          )}
        </Space>
      </FormModal>

      <FormModal
        open={Boolean(previewRelease)}
        onCancel={() => setPreviewRelease(null)}
        footer={[<AppButton key="ok" type="primary" onClick={() => setPreviewRelease(null)}>Close Preview</AppButton>]}
        title={previewRelease ? `Release Preview — v${previewRelease.version}` : 'Release Preview'}
      >
        {previewRelease && (
          <div className="inset">
            <Space style={{ marginBottom: 8 }}>
              <StatusTag tone="accent" label={`v${previewRelease.version}`} />
              <StatusTag status={previewRelease.status} />
              <Text type="secondary">{String(previewRelease.release_date || '').slice(0, 10)}</Text>
            </Space>
            <Title level={5} style={{ margin: '0 0 8px 0' }}>{previewRelease.title}</Title>
            {(Array.isArray(previewRelease.highlights) && previewRelease.highlights.length > 0
              ? previewRelease.highlights
              : [previewRelease.notes_markdown]
            ).map((h, i) => (
              <div key={i} style={{ padding: '2px 0' }}>• {h}</div>
            ))}
          </div>
        )}
      </FormModal>    </AppShell>
  );
}
