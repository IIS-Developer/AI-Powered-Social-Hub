'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  TableOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Checkbox,
  Collapse,
  Col,
  InputNumber,
  Radio,
  Row,
  Space,
  Switch,
  Typography,
} from 'antd';
import { FIELD_TYPES, PERMISSIONS } from '@social-hub/shared';
import AppShell from '../../../components/AppShell';
import ModuleDisabledState, { useIsModuleEnabled } from '../../../components/ModuleDisabledState';
import { useAuth } from '../../../context/AuthContext';
import { apiDownloadBlob, apiRequest, getCachedResponse } from '../../../services/apiClient';
import { hasPermission } from '../../../lib/permissions';
import { normalizeKey } from '../../../lib/format';
import { applyFieldErrors, notifyApiError } from '../../../lib/notify';

import {
  ActionButton,
  AppButton,
  AppForm,
  AppInput,
  AppSelect,
  AppTable,
  ExportDataButton,
  FieldRow,
  FilterBar,
  FormModal,
  IconActionButton,
  PageContainer,
  PageToolbar,
  SearchInput,
  StatusTag,
} from '../../../components/shared';
const { Title, Text, Paragraph } = Typography;

export default function DynamicFieldsPage() {
  const { user, clientsList, authReady } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';
  const [selectedClientId, setSelectedClientId] = useState(null);
  const fieldsEnabled = useIsModuleEnabled('dynamic_fields');
  const canAdd = hasPermission(user, PERMISSIONS.DYNAMIC_FIELDS_ADD);
  const canEdit = hasPermission(user, PERMISSIONS.DYNAMIC_FIELDS_EDIT);
  const [fields, setFields] = useState([]);
  const [fieldSearch, setFieldSearch] = useState('');
  const [fieldTypeFilter, setFieldTypeFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingField, setEditingField] = useState(null);
  const [selectedFieldType, setSelectedFieldType] = useState('text');
  const [form] = AppForm.useForm();
  const [editForm] = AppForm.useForm();

  useEffect(() => {
    if (!isSuperAdmin || !clientsList.length) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setSelectedClientId((prev) => {
      if (prev && clientsList.some((c) => Number(c.id) === Number(prev))) return prev;
      if (typeof window !== 'undefined') {
        const q = Number(new URLSearchParams(window.location.search).get('clientId'));
        if (q && clientsList.some((c) => Number(c.id) === q)) return q;
      }
      return Number(clientsList[0].id);
    });
    });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, clientsList]);  

  const targetClientOpt = isSuperAdmin && selectedClientId ? { clientId: selectedClientId } : {};

  const loadFields = useCallback(async () => {
    if (!user) return;
    if (isSuperAdmin && !selectedClientId) return;
    const opts = {
      auth: true,
      ...(isSuperAdmin && selectedClientId ? { clientId: selectedClientId } : {}),
    };
    const cached = getCachedResponse('/config/fields', { ...opts, allowStale: true });
    if (cached) {
      setFields(cached.data?.data || []);
      setLoading(false);
      if (!cached.isStale) return;
    } else {
      setLoading(true);
    }
    try {
      const res = await apiRequest('/config/fields', { ...opts, fresh: Boolean(cached?.isStale) });
      setFields(res.data || []);
    } catch (err) {
      if (!cached) notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, [user, isSuperAdmin, selectedClientId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadFields();
    });
    return () => {
      active = false;
    };
  }, [loadFields]);
  
  const handleAddField = async (values) => {
    try {
      const optionsList =
        values.optionsText
          ? values.optionsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;

      await apiRequest('/config/fields', {
        method: 'POST',
        auth: true,
        ...targetClientOpt,
        body: {
          fieldKey: normalizeKey(values.field_key || values.label),
          label: values.label.trim(),
          fieldType: values.field_type,
          isRequired: Boolean(values.is_required),
          placeholder: values.placeholder || '',
          allowExcelImport: values.allow_excel_import !== false,
          allowPdfMapping: values.allow_pdf_mapping !== false,
          displayOrder: fields.length + 1,
          options: optionsList,
        },
      });
      form.resetFields();
      setSelectedFieldType('text');
      setModalOpen(false);
      await loadFields();
    } catch (err) {
      if (!applyFieldErrors(form, err, { fieldKey: 'field_key' })) {
        notifyApiError(err);
      }
    }
  };

  const toggleActive = async (rec) => {
    try {
      await apiRequest(`/config/fields/${rec.id}`, {
        method: 'PUT',
        auth: true,
        ...targetClientOpt,
        body: { isActive: !rec.is_active },
      });
      await loadFields();
    } catch (err) {
      if (!applyFieldErrors(editForm, err, { fieldKey: 'field_key' })) {
        notifyApiError(err);
      }
    }
  };

  const openEditField = (rec) => {
    setEditingField(rec);
    editForm.setFieldsValue({
      field_key: rec.field_key,
      label: rec.label,
      placeholder: rec.placeholder || '',
      defaultValue: rec.default_value || '',
      is_required: Boolean(rec.is_required),
      allow_excel_import: rec.allow_excel_import !== false,
      allow_pdf_mapping: rec.allow_pdf_mapping !== false,
      optionsText: (rec.options || []).map((o) => o.label || o.value).join(', '),
    });
  };

  const handleUpdateField = async (values) => {
    if (!editingField) return;
    try {
      const needsOptions = editingField.field_type === 'dropdown' || editingField.field_type === 'radio';
      const optionsList =
        needsOptions && values.optionsText
          ? values.optionsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      await apiRequest(`/config/fields/${editingField.id}`, {
        method: 'PUT',
        auth: true,
        ...targetClientOpt,
        body: {
          label: values.label.trim(),
          placeholder: values.placeholder || '',
          defaultValue: values.defaultValue || '',
          isRequired: Boolean(values.is_required),
          allowExcelImport: values.allow_excel_import !== false,
          allowPdfMapping: values.allow_pdf_mapping !== false,
          ...(optionsList ? { options: optionsList } : {}),
        },
      });
      setEditingField(null);
      await loadFields();
    } catch (err) {
      if (!applyFieldErrors(editForm, err, { fieldKey: 'field_key' })) {
        notifyApiError(err);
      }
    }
  };

  const handleDownloadSampleExcel = async () => {
    try {
      const blob = await apiDownloadBlob('/config/excel-template/client', { auth: true, ...targetClientOpt });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'client-contacts-sample.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (!applyFieldErrors(editForm, err, { fieldKey: 'field_key' })) {
        notifyApiError(err);
      }
    }
  };

  const activeFields = fields.filter((f) => f.is_active);

  return (
    <AppShell>
      {!fieldsEnabled ? (
        <ModuleDisabledState featureName="Custom Fields" />
      ) : (
      <PageContainer>
        <PageToolbar
          left={
            <FilterBar>
              <SearchInput
                placeholder="Search field label or key..."
                value={fieldSearch}
                onChange={(e) => setFieldSearch(e.target.value)}
              />
              <AppSelect
                value={fieldTypeFilter}
                onChange={setFieldTypeFilter}
                style={{ width: 140 }}
                options={[
                  { label: 'All Types', value: 'all' },
                  ...Array.from(new Set(fields.map((f) => String(f.field_type || '').toLowerCase()).filter(Boolean))).map((t) => ({
                    label: t.toUpperCase(),
                    value: t,
                  })),
                ]}
              />
              <Text type="secondary" style={{ fontSize: 12.5 }}>
                {fields.length} fields
              </Text>
            </FilterBar>
          }
          right={
            <>
              {isSuperAdmin && (
                <AppSelect
                  style={{ minWidth: 220 }}
                  placeholder="Select organization"
                  aria-label="Select organization for custom fields"
                  value={selectedClientId}
                  onChange={(v) => setSelectedClientId(v)}
                  options={clientsList.map((c) => ({
                    value: Number(c.id),
                    label: `${c.name} (${c.client_code})`,
                  }))}
                />
              )}
              <ExportDataButton
                iconOnly
                tooltipTitle="Export Custom Fields"
                tooltipDescription="Download configured custom field definitions as Excel (.xlsx) or PDF."
                filename="custom-fields"
                title="Custom Fields"
                columns={[
                  { key: 'label', header: 'Label' },
                  { key: 'field_key', header: 'Field Key' },
                  { key: 'field_type', header: 'Type' },
                  { key: 'is_required', header: 'Required' },
                  { key: 'status', header: 'Status' },
                ]}
                rows={fields.map((f) => ({
                  label: f.label,
                  field_key: f.field_key,
                  field_type: f.field_type,
                  is_required: f.is_required ? 'Yes' : 'No',
                  status: f.is_active ? 'Active' : 'Inactive',
                }))}
              />
              <IconActionButton
                icon={<DownloadOutlined />}
                title="Sample Excel (.xlsx)"
                description="Download a sample Excel sheet containing all active custom field columns."
                onClick={handleDownloadSampleExcel}
                disabled={!user || (isSuperAdmin && !selectedClientId)}
                disabledReason={isSuperAdmin && !selectedClientId ? 'Select an organization first.' : 'Sign in to download sample.'}
              />
              <IconActionButton
                variant="primary"
                icon={<PlusOutlined />}
                title="Add Custom Field"
                description="Create a new contact field for Excel imports and PDF template mapping."
                onClick={() => {
                  form.resetFields();
                  setSelectedFieldType('text');
                  setModalOpen(true);
                }}
                disabled={!user || !canAdd}
                disabledReason={!canAdd ? 'Requires field creation permission.' : 'Sign in to add fields.'}
              />
            </>
          }
        />

        {authReady && !user && (
          <Alert
            type="info"
            showIcon
            message="Sign in to view and manage custom fields"
            action={
              <Link href="/login">
                <ActionButton size="small">Sign In</ActionButton>
              </Link>
            }
          />
        )}

        <Row gutter={[16, 16]}>
          <Col xs={24} lg={14} style={{ minWidth: 0 }}>
            <AppTable
              tableId="dynamic-fields-list"
              size="small"
              rowKey="id"
              loading={loading}
              dataSource={fields.filter((f) => {
                const q = fieldSearch.trim().toLowerCase();
                if (q) {
                  const hay = `${f.label || ''} ${f.field_key || ''}`.toLowerCase();
                  if (!hay.includes(q)) return false;
                }
                if (fieldTypeFilter !== 'all' && String(f.field_type || '').toLowerCase() !== fieldTypeFilter) {
                  return false;
                }
                return true;
              })}
              columns={[
                {
                  title: 'Field',
                  dataIndex: 'label',
                  render: (label, rec) => (
                    <div>
                      <Text strong>{label}</Text>
                      <div style={{ fontSize: 12, color: 'var(--neu-muted)' }}>
                        <code>{rec.field_key}</code>
                        {rec.is_required ? ' · Required' : ''}
                      </div>
                    </div>
                  ),
                },
                { title: 'Type', dataIndex: 'field_type', render: (t) => <StatusTag value={t} /> },
                {
                  title: 'Active',
                  dataIndex: 'is_active',
                  sorter: false,
                  render: (active, rec) => (
                    <Switch
                      size="small"
                      aria-label={`Toggle ${rec.label} active`}
                      checked={active}
                      disabled={!canEdit}
                      onChange={() => toggleActive(rec)}
                    />
                  ),
                },
                {
                  title: 'Edit',
                  render: (_, rec) => (
                    <IconActionButton
                      size="small"
                      icon={<EditOutlined />}
                      title="Edit Custom Field"
                      description="Update this field's label, type, or PDF/contact visibility."
                      aria-label={`Edit ${rec.label}`}
                      disabled={!canEdit}
                      disabledReason="Requires custom field edit permission."
                      onClick={() => openEditField(rec)}
                    />
                  ),
                },
              ]}
            />
          </Col>

          <Col xs={24} lg={10} style={{ minWidth: 0 }}>
            <div className="neu-table-surface" style={{ padding: 14 }}>
              <Text strong style={{ fontSize: 14, display: 'block', marginBottom: 10 }}>
                Contact Form Preview
              </Text>
              <AppForm layout="vertical">
                {activeFields.map((f) => (
                  <AppForm.Item key={f.id} label={f.label} required={f.is_required} style={{ marginBottom: 10 }}>
                    {f.field_type === 'textarea' ? (
                      <AppInput.TextArea rows={2} placeholder={f.placeholder || ''} />
                    ) : f.field_type === 'number' ? (
                      <InputNumber style={{ width: '100%' }} placeholder={f.placeholder || ''} />
                    ) : f.field_type === 'date' ? (
                      <AppInput type="date" />
                    ) : f.field_type === 'dropdown' ? (
                      <AppSelect
                        placeholder={f.placeholder || 'Select option'}
                        options={(f.options || []).map((o) => ({ value: o.value, label: o.label }))}
                      />
                    ) : f.field_type === 'radio' ? (
                      <Radio.Group options={(f.options || []).map((o) => ({ value: o.value, label: o.label }))} />
                    ) : f.field_type === 'checkbox' ? (
                      <Checkbox>{f.placeholder || f.label}</Checkbox>
                    ) : (
                      <AppInput placeholder={f.placeholder || ''} />
                    )}
                  </AppForm.Item>
                ))}
                {activeFields.length === 0 && (
                  <Text type="secondary">No active custom fields yet.</Text>
                )}
              </AppForm>
              <div className="inset" style={{ marginTop: 10, padding: '8px 10px' }}>
                <Text style={{ fontSize: 12, color: 'var(--neu-muted)' }}>
                  <TableOutlined style={{ marginRight: 6 }} />
                  Excel headers:{' '}
                  {[
                    'full_name',
                    'mobile_number',
                    'email',
                    ...activeFields.filter((f) => f.allow_excel_import).map((f) => f.field_key),
                  ].join(', ')}
                </Text>
              </div>
            </div>
          </Col>
        </Row>
      </PageContainer>
      )}

      <FormModal
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={() => form.submit()}
        title="Create Dynamic Field"
      >
        <AppForm
          form={form}
          layout="vertical"
          onFinish={handleAddField}
          initialValues={{ field_type: 'text', allow_excel_import: true, allow_pdf_mapping: true }}
        >
          <FieldRow>
            <AppForm.Item label="Field Label" name="label" rules={[{ required: true }]}>
              <AppInput placeholder="e.g. Polling Station Code" />
            </AppForm.Item>
            <AppForm.Item label="Field Type" name="field_type" rules={[{ required: true }]}>
              <AppSelect
                onChange={(v) => setSelectedFieldType(v)}
                options={FIELD_TYPES.filter((t) => t.mvp).map((t) => ({
                  value: t.key,
                  label: t.label,
                }))}
              />
            </AppForm.Item>
          </FieldRow>
          {(selectedFieldType === 'dropdown' || selectedFieldType === 'radio') && (
            <AppForm.Item label="Options (comma-separated)" name="optionsText" rules={[{ required: true }]}>
              <AppInput placeholder="e.g. Option A, Option B, Option C" />
            </AppForm.Item>
          )}
          <Space size={24}>
            <AppForm.Item label="Required" name="is_required" valuePropName="checked">
              <Switch />
            </AppForm.Item>
          </Space>
          <Collapse
            size="small"
            items={[{
              key: 'adv',
              label: 'Advanced (Excel / PDF / placeholder)',
              children: (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <AppForm.Item label="Placeholder" name="placeholder" style={{ marginBottom: 0 }}>
                    <AppInput placeholder="Optional input hint" />
                  </AppForm.Item>
                  <Space size={24}>
                    <AppForm.Item label="Excel Import" name="allow_excel_import" valuePropName="checked" style={{ marginBottom: 0 }}>
                      <Switch />
                    </AppForm.Item>
                    <AppForm.Item label="PDF Mapping" name="allow_pdf_mapping" valuePropName="checked" style={{ marginBottom: 0 }}>
                      <Switch />
                    </AppForm.Item>
                  </Space>
                </Space>
              ),
            }]}
          />
        </AppForm>
      </FormModal>

      <FormModal
        open={Boolean(editingField)}
        onCancel={() => setEditingField(null)}
        onOk={() => editForm.submit()}
        title={editingField ? `Edit Dynamic Field: ${editingField.label}` : 'Edit Dynamic Field'}
      >
        <AppForm form={editForm} layout="vertical" onFinish={handleUpdateField}>
          <FieldRow>
            <AppForm.Item label="Unique Field Key (locked)" name="field_key">
              <AppInput disabled />
            </AppForm.Item>
            <AppForm.Item label="Field Label" name="label" rules={[{ required: true }]}>
              <AppInput />
            </AppForm.Item>
          </FieldRow>
          {(editingField?.field_type === 'dropdown' || editingField?.field_type === 'radio') && (
            <AppForm.Item label="Options (comma-separated)" name="optionsText" rules={[{ required: true }]}>
              <AppInput placeholder="e.g. Option A, Option B, Option C" />
            </AppForm.Item>
          )}
          <AppForm.Item label="Required" name="is_required" valuePropName="checked">
            <Switch />
          </AppForm.Item>
          <Collapse
            size="small"
            items={[{
              key: 'edit-adv',
              label: 'Advanced Options',
              children: (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <AppForm.Item label="Placeholder" name="placeholder" style={{ marginBottom: 0 }}>
                    <AppInput />
                  </AppForm.Item>
                  <AppForm.Item label="Default Value" name="defaultValue" style={{ marginBottom: 0 }}>
                    <AppInput />
                  </AppForm.Item>
                  <Space size={24}>
                    <AppForm.Item label="Excel Import" name="allow_excel_import" valuePropName="checked" style={{ marginBottom: 0 }}>
                      <Switch />
                    </AppForm.Item>
                    <AppForm.Item label="PDF Mapping" name="allow_pdf_mapping" valuePropName="checked" style={{ marginBottom: 0 }}>
                      <Switch />
                    </AppForm.Item>
                  </Space>
                </Space>
              ),
            }]}
          />
        </AppForm>
      </FormModal>
    </AppShell>
  );
}
