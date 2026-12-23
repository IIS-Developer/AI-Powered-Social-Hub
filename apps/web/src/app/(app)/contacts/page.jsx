'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  ContactsOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  ExportOutlined,
  FileExcelOutlined,
  MinusCircleOutlined,
  PlusOutlined,
  SearchOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import AppShell from '../../../components/AppShell';
import ModuleDisabledState, { useIsModuleEnabled } from '../../../components/ModuleDisabledState';
import { useAuth } from '../../../context/AuthContext';
import { apiDownloadBlob, apiRequest, apiUpload, getCachedResponse, newIdempotencyKey } from '../../../services/apiClient';
import { useBeforeUnload } from '../../../hooks/useBeforeUnload';
import { useRetryAfterCountdown } from '../../../hooks/useRetryAfterCountdown';
import { hasPermission } from '../../../lib/permissions';
import { formatDateTime } from '../../../lib/format';
import { applyFieldErrors, notifyApiError, notifyError, notifySuccess, notifyWarning } from '../../../lib/notify';
import { PERMISSIONS } from '@social-hub/shared';

import { AppTable, ExcelHeaderNotice, PageHeader, useServerTable } from '../../../components/shared';
const { Title, Text } = Typography;

function renderDynamicFieldInput(field) {
  const opts = (field.options || []).map((o) => ({ value: o.value, label: o.label }));
  switch (field.field_type) {
    case 'number':
      return <InputNumber style={{ width: '100%' }} placeholder={field.placeholder || ''} />;
    case 'date':
      return <Input type="date" />;
    case 'textarea':
      return <Input.TextArea rows={2} placeholder={field.placeholder || ''} />;
    case 'dropdown':
      return <Select allowClear placeholder={field.placeholder || `Select ${field.label}`} options={opts} />;
    case 'radio':
      return <Radio.Group options={opts} />;
    case 'checkbox':
      return <Checkbox>{field.placeholder || 'Yes'}</Checkbox>;
    default:
      return <Input placeholder={field.placeholder || ''} />;
  }
}

