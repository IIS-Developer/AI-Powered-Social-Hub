'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CopyOutlined,
  DatabaseOutlined,
  EditOutlined,
  GlobalOutlined,
  MenuOutlined,
  MessageOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Card,
  Col,
  Row,
  Segmented,
  Space,
  Spin,
  Switch,
  Typography,
} from 'antd';
import AppShell from '../../../components/AppShell';
import LandingPageEditor from '../../../components/LandingPageEditor';
import SidebarAccessEditor from '../../../components/SidebarAccessEditor';
import AdminDataBackupTab from '../../../components/super-admin/AdminDataBackupTab';
import { useAuth } from '../../../context/AuthContext';
import { useSessionTab } from '../../../hooks/useSessionTab';
import { apiRequest, getCachedResponse } from '../../../services/apiClient';
import { hasPermission } from '../../../lib/permissions';
import { applyFieldErrors, notifyApiError, notifySuccess, notifyWarning } from '../../../lib/notify';
import { PERMISSIONS } from '@social-hub/shared';

import {
  ActionButton,
  AppButton,
  AppForm,
  AppInput,
  AppSelect,
  ConfirmDeleteButton,
  EmptyState,
  FormModal,
  IconActionButton,
  PageContainer,
  PageToolbar,
  StatusTag,
} from '../../../components/shared';
const { Text } = Typography;

function renderPreview(text, values) {
  const merged = values || {};
  // Missing/empty values keep the raw {field_key} tag — never inject fake data.
  return String(text || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => merged[k] || `{${k}}`);
}

function getTemplateText(t) {
  const raw = t?.body ?? t?.message ?? t?.message_body ?? '';
  // Field store must only ever hold primitives — an object here makes
  // rc-field-form's isEqual walk a circular structure and warn.
  return typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
}

