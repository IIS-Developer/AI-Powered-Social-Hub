'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  PlusOutlined,
  SearchOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import AppShell from '../../../components/AppShell';
import ModuleDisabledState, { useIsModuleEnabled } from '../../../components/ModuleDisabledState';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest, getCachedResponse } from '../../../services/apiClient';
import { hasPermission, CLIENT_ROLE_OPTIONS, ROLE_LABELS } from '../../../lib/permissions';
import { applyFieldErrors, notifyApiError, notifySuccess } from '../../../lib/notify';
import { PERMISSIONS, STAFF_PERMISSION_MATRIX } from '@social-hub/shared';

import { AppTable, ExportDataButton, PageHeader, PhoneNumberInput, validatePhoneValue } from '../../../components/shared';
const { Title, Text } = Typography;

const CRUD_ACTIONS = ['view', 'add', 'edit', 'delete'];

export default function UsersRolesPage() {
  const { user, activeClientId, clientsList, selectClientContext, authReady } = useAuth();
  const usersEnabled = useIsModuleEnabled('users');
  const canAdd = hasPermission(user, PERMISSIONS.USERS_ADD);
  const canEdit = hasPermission(user, PERMISSIONS.USERS_EDIT);
  const canDelete = hasPermission(user, PERMISSIONS.USERS_DELETE);
  const [users, setUsers] = useState([]);
  const [permAvailable, setPermAvailable] = useState([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [permUser, setPermUser] = useState(null);
  const [permMap, setPermMap] = useState({});
  const [permRoleCodes, setPermRoleCodes] = useState([]);
  const [permIsAdmin, setPermIsAdmin] = useState(false);
  const [savingPerms, setSavingPerms] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [form] = Form.useForm();
  const [editUserForm] = Form.useForm();

  // Is the row being edited the logged-in user themselves?
  const isSelf = (rec) => user && Number(rec.id) === Number(user.id);
  // Is the logged-in user a client_admin (not super_admin)?
  const actorIsClientAdmin = user?.role === 'client_admin';
  // Can the logged-in user delete a given row?
  const canDeleteRow = (rec) => {
    if (!canDelete) return false;
    if (isSelf(rec)) return false; // never self
    if (rec.user_type === 'client_admin' && user?.role !== 'super_admin') return false;
    return true;
  };
  // Should the Account Active toggle be disabled in Edit modal?
  const isActiveToggleDisabled = (rec) => {
    if (!rec) return false;
    if (isSelf(rec)) return true; // cannot deactivate self
    if (rec.user_type === 'client_admin' && user?.role !== 'super_admin') return true;
    return false;
  };

  const loadData = useCallback(async () => {
    if (!user) return;
    if (user.role === 'super_admin' && !activeClientId) return;
    const cached = getCachedResponse('/users', { auth: true, allowStale: true });
    if (cached) {
      setUsers(cached.data?.data || []);
      setLoading(false);
      if (!cached.isStale) return;
    } else {
      setLoading(true);
    }
    try {
      const uRes = await apiRequest('/users', { auth: true, fresh: Boolean(cached?.isStale) });
      setUsers(uRes.data || []);
    } catch (err) {
      if (!cached) notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, [user, activeClientId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const enabledModules = user?.enabledModules;

  const matrixRows = useMemo(() => {
    const enabledSet =
      enabledModules && !enabledModules.includes('*')
        ? new Set(enabledModules)
        : null;
    const availSet = new Set(permAvailable);

    return STAFF_PERMISSION_MATRIX.filter((row) => {
      const modEnabled = !enabledSet || row.modules.some((m) => enabledSet.has(m));
      const hasAnyAvail = Object.values(row.bundles).some((codes) =>
        codes.some((c) => availSet.has(c))
      );
      return modEnabled && hasAnyAvail;
    });
  }, [permAvailable, enabledModules]);

  const handleAddStaff = async (values) => {
    try {
      const res = await apiRequest('/users', {
        method: 'POST',
        auth: true,
        body: values,
      });
      form.resetFields();
      setModalOpen(false);
      notifySuccess('Member added', res?.message || `${values.fullName || 'Team member'} added.`);
      await loadData();
    } catch (err) {
      if (!applyFieldErrors(form, err)) {
        notifyApiError(err);
      }
    }
  };

  const toggleUserActive = async (rec, checked) => {
    try {
      await apiRequest(`/users/${rec.id}`, {
        method: 'PUT',
        auth: true,
        body: { isActive: checked },
      });
      await loadData();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const deactivateUser = async (id) => {
    try {
      await apiRequest(`/users/${id}`, { method: 'DELETE', auth: true });
      await loadData();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const openPermModal = async (rec) => {
    try {
      const res = await apiRequest(`/users/${rec.id}/permissions`, { auth: true });
      const data = res.data || {};
      const nextMap = {};
      (data.overrides ? Object.entries(data.overrides) : (data || [])).forEach((entry) => {
        if (Array.isArray(entry)) nextMap[entry[0]] = entry[1];
        else nextMap[entry.code] = entry.effect;
      });
      setPermMap(nextMap);
      setPermIsAdmin(Boolean(data.isAdmin) || rec.user_type === 'client_admin');
      setPermRoleCodes(Array.isArray(data.rolePermissions) ? data.rolePermissions : []);
      setPermUser(rec);
      setPermAvailable(data.availablePermissions || []);
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleSavePerms = async () => {
    if (!permUser) return;
    setSavingPerms(true);
    try {
      const overrides = Object.entries(permMap)
        .filter(([, effect]) => effect === 'allow' || effect === 'deny')
        .map(([code, effect]) => ({ code, effect }));
      await apiRequest(`/users/${permUser.id}/permissions`, {
        method: 'PUT',
        auth: true,
        body: { overrides },
      });
      notifySuccess('Access saved', `Saved access for ${permUser.full_name}.`);
      setPermUser(null);
      await loadData();
    } catch (err) {
      notifyApiError(err);
    } finally {
      setSavingPerms(false);
    }
  };

  const isPermChecked = useCallback(
    (code) => {
      if (permMap[code] === 'allow') return true;
      if (permMap[code] === 'deny') return false;
      return permRoleCodes.includes(code) || (!permIsAdmin && (code === 'whatsapp:view' || code === 'whatsapp:add' || code === 'whatsapp:edit'));
    },
    [permMap, permRoleCodes, permIsAdmin]
  );

  const setPermChecked = useCallback(
    (nextMap, code, checked) => {
      if (checked) {
        if (permRoleCodes.includes(code) || (!permIsAdmin && (code === 'whatsapp:view' || code === 'whatsapp:add' || code === 'whatsapp:edit'))) delete nextMap[code];
        else nextMap[code] = 'allow';
      } else {
        if (permRoleCodes.includes(code) || (!permIsAdmin && (code === 'whatsapp:view' || code === 'whatsapp:add' || code === 'whatsapp:edit'))) nextMap[code] = 'deny';
        else delete nextMap[code];
      }
    },
    [permRoleCodes, permIsAdmin]
  );

  const getRowBundleCodes = useCallback(
    (row, action) => {
      const enabledSet =
        enabledModules && !enabledModules.includes('*')
          ? new Set(enabledModules)
          : null;
      return (row.bundles[action] || []).filter((c) => {
        if (!permAvailable.includes(c)) return false;
        if (!enabledSet) return true;
        return enabledSet.has(c.split(':')[0]);
      });
    },
    [permAvailable, enabledModules]
  );

  const applyPreset = (presetKey) => {
    const allowedSet = new Set();
    const allowRowActions = (rowKey, actions) => {
      const row = matrixRows.find((r) => r.key === rowKey);
      if (!row) return;
      for (const act of actions) {
        getRowBundleCodes(row, act).forEach((c) => allowedSet.add(c));
      }
    };

    if (presetKey === 'whatsapp_ops') {
      allowRowActions('dashboard', ['view']);
      allowRowActions('contacts', ['view']);
      allowRowActions('dynamic_fields', ['view']);
      allowRowActions('whatsapp', ['view', 'add', 'edit']);
      allowRowActions('campaigns', ['view', 'add', 'edit']);
      allowRowActions('reports', ['view']);
    } else if (presetKey === 'pdf_ops') {
      allowRowActions('dashboard', ['view']);
      allowRowActions('contacts', ['view']);
      allowRowActions('dynamic_fields', ['view']);
      allowRowActions('whatsapp', ['view', 'add', 'edit']);
      allowRowActions('template_studio', ['view', 'add', 'edit']);
      allowRowActions('reports', ['view']);
    } else if (presetKey === 'shop_manager') {
      for (const row of matrixRows) {
        allowRowActions(row.key, ['view', 'add', 'edit']);
      }
    } else if (presetKey === 'viewer') {
      for (const row of matrixRows) {
        allowRowActions(row.key, ['view']);
      }
    }

    const nextMap = {};
    for (const code of permAvailable) {
      setPermChecked(nextMap, code, allowedSet.has(code));
    }
    setPermMap(nextMap);
  };

  const permCell = (row, action) => {
    const codes = getRowBundleCodes(row, action);
    if (codes.length === 0) return <Text type="secondary">{'\u2014'}</Text>;
    const checked = codes.some((c) => isPermChecked(c));
    const canRestrictAdmin = permIsAdmin && user?.role !== 'super_admin';
    return (
      <Checkbox
        aria-label={`${row.label} ${action} permission`}
        checked={checked}
        disabled={canRestrictAdmin}
        onChange={(e) => {
          const nextChecked = e.target.checked;
          setPermMap((prev) => {
            const copy = { ...prev };
            for (const c of codes) {
              setPermChecked(copy, c, nextChecked);
            }
            if (action === 'view' && !nextChecked) {
              for (const act of CRUD_ACTIONS) {
                if (act === 'view') continue;
                for (const subCode of getRowBundleCodes(row, act)) {
                  setPermChecked(copy, subCode, false);
                }
              }
            } else if (action !== 'view' && nextChecked) {
              for (const viewCode of getRowBundleCodes(row, 'view')) {
                setPermChecked(copy, viewCode, true);
              }
            }
            return copy;
          });
        }}
      />
    );
  };

  // Returns true when every available action on a row is checked.
  const isRowAllChecked = useCallback(
    (row) => CRUD_ACTIONS.every((act) => {
      const codes = getRowBundleCodes(row, act);
      return codes.length === 0 || codes.some((c) => isPermChecked(c));
    }),
    [getRowBundleCodes, isPermChecked]
  );

  // Returns true when SOME (but not all) actions on a row are checked.
  const isRowIndeterminate = useCallback(
    (row) => {
      const available = CRUD_ACTIONS.filter((act) => getRowBundleCodes(row, act).length > 0);
      if (available.length === 0) return false;
      const checkedCount = available.filter((act) => getRowBundleCodes(row, act).some((c) => isPermChecked(c))).length;
      return checkedCount > 0 && checkedCount < available.length;
    },
    [getRowBundleCodes, isPermChecked]
  );

  // Toggle all actions for a single row.
  const toggleRowAll = useCallback(
    (row, nextChecked) => {
      setPermMap((prev) => {
        const copy = { ...prev };
        for (const act of CRUD_ACTIONS) {
          const codes = getRowBundleCodes(row, act);
          for (const c of codes) {
            setPermChecked(copy, c, nextChecked);
          }
        }
        return copy;
      });
    },
    [getRowBundleCodes, setPermChecked]
  );

  // Are ALL rows fully checked?
  const isAllRowsAllChecked = useMemo(
    () => matrixRows.length > 0 && matrixRows.every((row) => isRowAllChecked(row)),
    [matrixRows, isRowAllChecked]
  );

  // Are SOME (but not all) rows fully checked?
  const isAllRowsIndeterminate = useMemo(
    () => !isAllRowsAllChecked && matrixRows.some((row) => isRowAllChecked(row) || isRowIndeterminate(row)),
    [matrixRows, isAllRowsAllChecked, isRowAllChecked, isRowIndeterminate]
  );

  const canSendViaCampaignOrPdf = useMemo(() => {
    if (permIsAdmin) return false;
    const campRow = matrixRows.find((r) => r.key === 'campaigns');
    const tplRow = matrixRows.find((r) => r.key === 'template_studio');
    const campAdd = campRow ? getRowBundleCodes(campRow, 'add').some((c) => isPermChecked(c)) : false;
    const tplAdd = tplRow ? getRowBundleCodes(tplRow, 'add').some((c) => isPermChecked(c)) : false;
    return campAdd || tplAdd;
  }, [permIsAdmin, matrixRows, getRowBundleCodes, isPermChecked]);

  // Quota note: max_users counts ALL active users (admin + staff combined).
  const adminCount = users.filter((u) => u.user_type === 'client_admin' && u.is_active).length;
  const staffCount = users.filter((u) => u.user_type === 'client_staff' && u.is_active).length;

  return (
    <AppShell>
      {!usersEnabled ? (
        <ModuleDisabledState featureName="Team & Permissions" />
      ) : (
      <Space direction="vertical" size={20} style={{ width: '100%' }}>
        <PageHeader icon={<TeamOutlined />} title={<>Team &amp; Permissions</>} subtitle={<>Add staff members and grant per-feature access. Anything not allowed is blocked.</>}>
          <Space wrap>
            {user?.role === 'super_admin' && clientsList.length > 0 && (
              <Select
                style={{ minWidth: 230 }}
                aria-label="Select client workspace"
                value={activeClientId ? Number(activeClientId) : undefined}
                onChange={(val) => selectClientContext(val)}
                options={clientsList.map((c) => ({
                  value: Number(c.id),
                  label: c.name,
                }))}
              />
            )}
            <ExportDataButton
              filename="team-users"
              title="Team & Staff"
              columns={[
                { key: 'full_name', header: 'Full Name' },
                { key: 'email', header: 'Email' },
                { key: 'mobile', header: 'Mobile' },
                { key: 'user_type', header: 'Role' },
                { key: 'status', header: 'Status' },
              ]}
              rows={users.map((u) => ({
                full_name: u.full_name,
                email: u.email,
                mobile: u.mobile || '',
                user_type: u.user_type,
                status: u.is_active ? 'Active' : 'Inactive',
              }))}
            />
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setModalOpen(true)} disabled={!user || !canAdd}>
              Add User
            </Button>
          </Space>
        </PageHeader>

        {authReady && !user && (
          <Alert
            type="info"
            showIcon
            message="Sign in to manage team members"
            action={
              <Link href="/login">
                <Button size="small" type="primary">Sign In</Button>
              </Link>
            }
          />
        )}


        <Card className="neu-card" variant="borderless">
          <Tabs
            items={[
              {
                key: 'members',
                label: (
                  <Tooltip title={`Quota counts all active users (admin + staff). Active: ${adminCount} admin, ${staffCount} staff.`}>
                    <span>Team Members ({users.length})</span>
                  </Tooltip>
                ),
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Space wrap size={8}>
                      <Input
                        allowClear
                        prefix={<SearchOutlined />}
                        placeholder="Search name or email..."
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        style={{ width: 240 }}
                      />
                      <Select
                        value={userRoleFilter}
                        onChange={setUserRoleFilter}
                        style={{ width: 165 }}
                        options={[
                          { label: 'All Roles', value: 'all' },
                          ...CLIENT_ROLE_OPTIONS,
                        ]}
                      />
                      <Select
                        value={userStatusFilter}
                        onChange={setUserStatusFilter}
                        style={{ width: 145 }}
                        options={[
                          { label: 'All Statuses', value: 'all' },
                          { label: 'Active', value: 'active' },
                          { label: 'Inactive', value: 'inactive' },
                        ]}
                      />
                    </Space>
                      <AppTable
                        tableId="users-members"
                        size="small"
                        rowKey="id"
                        loading={loading}
                        pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                        dataSource={users.filter((u) => {
                          const q = userSearch.trim().toLowerCase();
                          if (q) {
                            const hay = `${u.full_name || ''} ${u.email || ''}`.toLowerCase();
                            if (!hay.includes(q)) return false;
                          }
                          if (userRoleFilter !== 'all' && u.user_type !== userRoleFilter) return false;
                          if (userStatusFilter === 'active' && u.is_active === false) return false;
                          if (userStatusFilter === 'inactive' && u.is_active !== false) return false;
                          return true;
                        })}
                      columns={[
                        {
                          title: 'Member',
                          dataIndex: 'full_name',
                          render: (name, rec) => (
                            <Space size={6} wrap>
                              <div>
                                <Text strong>{name}</Text>
                                <div style={{ fontSize: 12, color: 'var(--neu-muted)' }}>{rec.email}</div>
                              </div>
                              {/* Role badge */}
                              <Tag
                                color={rec.user_type === 'client_admin' ? 'gold' : 'blue'}
                                style={{ margin: 0, fontSize: 11 }}
                              >
                                {ROLE_LABELS[rec.user_type] || 'Staff'}
                              </Tag>
                              {/* You badge for logged-in user */}
                              {isSelf(rec) && (
                                <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>You</Tag>
                              )}
                            </Space>
                          ),
                        },
                        {
                          title: 'Active',
                          dataIndex: 'is_active',
                          sorter: false,
                          render: (active, rec) => (
                            <Switch
                              size="small"
                              aria-label={`Toggle user ${rec.full_name} active`}
                              checked={active}
                              disabled={!canEdit || isActiveToggleDisabled(rec)}
                              onChange={(c) => toggleUserActive(rec, c)}
                            />
                          ),
                        },
                        {
                          title: 'Actions',
                          render: (_, rec) => (
                            <Space>
                              <Button
                                size="small"
                                aria-label={`Edit ${rec.full_name}`}
                                icon={<EditOutlined />}
                                disabled={!canEdit}
                                onClick={() => {
                                  setEditingUser(rec);
                                  editUserForm.setFieldsValue({
                                    fullName: rec.full_name,
                                    mobile: rec.mobile || '',
                                    userType: rec.user_type,
                                    isActive: rec.is_active,
                                  });
                                }}
                              >
                                Edit
                              </Button>
                              {(rec.user_type !== 'client_admin' || user?.role === 'super_admin') && (
                                <Button
                                  size="small"
                                  aria-label={`Set permissions for ${rec.full_name}`}
                                  icon={<KeyOutlined />}
                                  disabled={!canEdit || isSelf(rec)}
                                  onClick={() => openPermModal(rec)}
                                >
                                  Access
                                </Button>
                              )}
                              {/* Delete button: hidden for self; shown but tooltipped for client_admin rows when actor is not super_admin */}
                              {isSelf(rec) ? null : rec.user_type === 'client_admin' && user?.role !== 'super_admin' ? (
                                <Tooltip title="Client Admin accounts can only be deactivated by Platform Super Admin">
                                  <Button
                                    size="small"
                                    danger
                                    aria-label={`Deactivate ${rec.full_name} (restricted)`}
                                    icon={<DeleteOutlined />}
                                    disabled
                                  />
                                </Tooltip>
                              ) : (
                                <Button
                                  size="small"
                                  danger
                                  aria-label={`Deactivate ${rec.full_name}`}
                                  icon={<DeleteOutlined />}
                                  disabled={!canDelete}
                                  onClick={() => deactivateUser(rec.id)}
                                />
                              )}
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
        </Card>
      </Space>
      )}

      <Modal open={modalOpen} onCancel={() => setModalOpen(false)} onOk={() => form.submit()} title="Add Team Member">
        <Form form={form} layout="vertical" onFinish={handleAddStaff} initialValues={{ userType: 'client_staff' }}>
          <Form.Item label="Full Name" name="fullName" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item label="Email" name="email" rules={[{ required: true, type: 'email' }]}>
            <Input />
          </Form.Item>
          <Form.Item
            label="Mobile"
            name="mobile"
            rules={[{ validator: (_, val) => validatePhoneValue(val, { required: false }) }]}
          >
            <PhoneNumberInput placeholder="Optional 10-digit mobile" />
          </Form.Item>
          <Form.Item label="Password" name="password" rules={[{ required: true, min: 6 }]}>
            <Input.Password />
          </Form.Item>
          <Alert type="info" showIcon message="New accounts are created as Client Staff. Grant access via the Access button after creation." />
        </Form>
      </Modal>

      <Modal
        open={Boolean(editingUser)}
        onCancel={() => setEditingUser(null)}
        onOk={() => editUserForm.submit()}
        title={editingUser ? `Edit User: ${editingUser.full_name}` : 'Edit User'}
      >
        <Form form={editUserForm} layout="vertical" onFinish={async (values) => {
          if (!editingUser) return;
          try {
            const res = await apiRequest(`/users/${editingUser.id}`, {
              method: 'PUT',
              auth: true,
              body: {
                fullName: values.fullName,
                mobile: values.mobile || '',
                userType: values.userType,
                isActive: Boolean(values.isActive),
              },
            });
            setEditingUser(null);
            notifySuccess('User updated', res?.message || `${values.fullName || editingUser.full_name} updated.`);
            await loadData();
          } catch (err) {
            if (!applyFieldErrors(editUserForm, err)) {
              notifyApiError(err);
            }
          }
        }}>
          <Form.Item label="Full Name" name="fullName" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item
            label="Mobile"
            name="mobile"
            rules={[{ validator: (_, val) => validatePhoneValue(val, { required: false }) }]}
          >
            <PhoneNumberInput placeholder="Optional 10-digit mobile" />
          </Form.Item>
          <Form.Item
            label="Account Active"
            name="isActive"
            valuePropName="checked"
          >
            <Switch disabled={isActiveToggleDisabled(editingUser)} />
          </Form.Item>
          {isActiveToggleDisabled(editingUser) && (
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: -12, marginBottom: 8 }}>
              {isSelf(editingUser)
                ? 'You cannot deactivate your own account.'
                : 'Client Admin accounts can only be deactivated by Platform Super Admin.'}
            </Text>
          )}
        </Form>
      </Modal>

      <Modal
        open={Boolean(permUser)}
        width={960}
        onCancel={() => setPermUser(null)}
        onOk={handleSavePerms}
        confirmLoading={savingPerms}
        okText="Save Access"
        okButtonProps={{ disabled: permIsAdmin && user?.role !== 'super_admin' }}
        title={permUser ? `Access \u2014 ${permUser.full_name}` : 'Access'}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {permIsAdmin ? (
            <Alert
              type="info"
              showIcon
              message={
                user?.role === 'super_admin'
                  ? 'Client Admins have full access by default. Choose Deny on any permission below to restrict it.'
                  : 'This user is a Client Admin and already has full access to every feature. To restrict access, change their type to Staff.'
              }
            />
          ) : (
            <>
              <div className="inset" style={{ padding: '10px 14px' }}>
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <Text strong style={{ fontSize: 13 }}>Quick Role Presets:</Text>
                  <Space size={[8, 8]} wrap>
                    <Button size="small" onClick={() => applyPreset('whatsapp_ops')}>
                      WhatsApp &amp; Campaign Operator
                    </Button>
                    <Button size="small" onClick={() => applyPreset('pdf_ops')}>
                      PDF Studio Operator
                    </Button>
                    <Button size="small" onClick={() => applyPreset('shop_manager')}>
                      Full Shop Manager
                    </Button>
                    <Button size="small" onClick={() => applyPreset('viewer')}>
                      Read-Only Viewer
                    </Button>
                  </Space>
                </Space>
              </div>
              <Alert
                type="info"
                showIcon
                message="View includes exporting lists/reports; Add includes Excel import and sending (via assigned WhatsApp numbers only). Unchecking View clears the row."
              />
            </>
          )}
            <AppTable
              tableId="users-permission-matrix"
              hideColumnManager
              size="small"
              pagination={false}
              rowKey="key"
              dataSource={matrixRows}
              columns={[
                {
                  title: 'Feature / Module',
                  dataIndex: 'label',
                  width: 220,
                  render: (_, row) => (
                    <div>
                      <Text strong style={{ color: 'var(--neu-heading)' }}>{row.label}</Text>
                      {row.desc && (
                        <div style={{ fontSize: 12, color: 'var(--neu-muted)' }}>{row.desc}</div>
                      )}
                    </div>
                  ),
                },
                // Per-action columns
                ...CRUD_ACTIONS.map((action) => ({
                  title: action.charAt(0).toUpperCase() + action.slice(1),
                  align: 'center',
                  width: 68,
                  render: (_, row) => permCell(row, action),
                })),
                // "All" column � select/deselect every action for this row
                {
                  align: 'center',
                  width: 60,
                  title: () => {
                    const canRestrictAdmin = permIsAdmin && user?.role !== 'super_admin';
                    return (
                      <Tooltip title={isAllRowsAllChecked ? 'Deselect all permissions' : 'Select all permissions'}>
                        <Checkbox
                          aria-label="Toggle all permissions for all rows"
                          checked={isAllRowsAllChecked}
                          indeterminate={isAllRowsIndeterminate}
                          disabled={canRestrictAdmin}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setPermMap((prev) => {
                              const copy = { ...prev };
                              for (const row of matrixRows) {
                                for (const act of CRUD_ACTIONS) {
                                  for (const c of getRowBundleCodes(row, act)) {
                                    setPermChecked(copy, c, next);
                                  }
                                }
                              }
                              return copy;
                            });
                          }}
                        />
                      </Tooltip>
                    );
                  },
                  render: (_, row) => {
                    const canRestrictAdmin = permIsAdmin && user?.role !== 'super_admin';
                    const allChecked = isRowAllChecked(row);
                    const indeterminate = isRowIndeterminate(row);
                    const hasAny = CRUD_ACTIONS.some((act) => getRowBundleCodes(row, act).length > 0);
                    if (!hasAny) return <Text type="secondary">{'\u2014'}</Text>;
                    return (
                      <Tooltip title={allChecked ? `Remove all ${row.label} permissions` : `Grant all ${row.label} permissions`}>
                        <Checkbox
                          aria-label={`Toggle all permissions for ${row.label}`}
                          checked={allChecked}
                          indeterminate={indeterminate}
                          disabled={canRestrictAdmin}
                          onChange={(e) => toggleRowAll(row, e.target.checked)}
                        />
                      </Tooltip>
                    );
                  },
                },
              ]}
            />
          {canSendViaCampaignOrPdf && (
            <Alert
              type="warning"
              showIcon
              message={
                <span>
                  Reminder: To send broadcasts or PDFs, assign at least one WhatsApp sender to this staff member on{' '}
                  <Link href="/whatsapp">WhatsApp</Link>.
                </span>
              }
            />
          )}
          <Text type="secondary" style={{ fontSize: 12 }}>
            Team &amp; Permissions and WhatsApp account linking/assignment are managed exclusively by Client Admin.
          </Text>
        </Space>
      </Modal>
    </AppShell>
  );
}