export default function ContactsPage() {
  const { user, activeClientId } = useAuth();
  const contactsEnabled = useIsModuleEnabled('contacts');
  const canAdd = hasPermission(user, PERMISSIONS.CONTACTS_ADD);
  const canEdit = hasPermission(user, PERMISSIONS.CONTACTS_EDIT);
  const canDelete = hasPermission(user, PERMISSIONS.CONTACTS_DELETE);
  const canImport = hasPermission(user, PERMISSIONS.CONTACTS_IMPORT);
  const canExport = hasPermission(user, PERMISSIONS.CONTACTS_EXPORT);
  const [contacts, setContacts] = useState([]);
  const [allContacts, setAllContacts] = useState([]);
  const [groups, setGroups] = useState([]);
  const [dynamicFields, setDynamicFields] = useState([]);
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState(null);
  const [consentFilter, setConsentFilter] = useState('all');
  const [groupSearch, setGroupSearch] = useState('');
  const [groupName, setGroupName] = useState('');
  const [selectedContactIds, setSelectedContactIds] = useState([]);
  const [managingGroup, setManagingGroup] = useState(null);
  const [initialMemberIds, setInitialMemberIds] = useState([]);
  const [groupMemberIds, setGroupMemberIds] = useState([]);
  const [savingMembers, setSavingMembers] = useState(false);
  const [loading, setLoading] = useState(false);
  const [excelValidation, setExcelValidation] = useState(null);
  const [selectedExcelFile, setSelectedExcelFile] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('contacts');
  const [editingContact, setEditingContact] = useState(null);
  const [editingGroup, setEditingGroup] = useState(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [form] = Form.useForm();
  const [editForm] = Form.useForm();
  const [bulkForm] = Form.useForm();
  const [importingExcel, setImportingExcel] = useState(false);
  const submitLockRef = useRef(false);
  const importIdemKeyRef = useRef(null);
  const { isCoolingDown, cooldownLabel, triggerFromError } = useRetryAfterCountdown();
  useBeforeUnload(importingExcel);

  // Server-side paginated contacts table (q/page/limit/sortBy -> API envelope)
  const serverTable = useServerTable('/contacts', {
    extraParams: { groupId: groupFilter },
    enabled: Boolean(user) && !(user?.role === 'super_admin' && !activeClientId),
    deps: [activeClientId],
  });
  const { refetch: refetchContactsTable } = serverTable;

  // Debounce search box -> server query
  useEffect(() => {
    const t = setTimeout(() => serverTable.setQuery(search), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const loadData = useCallback(async () => {
    if (!user) return;
    if (user.role === 'super_admin' && !activeClientId) return;
    const cachedAll = getCachedResponse('/contacts', { auth: true, allowStale: true });
    const cachedFields = getCachedResponse('/config/fields', { auth: true, allowStale: true });
    const cachedGroups = getCachedResponse('/contact-groups', { auth: true, allowStale: true });
    if (cachedAll || cachedFields || cachedGroups) {
      if (cachedAll) {
        const list = cachedAll.data?.data?.items || cachedAll.data?.data || [];
        setAllContacts(Array.isArray(list) ? list : []);
      }
      if (cachedFields?.data?.data) {
        setDynamicFields((cachedFields.data.data || []).filter((f) => f.is_active));
      }
      if (cachedGroups?.data?.data) {
        const gData = cachedGroups.data.data;
        setGroups(Array.isArray(gData) ? gData : (gData?.items || []));
      }
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const [allCRes, fRes, gRes] = await Promise.all([
        apiRequest('/contacts', { auth: true }).catch(() => ({ data: [] })),
        apiRequest('/config/fields', { auth: true }).catch(() => ({ data: [] })),
        apiRequest('/contact-groups', { auth: true }).catch(() => ({ data: [] })),
      ]);
      const allList = allCRes?.data?.items || allCRes?.data || [];
      setAllContacts(Array.isArray(allList) ? allList : []);
      setDynamicFields(((fRes.data || []).filter ? fRes.data : []).filter((f) => f.is_active));
      setGroups(Array.isArray(gRes.data) ? gRes.data : (gRes.data?.items || []));
      refetchContactsTable();
    } catch (err) {
      notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, [user, activeClientId, refetchContactsTable]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const handleAddContact = async (values) => {
    try {
      const customData = {};
      dynamicFields.forEach((f) => {
        if (values[f.field_key] !== undefined && values[f.field_key] !== '') {
          customData[f.field_key] = values[f.field_key];
        }
      });

      const res = await apiRequest('/contacts', {
        method: 'POST',
        auth: true,
        body: {
          fullName: values.fullName,
          mobileNumber: values.mobileNumber,
          email: values.email || '',
          customData,
          consentGiven: Boolean(values.consentGiven),
        },
      });
      form.resetFields();
      setAddOpen(false);
      notifySuccess('Contact saved', res?.message);
      await loadData();
    } catch (err) {
      if (!applyFieldErrors(form, err)) {
        notifyApiError(err);
      }
    }
  };

  const openEditModal = (rec) => {
    setEditingContact(rec);
    editForm.resetFields();
    editForm.setFieldsValue({
      fullName: rec.full_name,
      mobileNumber: rec.mobile_number,
      email: rec.email || '',
      ...(rec.custom_data || {}),
    });
  };

  const handleEditContact = async (values) => {
    if (!editingContact) return;
    try {
      const customData = {};
      dynamicFields.forEach((f) => {
        if (values[f.field_key] !== undefined && values[f.field_key] !== '') {
          customData[f.field_key] = values[f.field_key];
        }
      });

      await apiRequest(`/contacts/${editingContact.id}`, {
        method: 'PUT',
        auth: true,
        body: {
          fullName: values.fullName,
          mobileNumber: values.mobileNumber,
          email: values.email || '',
          customData,
          ...(editingContact?.updated_at ? { expectedUpdatedAt: editingContact.updated_at } : {}),
        },
      });
      setEditingContact(null);
      notifySuccess('Contact updated', 'Contact saved.');
      await loadData();
    } catch (err) {
      if (err?.code === 'STALE_RECORD') {
        notifyApiError(err, {
          action: {
            label: 'Reload latest',
            onClick: async () => {
              setEditingContact(null);
              await loadData();
            },
          },
        });
      } else if (!applyFieldErrors(editForm, err)) {
        notifyApiError(err);
      }
    }
  };

  const handleBulkAddContacts = async (values) => {
    try {
      const payloadContacts = (values.contacts || [])
        .filter((row) => row?.fullName && row?.mobileNumber)
        .map((row) => {
          const customData = {};
          dynamicFields.forEach((f) => {
            if (row[f.field_key] !== undefined && row[f.field_key] !== '') {
              customData[f.field_key] = row[f.field_key];
            }
          });
          return {
            fullName: row.fullName,
            mobileNumber: row.mobileNumber,
            email: row.email || '',
            customData,
            consentGiven: row.consentGiven !== false,
          };
        });

      const res = await apiRequest('/contacts/bulk', {
        method: 'POST',
        auth: true,
        body: { contacts: payloadContacts },
      });
      bulkForm.resetFields();
      setBulkOpen(false);
      const skippedCount = res.data?.skipped?.length || 0;
      notifySuccess('Contacts saved', 
        `Bulk saved ${res.data?.added || 0} contacts${skippedCount ? ` (${skippedCount} duplicate mobiles skipped)` : ''}.`
      );
      await loadData();
    } catch (err) {
      if (!applyFieldErrors(form, err)) {
        notifyApiError(err);
      }
    }
  };

  const handleExportContacts = async () => {
    try {
      const blob = await apiDownloadBlob('/contacts/export', { auth: true });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'contacts-export.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleDeactivate = async (id) => {
    try {
      await apiRequest(`/contacts/${id}`, { method: 'DELETE', auth: true });
      await loadData();
    } catch (err) {
      notifyError('Update failed', err.message);
    }
  };

  const handleToggleOptOut = async (rec, optedOut) => {
    try {
      await apiRequest(`/contacts/${rec.id}/opt-out`, {
        method: 'PATCH',
        auth: true,
        body: { isOptedOut: optedOut },
      });
      await loadData();
    } catch (err) {
      notifyError('Update failed', err.message);
    }
  };

  const handleCreateGroup = async () => {
    const trimmed = groupName.trim();
    if (!trimmed) {
      notifyWarning('Check input', 'Please enter a group name before creating a group.');
      return;
    }
    if (trimmed.length < 2) {
      notifyWarning('Check input', 'Group name must be at least 2 characters.');
      return;
    }
    try {
      const res = await apiRequest('/contact-groups', {
        method: 'POST',
        auth: true,
        body: {
          name: groupName.trim(),
          contactIds: selectedContactIds.map(Number),
        },
      });
      setGroupName('');
      setSelectedContactIds([]);
      notifySuccess('Group created', res?.message);
      setActiveTab('groups');
      await loadData();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const openManageMembers = async (g) => {
    try {
      const res = await apiRequest(`/contacts?groupId=${g.id}`, { auth: true, fresh: true });
      const ids = (res.data || []).map((c) => Number(c.id));
      setInitialMemberIds(ids);
      setGroupMemberIds(ids);
      setManagingGroup(g);
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleSaveGroupMembers = async () => {
    if (!managingGroup) return;
    setSavingMembers(true);
    try {
      const prevSet = new Set(initialMemberIds.map(Number));
      const nextSet = new Set(groupMemberIds.map(Number));
      const toAdd = Array.from(nextSet).filter((id) => !prevSet.has(id));
      const toRemove = Array.from(prevSet).filter((id) => !nextSet.has(id));

      if (toAdd.length > 0) {
        await apiRequest(`/contact-groups/${managingGroup.id}/members`, {
          method: 'POST',
          auth: true,
          body: { contactIds: toAdd },
        });
      }
      for (const cid of toRemove) {
        await apiRequest(`/contact-groups/${managingGroup.id}/members/${cid}`, {
          method: 'DELETE',
          auth: true,
        });
      }
      notifySuccess('Members updated', `Updated members for "${managingGroup.name}".`);
      setManagingGroup(null);
      await loadData();
    } catch (err) {
      if (!applyFieldErrors(form, err)) {
        notifyApiError(err);
      }
    } finally {
      setSavingMembers(false);
    }
  };

  const handleRenameGroup = async () => {
    if (!editingGroup) return;
    const trimmed = editGroupName.trim();
    if (!trimmed) {
      notifyWarning('Check input', 'Group name cannot be empty.');
      return;
    }
    try {
      await apiRequest(`/contact-groups/${editingGroup.id}`, {
        method: 'PUT',
        auth: true,
        body: { name: trimmed },
      });
      setEditingGroup(null);
      setEditGroupName('');
      notifySuccess('Group renamed', `Group renamed to "${trimmed}".`);
      await loadData();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleDeleteGroup = async (group) => {
    try {
      await apiRequest(`/contact-groups/${group.id}`, { method: 'DELETE', auth: true });
      notifySuccess('Group deleted', `Group "${group.name}" deleted. Contacts were not affected.`);
      if (groupFilter === group.id) setGroupFilter(null);
      await loadData();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleDownloadSampleExcel = async () => {
    try {
      const blob = await apiDownloadBlob('/config/excel-template/contacts', { auth: true });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'contacts-sample-template.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notifyApiError(err);
    }
  };

  const validateExcelFile = async (file, headerRowOverride = null) => {
    if (!file) return;
    setSelectedExcelFile(file);
    importIdemKeyRef.current = newIdempotencyKey();
    setImportingExcel(true);
    const fd = new FormData();
    fd.append('file', file);
    if (headerRowOverride) {
      fd.append('headerRow', String(headerRowOverride));
    }
    try {
      const res = await apiUpload('/contacts/import/validate', fd, { auth: true });
      setExcelValidation(res.data);
    } catch (err) {
      triggerFromError(err);
      notifyApiError(err);
    } finally {
      setImportingExcel(false);
    }
  };

  const handleExcelFileSelected = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await validateExcelFile(file, null);
  };

  const handleConfirmImport = async () => {
    if (!selectedExcelFile || submitLockRef.current || isCoolingDown) return;
    submitLockRef.current = true;
    setImportingExcel(true);
    if (!importIdemKeyRef.current) {
      importIdemKeyRef.current = newIdempotencyKey();
    }
    const fd = new FormData();
    fd.append('file', selectedExcelFile);
    if (excelValidation?.headerRow) {
      fd.append('headerRow', String(excelValidation.headerRow));
    }
    try {
      const res = await apiUpload('/contacts/import', fd, {
        auth: true,
        idempotencyKey: importIdemKeyRef.current,
      });
      importIdemKeyRef.current = null;
      notifySuccess('Import complete', 
        `Imported ${res.data.importedRows} valid rows (${res.data.invalidRows} invalid skipped).`
      );
      setExcelValidation(null);
      setSelectedExcelFile(null);
      await loadData();
    } catch (err) {
      triggerFromError(err);
      notifyApiError(err);
    } finally {
      setImportingExcel(false);
      submitLockRef.current = false;
    }
  };

  return (
    <AppShell>
      {!contactsEnabled ? (
        <ModuleDisabledState featureName="Contacts & Groups" />
      ) : (
      <Space direction="vertical" size={20} style={{ width: '100%' }}>
        <PageHeader icon={<ContactsOutlined />} chipClassName="chip--pink" title={<>Contacts &amp; Groups</>} subtitle={<>Add contacts, organize groups, and import Excel lists with duplicate protection.</>}>
          <Space wrap>
            {(canImport || canExport) && (
              <Dropdown
                disabled={!user}
                menu={{
                  items: [
                    ...(canImport
                      ? [{
                          key: 'sample',
                          icon: <DownloadOutlined />,
                          label: 'Download Sample Sheet (.xlsx)',
                          onClick: handleDownloadSampleExcel,
                        }]
                      : []),
                    ...(canExport
                      ? [{
                          key: 'export',
                          icon: <ExportOutlined />,
                          label: 'Export Contacts (.xlsx)',
                          onClick: handleExportContacts,
                        }]
                      : []),
                  ],
                }}
              >
                <Button icon={<FileExcelOutlined />} disabled={!user}>Excel Tools ▾</Button>
              </Dropdown>
            )}
            <Button
              icon={<PlusOutlined />}
              onClick={() => {
                bulkForm.setFieldsValue({
                  contacts: [{ consentGiven: true }, { consentGiven: true }],
                });
                setBulkOpen(true);
              }}
              disabled={!user || !canAdd}
            >
              Bulk Add
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setAddOpen(true)} disabled={!user || !canAdd}>
              Add Contact
            </Button>
          </Space>
        </PageHeader>

        {!user && (
          <Alert
            type="info"
            showIcon
            message="Sign in to view or import contacts"
            action={
              <Link href="/login">
                <Button size="small" type="primary">Sign In</Button>
              </Link>
            }
          />
        )}


        <Card className="neu-card" variant="borderless">
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              {
                key: 'contacts',
                label: `Contacts (${serverTable.total})`,
                children: (
                  <Space direction="vertical" size={14} style={{ width: '100%' }}>
                    <Space wrap>
                      <Input
                        prefix={<SearchOutlined />}
                        placeholder="Search name or mobile..."
                        aria-label="Search contacts"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        style={{ width: 260 }}
                        allowClear
                      />
                      <Select
                        allowClear
                        placeholder="Filter by group..."
                        aria-label="Filter contacts by group"
                        style={{ width: 220 }}
                        value={groupFilter}
                        onChange={(val) => setGroupFilter(val ?? null)}
                        options={groups.map((g) => ({
                          value: Number(g.id),
                          label: `${g.name} (${g.member_count})`,
                        }))}
                      />
                      <Select
                        aria-label="Filter contacts by consent status"
                        style={{ width: 170 }}
                        value={consentFilter}
                        onChange={setConsentFilter}
                        options={[
                          { value: 'all', label: 'All Statuses' },
                          { value: 'consented', label: 'Consented' },
                          { value: 'opted_out', label: 'Opted Out' },
                        ]}
                      />
                    </Space>

                    {selectedContactIds.length > 0 && (
                      <Alert
                        type="info"
                        showIcon
                        message={
                          <Space wrap align="center" size={10}>
                            <Text strong>{selectedContactIds.length} contact(s) selected</Text>
                            <Input
                              size="small"
                              placeholder="Enter new group name..."
                              value={groupName}
                              onChange={(e) => setGroupName(e.target.value)}
                              style={{ width: 220 }}
                            />
                            <Button
                              size="small"
                              type="primary"
                              onClick={handleCreateGroup}
                              disabled={!user || !canAdd}
                            >
                              Create Group
                            </Button>
                            <Button size="small" onClick={() => setActiveTab('groups')}>
                              Open Contact Groups
                            </Button>
                            <Button size="small" type="link" onClick={() => setSelectedContactIds([])}>
                              Clear
                            </Button>
                          </Space>
                        }
                      />
                    )}

                      <AppTable
                        tableId="contacts-list"
                        size="small"
                        rowKey={(rec) => Number(rec.id)}
                        loading={serverTable.loading || loading}
                        serverPagination={serverTable.tableParams}
                        onTableChange={serverTable.handleTableChange}
                        dataSource={serverTable.items.filter((c) => {
                          if (consentFilter === 'consented') return !c.is_opted_out;
                          if (consentFilter === 'opted_out') return Boolean(c.is_opted_out);
                          return true;
                        })}
                        rowSelection={{
                          selectedRowKeys: selectedContactIds,
                          onChange: (keys) => setSelectedContactIds(keys.map(Number)),
                        }}
                        columns={[
                          { title: 'Name', dataIndex: 'full_name', render: (n) => <Text strong>{n}</Text> },
                          { title: 'Phone', dataIndex: 'mobile_number' },
                          {
                            title: 'Details',
                            dataIndex: 'custom_data',
                            render: (cd) => {
                              const entries = Object.entries(cd || {}).filter(([k]) => !k.startsWith('_'));
                              if (entries.length === 0) return <Text type="secondary">—</Text>;
                              return (
                                <Text style={{ fontSize: 12.5, color: 'var(--neu-muted)' }}>
                                  {entries.map(([k, v]) => `${k}: ${v}`).join(' · ')}
                                </Text>
                              );
                            },
                          },
                          {
                            title: 'Consent & Opt-Out',
                            render: (_, rec) => (
                              <Space size={8} wrap>
                                <Switch
                                  size="small"
                                  aria-label={`Opt out ${rec.full_name}`}
                                  checked={rec.is_opted_out}
                                  disabled={!canEdit}
                                  onChange={(checked) => handleToggleOptOut(rec, checked)}
                                />
                                {rec.is_opted_out ? (
                                  <span className="neu-badge neu-badge--danger">Opted Out</span>
                                ) : rec.consent_given ? (
                                  <span className="neu-badge neu-badge--success">Consented</span>
                                ) : (
                                  <span className="neu-badge neu-badge--warning">No Consent</span>
                                )}
                              </Space>
                            ),
                          },
                          {
                            title: 'Action',
                            render: (_, rec) => (
                              <Space>
                                <Button
                                  size="small"
                                  aria-label={`Edit contact ${rec.full_name}`}
                                  icon={<EditOutlined />}
                                  disabled={!canEdit}
                                  onClick={() => openEditModal(rec)}
                                />
                                <Button
                                  size="small"
                                  danger
                                  aria-label={`Deactivate contact ${rec.full_name}`}
                                  icon={<DeleteOutlined />}
                                  disabled={!canDelete}
                                  onClick={() => handleDeactivate(rec.id)}
                                />
                              </Space>
                            ),
                          },
                        ]}
                      />
                  </Space>
                ),
              },
              {
                key: 'excel',
                label: 'Upload & Validate (.xlsx / .csv)',
                children: (
                  <Space direction="vertical" size={14} style={{ width: '100%' }}>
                    <Space wrap>
                      <label className={`button button--compact${canImport ? '' : ' disabled'}`} style={{ cursor: canImport ? 'pointer' : 'not-allowed', opacity: canImport ? 1 : 0.5 }}>
                        <UploadOutlined />
                        <span>Choose .xlsx or .csv File</span>
                        <input
                          type="file"
                          accept=".xlsx,.csv"
                          style={{ display: 'none' }}
                          onChange={handleExcelFileSelected}
                          disabled={!user || !canImport}
                        />
                      </label>
                      {excelValidation && canImport && (
                        <Button
                          type="primary"
                          icon={<FileExcelOutlined />}
                          loading={importingExcel}
                          disabled={isCoolingDown}
                          onClick={handleConfirmImport}
                        >
                          {cooldownLabel || `Import ${excelValidation.validRows} Valid Rows`}
                        </Button>
                      )}
                    </Space>
                    <Text type="secondary" style={{ fontSize: 12.5 }}>
                      Validation checks: required name &amp; fields, 10–15 digit phone (no repeating patterns like 9999999999 or 8787878787), and no duplicates.
                    </Text>

                    {excelValidation && (
                      <>
                        <ExcelHeaderNotice
                          headerRow={excelValidation.headerRow || 1}
                          skippedRows={excelValidation.skippedRows || []}
                          headers={excelValidation.headers || []}
                          mobileColumn={excelValidation.mobileColumn || null}
                          loading={importingExcel}
                          onChangeHeaderRow={(nextRow) => {
                            if (selectedExcelFile) {
                              validateExcelFile(selectedExcelFile, nextRow);
                            }
                          }}
                        />
                        <Alert
                          type={excelValidation.invalidRows > 0 ? 'warning' : 'success'}
                          showIcon
                          message={`Total: ${excelValidation.totalRows} · Valid: ${excelValidation.validRows} · Invalid: ${excelValidation.invalidRows}`}
                        />
                          <AppTable
                            tableId="contacts-excel-preview"
                            size="small"
                            rowKey="rowNumber"
                            pagination={false}
                            dataSource={excelValidation.previewRows}
                            columns={[
                              { title: 'Row', dataIndex: 'rowNumber', width: 70 },
                              { title: 'Name', dataIndex: 'fullName' },
                              { title: 'Mobile', dataIndex: 'mobileNumber' },
                              {
                                title: 'Status',
                                dataIndex: 'valid',
                                render: (ok) =>
                                  ok ? (
                                    <Tag icon={<CheckCircleOutlined />} color="green">Valid</Tag>
                                  ) : (
                                    <Tag icon={<CloseCircleOutlined />} color="red">Invalid</Tag>
                                  ),
                              },
                              {
                                title: 'Reasons',
                                dataIndex: 'reasons',
                                render: (reasons) => (reasons?.length ? reasons.join('; ') : 'Ready'),
                              },
                            ]}
                          />
                      </>
                    )}
                  </Space>
                ),
              },
              {
                key: 'groups',
                label: `Contact Groups (${groups.length})`,
                children: (
                  <Space direction="vertical" size={14} style={{ width: '100%' }}>
                    <Space wrap style={{ width: '100%' }}>
                      <Input
                        placeholder="New group name..."
                        value={groupName}
                        onChange={(e) => setGroupName(e.target.value)}
                        style={{ width: 220 }}
                      />
                      <Select
                        mode="multiple"
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        placeholder="Select contacts to add..."
                        style={{ minWidth: 320, flex: 1 }}
                        value={selectedContactIds}
                        onChange={(vals) => setSelectedContactIds(vals.map(Number))}
                        options={allContacts.map((c) => ({
                          value: Number(c.id),
                          label: `${c.full_name} (${c.mobile_number})`,
                        }))}
                      />
                      <Button type="primary" onClick={handleCreateGroup} disabled={!user || !canAdd}>
                        Create Group ({selectedContactIds.length} selected)
                      </Button>
                    </Space>
                    <Input
                      allowClear
                      prefix={<SearchOutlined />}
                      placeholder="Search groups..."
                      value={groupSearch}
                      onChange={(e) => setGroupSearch(e.target.value)}
                      style={{ maxWidth: 320 }}
                    />
                      <AppTable
                        tableId="contacts-groups"
                        size="small"
                        rowKey={(rec) => Number(rec.id)}
                        pagination={{ pageSize: 10, showSizeChanger: true }}
                        dataSource={groups.filter((g) => {
                          const q = groupSearch.trim().toLowerCase();
                          return !q || String(g.name || '').toLowerCase().includes(q);
                        })}
                        columns={[
                          { title: 'Group Name', dataIndex: 'name' },
                          { title: 'Members', dataIndex: 'member_count', render: (c) => <Tag color="purple">{c}</Tag> },
                          {
                            title: 'Created',
                            dataIndex: 'created_at',
                            render: (v) => formatDateTime(v),
                          },
                          {
                            title: 'Actions',
                            render: (_, g) => (
                              <Space>
                                <Button
                                  size="small"
                                  disabled={!canEdit}
                                  onClick={() => openManageMembers(g)}
                                >
                                  Members
                                </Button>
                                <Button
                                  size="small"
                                  icon={<EditOutlined />}
                                  disabled={!canEdit}
                                  aria-label={`Rename group ${g.name}`}
                                  onClick={() => {
                                    setEditingGroup(g);
                                    setEditGroupName(g.name);
                                  }}
                                >
                                  Rename
                                </Button>
                                <Button
                                  size="small"
                                  danger
                                  icon={<DeleteOutlined />}
                                  disabled={!canDelete}
                                  aria-label={`Delete group ${g.name}`}
                                  onClick={() => handleDeleteGroup(g)}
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
        </Card>
      </Space>
      )}

      <Modal
        open={addOpen}
        onCancel={() => setAddOpen(false)}
        onOk={() => form.submit()}
        title="Add Contact"
      >
        <Form form={form} layout="vertical" onFinish={handleAddContact} initialValues={{ consentGiven: true }}>
          <Form.Item label="Full Name" name="fullName" rules={[{ required: true, whitespace: true, message: 'Full name is required' }]}>
            <Input placeholder="Enter full name" />
          </Form.Item>
          <Form.Item
            label="Mobile Number"
            name="mobileNumber"
            extra="Enter 10 digits or include country code (e.g. +919876543210 or +14155551234)."
            rules={[
              { required: true, message: 'Mobile number is required' },
              {
                validator: (_, val) => {
                  const digits = String(val || '').replace(/[\s()-]/g, '').replace(/^\+/, '');
                  if (!/^[0-9]{10,15}$/.test(digits)) {
                    return Promise.reject(new Error('Must be 10–15 digits'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Input placeholder="10–15 digits (optional +country code)" />
          </Form.Item>
          <Form.Item label="Email" name="email">
            <Input placeholder="Optional email" />
          </Form.Item>
          {dynamicFields.map((f) => (
            <Form.Item
              key={f.id}
              label={f.label}
              name={f.field_key}
              valuePropName={f.field_type === 'checkbox' ? 'checked' : 'value'}
              rules={[{ required: f.is_required }]}
            >
              {renderDynamicFieldInput(f)}
            </Form.Item>
          ))}
          <Form.Item label="Opt-in Consent Recorded" name="consentGiven" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={Boolean(editingContact)}
        onCancel={() => setEditingContact(null)}
        onOk={() => editForm.submit()}
        title={editingContact ? `Edit Contact: ${editingContact.full_name}` : 'Edit Contact'}
      >
        <Form form={editForm} layout="vertical" onFinish={handleEditContact}>
          <Form.Item label="Full Name" name="fullName" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item label="Mobile Number" name="mobileNumber" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item label="Email" name="email">
            <Input />
          </Form.Item>
          {dynamicFields.map((f) => (
            <Form.Item
              key={f.id}
              label={f.label}
              name={f.field_key}
              valuePropName={f.field_type === 'checkbox' ? 'checked' : 'value'}
              rules={[{ required: f.is_required }]}
            >
              {renderDynamicFieldInput(f)}
            </Form.Item>
          ))}
        </Form>
      </Modal>

      <Modal
        open={bulkOpen}
        width={860}
        onCancel={() => setBulkOpen(false)}
        onOk={() => bulkForm.submit()}
        title="Bulk Add Multiple Contacts"
      >
        <Form form={bulkForm} layout="vertical" onFinish={handleBulkAddContacts}>
          <Form.List name="contacts">
            {(fields, { add, remove }) => (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {fields.map(({ key, name, ...restField }, idx) => (
                  <Card
                    key={key}
                    size="small"
                    variant="borderless"
                    className="inset"
                    title={`Contact #${idx + 1}`}
                    extra={
                      fields.length > 1 ? (
                        <Button
                          size="small"
                          danger
                          icon={<MinusCircleOutlined />}
                          aria-label={`Remove row ${idx + 1}`}
                          onClick={() => remove(name)}
                        />
                      ) : null
                    }
                  >
                    <Row gutter={[12, 8]}>
                      <Col xs={24} md={8}>
                        <Form.Item {...restField} label="Full Name" name={[name, 'fullName']} rules={[{ required: true }]}>
                          <Input placeholder="Full name" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item {...restField} label="Mobile Number" name={[name, 'mobileNumber']} rules={[{ required: true }]}>
                          <Input placeholder="10-15 digits" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item {...restField} label="Email" name={[name, 'email']}>
                          <Input placeholder="Optional email" />
                        </Form.Item>
                      </Col>
                      {dynamicFields.map((df) => (
                        <Col xs={24} md={8} key={df.id}>
                          <Form.Item
                            {...restField}
                            label={df.label}
                            name={[name, df.field_key]}
                            valuePropName={df.field_type === 'checkbox' ? 'checked' : 'value'}
                            rules={[{ required: df.is_required }]}
                          >
                            {renderDynamicFieldInput(df)}
                          </Form.Item>
                        </Col>
                      ))}
                    </Row>
                  </Card>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ consentGiven: true })} block>
                  Add Another Contact Row
                </Button>
              </Space>
            )}
          </Form.List>
        </Form>
      </Modal>

      {/* Manage Group Members Modal */}
      <Modal
        open={Boolean(managingGroup)}
        width={560}
        onCancel={() => setManagingGroup(null)}
        onOk={handleSaveGroupMembers}
        confirmLoading={savingMembers}
        title={managingGroup ? `Members — ${managingGroup.name}` : 'Manage Group Members'}
        okText="Save Members"
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Text type="secondary">
            Search and select contacts to include in this group ({groupMemberIds.length} selected).
          </Text>
          <Select
            mode="multiple"
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: '100%' }}
            placeholder="Search contacts by name or phone..."
            value={groupMemberIds}
            onChange={(vals) => setGroupMemberIds(vals.map(Number))}
            options={allContacts.map((c) => ({
              value: Number(c.id),
              label: `${c.full_name} (${c.mobile_number})`,
            }))}
          />
        </Space>
      </Modal>

      {/* Rename Group Modal */}
      <Modal
        open={Boolean(editingGroup)}
        onCancel={() => { setEditingGroup(null); setEditGroupName(''); }}
        onOk={handleRenameGroup}
        title={editingGroup ? `Rename Group: ${editingGroup.name}` : 'Rename Group'}
        okText="Save"
      >
        <Input
          value={editGroupName}
          onChange={(e) => setEditGroupName(e.target.value)}
          placeholder="New group name"
          maxLength={150}
          onPressEnter={handleRenameGroup}
          autoFocus
        />
      </Modal>
    </AppShell>
  );
}