function renderHighlightedBody(text) {
  const parts = String(text || '').split(/(\{[a-zA-Z0-9_]+\})/g);
  return parts.map((part, idx) =>
    /^\{[a-zA-Z0-9_]+\}$/.test(part) ? (
      <span
        key={idx}
        style={{
          background: 'rgba(123, 104, 238, 0.14)',
          color: 'var(--neu-accent)',
          fontWeight: 600,
          borderRadius: 4,
          padding: '0 4px',
        }}
      >
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export default function SettingsPage() {
  const { user, activeClientId, authReady } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';
  const canEdit = hasPermission(user, PERMISSIONS.CAMPAIGNS_EDIT) || hasPermission(user, PERMISSIONS.CAMPAIGNS_ADD);

  const [templates, setTemplates] = useState([]);
  const [dynamicFields, setDynamicFields] = useState([]);
  const [sampleContact, setSampleContact] = useState(null);
  const [loading, setLoading] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState(null); // { mode: 'new'|'custom'|'clone', template }
  const [form] = AppForm.useForm();
  const [saving, setSaving] = useState(false);

  const [browseFilter, setBrowseFilter] = useState('all');
  const [activeTab, setActiveTab] = useSessionTab('settings_tab', 'templates', user?.id);
  const [translationsMap, setTranslationsMap] = useState({});
  const [activeLang, setActiveLang] = useState('en');
  const [translating, setTranslating] = useState(false);

  const cursorRef = useRef({ start: null, end: null });

  const loadData = useCallback(async () => {
    if (!user) return;
    const tplOpts = { auth: true, ...(isSuperAdmin ? { clientId: false } : {}) };
    const cachedTpl = getCachedResponse('/message-templates?includeInactive=true', { ...tplOpts, allowStale: true });
    const cachedFld = isSuperAdmin ? null : getCachedResponse('/config/fields', { auth: true, allowStale: true });
    const cachedCt = isSuperAdmin ? null : getCachedResponse('/contacts', { auth: true, allowStale: true });

    if (cachedTpl) {
      setTemplates(cachedTpl.data?.data || []);
    }
    if (cachedFld) {
      setDynamicFields((cachedFld.data?.data || []).filter((f) => f.is_active !== false));
    }
    if (cachedCt) {
      setSampleContact((cachedCt.data?.data || [])[0] || null);
    }

    const allFresh = Boolean(
      cachedTpl &&
        !cachedTpl.isStale &&
        (isSuperAdmin || (cachedFld && !cachedFld.isStale && cachedCt && !cachedCt.isStale))
    );
    if (cachedTpl) {
      setLoading(false);
      if (allFresh) return;
    } else {
      setLoading(true);
    }

    try {
      const [tplRes, fldRes, ctRes] = await Promise.all([
        apiRequest('/message-templates?includeInactive=true', {
          ...tplOpts,
          fresh: Boolean(cachedTpl?.isStale),
        }),
        isSuperAdmin
          ? Promise.resolve({ data: [] })
          : apiRequest('/config/fields', { auth: true, fresh: Boolean(cachedFld?.isStale) }).catch(() => ({ data: [] })),
        isSuperAdmin
          ? Promise.resolve({ data: [] })
          : apiRequest('/contacts', { auth: true, fresh: Boolean(cachedCt?.isStale) }).catch(() => ({ data: [] })),
      ]);
      setTemplates(tplRes.data || []);
      setDynamicFields((fldRes.data || []).filter((f) => f.is_active !== false));
      setSampleContact((ctRes.data || [])[0] || null);
    } catch (err) {
      if (!cachedTpl) notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, [user, isSuperAdmin]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const placeholderKeys = useMemo(() => {
    const base = ['full_name', 'mobile_number'];
    const custom = dynamicFields.map((f) => f.field_key).filter(Boolean);
    return Array.from(new Set([...base, ...custom]));
  }, [dynamicFields]);

  const mergedSampleValues = useMemo(() => {
    if (!sampleContact) return {};
    return {
      full_name: sampleContact.full_name || undefined,
      name: sampleContact.full_name || undefined,
      mobile_number: sampleContact.mobile_number || undefined,
      ...(sampleContact.custom_data || {}),
    };
  }, [sampleContact]);

  const previewBody = AppForm.useWatch('messageBody', form);

  const openEditor = (mode, template = null) => {
    const initialBody = getTemplateText(template);
    const initialLang = template?.language || 'en';
    const existingTranslations =
      template?.translations && typeof template.translations === 'object'
        ? { ...template.translations }
        : {};
    if (initialBody && !existingTranslations[initialLang]) {
      existingTranslations[initialLang] = initialBody;
    }
    setTranslationsMap(existingTranslations);
    setActiveLang(initialLang);
    setEditing({ mode, template });
    cursorRef.current = { start: initialBody.length, end: initialBody.length };
    form.setFieldsValue({
      name: mode === 'clone' ? `${template.name} (Custom)` : template?.name || '',
      messageBody: existingTranslations[initialLang] ?? initialBody,
      language: initialLang,
      isActive: template ? template.is_active !== false : true,
    });
    setEditorOpen(true);
  };

  const handleLanguageSwitch = async (targetLang) => {
    const currentText = String(form.getFieldValue('messageBody') || '');
    const updatedMap = { ...translationsMap, [activeLang]: currentText };
    setTranslationsMap(updatedMap);

    if (targetLang === activeLang) return;

    if (updatedMap[targetLang] && String(updatedMap[targetLang]).trim()) {
      setActiveLang(targetLang);
      form.setFieldsValue({ language: targetLang, messageBody: updatedMap[targetLang] });
      return;
    }

    const sourceLang = updatedMap.en && String(updatedMap.en).trim() ? 'en' : activeLang;
    const sourceText = String(updatedMap[sourceLang] || '').trim();
    if (!sourceText) {
      setActiveLang(targetLang);
      form.setFieldsValue({ language: targetLang, messageBody: '' });
      return;
    }

    setTranslating(true);
    try {
      const res = await apiRequest('/message-templates/translate', {
        method: 'POST',
        auth: true,
        body: { text: sourceText, sourceLang, targetLang },
      });
      const translatedText = res?.data?.translatedText || '';
      const missing = res?.data?.missingPlaceholders || [];
      setTranslationsMap({ ...updatedMap, [targetLang]: translatedText });
      setActiveLang(targetLang);
      form.setFieldsValue({ language: targetLang, messageBody: translatedText });
      if (missing.length > 0) {
        notifyWarning(
          'Review placeholders',
          `Translated, but these tags need manual verification: ${missing.join(', ')}`
        );
      }
    } catch (err) {
      setActiveLang(targetLang);
      form.setFieldsValue({ language: targetLang, messageBody: '' });
      notifyWarning(
        'Auto-translate unavailable',
        err?.message || 'You can type or paste the translation manually.'
      );
    } finally {
      setTranslating(false);
    }
  };

  const insertPlaceholderAtCursor = (key) => {
    const tag = `{${key}}`;
    const currentText = String(form.getFieldValue('messageBody') || '');
    const ta = document.getElementById('template-message-body-input');
    const len = currentText.length;
    const start =
      typeof ta?.selectionStart === 'number'
        ? ta.selectionStart
        : typeof cursorRef.current?.start === 'number'
          ? Math.min(cursorRef.current.start, len)
          : len;
    const end =
      typeof ta?.selectionEnd === 'number'
        ? ta.selectionEnd
        : typeof cursorRef.current?.end === 'number'
          ? Math.min(cursorRef.current.end, len)
          : start;

    const nextText = `${String(currentText.slice(0, start))}${tag}${String(currentText.slice(end))}`;
    const nextPos = start + tag.length;
    cursorRef.current = { start: nextPos, end: nextPos };
    form.setFieldsValue({ messageBody: nextText });

    requestAnimationFrame(() => {
      const el = document.getElementById('template-message-body-input');
      if (el) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleSave = async (values) => {
    setSaving(true);
    try {
      const finalTranslations = {
        ...translationsMap,
        [activeLang]: values.messageBody,
      };
      const payload = {
        name: values.name,
        body: values.messageBody,
        language: activeLang,
        translations: finalTranslations,
        isActive: values.isActive !== false,
      };
      const clientOpt = isSuperAdmin ? { clientId: false } : {};
      if (editing.mode === 'new') {
        const res = await apiRequest('/message-templates', { method: 'POST', auth: true, ...clientOpt, body: payload });
        notifySuccess('Template created', res?.message || `"${values.name}" is ready to use.`);
      } else if (editing.mode === 'clone') {
        await apiRequest(`/message-templates/${editing.template.id}/clone`, {
          method: 'POST',
          auth: true,
          body: payload,
        });
        notifySuccess('Template saved', 'Saved as a custom template — the premade template is unchanged.');
      } else {
        const res = await apiRequest(`/message-templates/${editing.template.id}`, {
          method: 'PUT',
          auth: true,
          ...clientOpt,
          body: {
            ...payload,
            ...(editing.template?.updated_at ? { expectedUpdatedAt: editing.template.updated_at } : {}),
          },
        });
        notifySuccess('Template updated', res?.message || `"${values.name}" updated.`);
      }
      setEditorOpen(false);
      setEditing(null);
      form.resetFields();
      await loadData();
    } catch (err) {
      if (err?.code === 'STALE_RECORD') {
        notifyApiError(err, {
          action: {
            label: 'Reload latest',
            onClick: async () => {
              await loadData();
              setEditorOpen(false);
              setEditing(null);
            },
          },
        });
      } else if (!applyFieldErrors(form, err)) {
        notifyApiError(err);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (t) => {
    try {
      await apiRequest(`/message-templates/${t.id}`, {
        method: 'DELETE',
        auth: true,
        ...(isSuperAdmin ? { clientId: false } : {}),
      });
      notifySuccess('Template deleted', `Template "${t.name}" deleted.`);
      await loadData();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const filtered = useMemo(() => {
    if (browseFilter === 'premade') return templates.filter((t) => t.is_premade);
    if (browseFilter === 'custom') return templates.filter((t) => !t.is_premade);
    return templates;
  }, [templates, browseFilter]);

  const editorTitle = editing
    ? editing.mode === 'new'
      ? isSuperAdmin
        ? 'New Platform Premade Template'
        : 'New Custom Template'
      : editing.mode === 'clone'
        ? `Customize Premade Template — ${editing.template?.name}`
        : `Edit Template — ${editing.template?.name}`
    : 'Template';

  return (
    <AppShell>
      <PageContainer>
        <PageToolbar
          left={
            isSuperAdmin ? (
              <Segmented
                size="small"
                value={activeTab}
                onChange={setActiveTab}
                options={[
                  { label: 'Message Templates', value: 'templates', icon: <MessageOutlined /> },
                  { label: 'Landing Page', value: 'landing', icon: <GlobalOutlined /> },
                  { label: 'Sidebar Access', value: 'sidebar-access', icon: <MenuOutlined /> },
                  { label: 'Data & Backup', value: 'data-backup', icon: <DatabaseOutlined /> },
                ]}
              />
            ) : (
              <Segmented
                size="small"
                value={browseFilter}
                onChange={setBrowseFilter}
                options={[
                  { label: `All (${templates.length})`, value: 'all' },
                  { label: `Premade (${templates.filter((t) => t.is_premade).length})`, value: 'premade' },
                  { label: `My Templates (${templates.filter((t) => !t.is_premade).length})`, value: 'custom' },
                ]}
              />
            )
          }
          right={
            canEdit && (!isSuperAdmin || activeTab === 'templates') ? (
              <IconActionButton
                variant="primary"
                icon={<PlusOutlined />}
                title={isSuperAdmin ? 'New Premade Template' : 'New Template'}
                description="Create a reusable WhatsApp message template with {field} placeholders."
                onClick={() => openEditor('new')}
              />
            ) : null
          }
        />

        {authReady && !user && <Alert type="info" showIcon message="Sign in to manage settings" />}

        {isSuperAdmin && activeTab === 'landing' ? (
          <LandingPageEditor />
        ) : isSuperAdmin && activeTab === 'sidebar-access' ? (
          <SidebarAccessEditor />
        ) : isSuperAdmin && activeTab === 'data-backup' ? (
          <AdminDataBackupTab />
        ) : (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              {isSuperAdmin && (
                <Text strong style={{ fontSize: 14 }}>
                  Platform Premade Templates ({templates.length})
                </Text>
              )}
              <Text type="secondary" style={{ fontSize: 12.5 }}>
                {isSuperAdmin
                  ? 'Changes here apply to platform premade templates offered to all workspaces.'
                  : 'Customize a premade template to save your own copy, or create a new custom one.'}
              </Text>
            </div>

            {loading ? (
              <div style={{ padding: 32, textAlign: 'center' }}><Spin /></div>
            ) : filtered.length === 0 ? (
              <EmptyState description="No templates found" />
            ) : (
              <Row gutter={[14, 14]}>
                {filtered.map((t) => {
                  const text = getTemplateText(t);
                  return (
                    <Col xs={24} lg={12} key={t.id} style={{ minWidth: 0 }}>
                      <Card
                        className="neu-card"
                        variant="borderless"
                        style={{ height: '100%' }}
                        styles={{ body: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, height: '100%' } }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                          <Text strong style={{ fontSize: 14.5, lineHeight: 1.35, color: 'var(--neu-heading)' }}>
                            {t.name}
                          </Text>
                          <Space size={6} style={{ flexShrink: 0 }}>
                            {t.is_premade ? (
                              <StatusTag value="Premade" label="Premade" color="blue" />
                            ) : (
                              <StatusTag value="My Custom" label="My Custom" color="green" />
                            )}
                            {t.is_active === false && <StatusTag value="Inactive" label="Inactive" />}
                          </Space>
                        </div>

                        <div
                          style={{
                            flex: 1,
                            fontSize: 13.5,
                            lineHeight: 1.5,
                            color: 'var(--neu-text)',
                            whiteSpace: 'pre-wrap',
                            display: '-webkit-box',
                            WebkitLineClamp: 3,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden',
                          }}
                        >
                          {text ? renderHighlightedBody(text) : <Text type="secondary">No message body</Text>}
                        </div>

                        {canEdit && (
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 2 }}>
                            {t.is_premade && !isSuperAdmin ? (
                              <ActionButton
                                size="small"
                                icon={<CopyOutlined />}
                                onClick={() => openEditor('clone', t)}
                              >
                                Customize &amp; Save
                              </ActionButton>
                            ) : (
                              <>
                                <AppButton
                                  size="small"
                                  icon={<EditOutlined />}
                                  aria-label={`Edit ${t.name}`}
                                  onClick={() => openEditor('custom', t)}
                                >
                                  Edit
                                </AppButton>
                                <ConfirmDeleteButton
                                  title={t.is_premade ? 'Delete this premade template?' : 'Delete this custom template?'}
                                  size="small"
                                  ariaLabel={`Delete ${t.name}`}
                                  onConfirm={() => handleDelete(t)}
                                >
                                  Delete
                                </ConfirmDeleteButton>
                              </>
                            )}
                          </div>
                        )}
                      </Card>
                    </Col>
                  );
                })}
              </Row>
            )}
          </Space>
        )}
      </PageContainer>

      {/* Template editor modal */}
      <FormModal
        open={editorOpen}
        width={isSuperAdmin ? 620 : 860}
        confirmLoading={saving}
        onCancel={() => {
          setEditorOpen(false);
          setEditing(null);
          form.resetFields();
        }}
        onOk={() => form.submit()}
        title={editorTitle}
        okText={editing?.mode === 'clone' ? 'Save as My Template' : 'Save'}
      >
        <Row gutter={[16, 16]} align="top">
          <Col xs={24} md={isSuperAdmin ? 24 : 13} style={{ minWidth: 0 }}>
            <AppForm form={form} layout="vertical" onFinish={handleSave}>
              <AppForm.Item label="Template Name" name="name" rules={[{ required: true, message: 'Enter a name' }]}>
                <AppInput maxLength={120} placeholder="e.g. Booth Slip Reminder" />
              </AppForm.Item>

              <div style={{ marginBottom: 12 }}>
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
                  Click a field tag to insert at your cursor:
                </Text>
                <Space size={[6, 6]} wrap>
                  {placeholderKeys.map((k) => (
                    <AppButton
                      key={k}
                      size="small"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertPlaceholderAtCursor(k)}
                    >
                      +{`{${k}}`}
                    </AppButton>
                  ))}
                </Space>
              </div>

              <AppForm.Item
                label="Message"
                name="messageBody"
                rules={[{ required: true, message: 'Enter message text' }]}
              >
                <AppInput.TextArea
                  id="template-message-body-input"
                  rows={5}
                  maxLength={2000}
                  style={{ minHeight: 112, resize: 'none' }}
                  placeholder="Write your WhatsApp message here..."
                />
              </AppForm.Item>

              <Row gutter={12}>
                <Col span={12}>
                  <AppForm.Item label="Language" name="language">
                    <AppSelect
                      loading={translating}
                      disabled={translating}
                      onChange={handleLanguageSwitch}
                      options={[
                        { value: 'en', label: 'English' },
                        { value: 'hi', label: 'Hindi' },
                        { value: 'gu', label: 'Gujarati' },
                      ]}
                    />
                  </AppForm.Item>
                </Col>
                <Col span={12}>
                  <AppForm.Item label="Active" name="isActive" valuePropName="checked">
                    <Switch />
                  </AppForm.Item>
                </Col>
              </Row>
            </AppForm>
          </Col>

          {!isSuperAdmin && (
            <Col xs={24} md={11} style={{ minWidth: 0 }}>
              <Text strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>
                WhatsApp Chat Preview
              </Text>
              <div
                style={{
                  borderRadius: 14,
                  overflow: 'hidden',
                  border: '1px solid rgba(0, 0, 0, 0.08)',
                  boxShadow: '0 6px 18px rgba(0, 0, 0, 0.08)',
                }}
              >
                <div
                  style={{
                    background: '#075E54',
                    color: '#FFFFFF',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: '50%',
                      background: 'rgba(255, 255, 255, 0.2)',
                      display: 'grid',
                      placeItems: 'center',
                      fontWeight: 700,
                      fontSize: 14,
                      flexShrink: 0,
                    }}
                  >
                    {(user?.clientName || 'W').charAt(0).toUpperCase()}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5, lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {user?.clientName || user?.clientCode || 'Workspace'}
                    </div>
                    <div style={{ fontSize: 11.5, color: '#B7F0DC' }}>Online</div>
                  </div>
                </div>
                <div
                  style={{
                    background: '#EFEAE2',
                    padding: '18px 14px',
                    minHeight: 240,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'flex-end',
                  }}
                >
                  <div
                    style={{
                      alignSelf: 'flex-end',
                      maxWidth: '90%',
                      background: '#DCF8C6',
                      color: '#111B21',
                      borderRadius: '10px 2px 10px 10px',
                      padding: '10px 12px 6px',
                      boxShadow: '0 1px 2px rgba(0, 0, 0, 0.12)',
                      fontSize: 13.5,
                      lineHeight: 1.5,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {renderPreview(previewBody ?? getTemplateText(editing?.template), mergedSampleValues) || (
                      <span style={{ color: '#667781' }}>Your message preview will appear here…</span>
                    )}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'flex-end',
                        alignItems: 'center',
                        gap: 4,
                        marginTop: 4,
                        fontSize: 10.5,
                        color: '#667781',
                      }}
                    >
                      <span>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      <span style={{ color: '#53BDEB', fontWeight: 700 }}>✓✓</span>
                    </div>
                  </div>
                </div>
              </div>
              <Text type="secondary" style={{ fontSize: 11.5, display: 'block', marginTop: 8 }}>
                {sampleContact
                  ? <>Previewing with contact: <Text strong style={{ fontSize: 11.5 }}>{mergedSampleValues.full_name || sampleContact.full_name}</Text></>
                  : 'Placeholders like {full_name} will be replaced with each recipient’s details when sent.'}
              </Text>
            </Col>
          )}
        </Row>
      </FormModal>
    </AppShell>
  );
}
