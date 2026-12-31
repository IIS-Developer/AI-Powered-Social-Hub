'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChartOutlined,
  CheckOutlined,
  ContactsOutlined,
  DashboardOutlined,
  EditOutlined,
  FormOutlined,
  MessageOutlined,
  SaveOutlined,
  SendOutlined,
  SettingOutlined,
  TeamOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Card,
  Checkbox,
  Popconfirm,
  Space,
  Spin,
  Switch,
  Typography,
} from 'antd';
import { DEFAULT_SIDEBAR_LABELS, resolveSidebarConfig, SIDEBAR_KEYS } from '@social-hub/shared';
import { apiRequest } from '../services/apiClient';
import { NAV_ITEMS } from '../lib/permissions';
import { notifyApiError, notifySuccess } from '../lib/notify';
import { AppButton, AppInput, AppSelect, StatusTag } from './shared';

const { Text } = Typography;

const ITEM_ICONS = {
  dashboard: <DashboardOutlined style={{ color: '#7B68EE' }} />,
  contacts: <ContactsOutlined style={{ color: '#2563EB' }} />,
  users: <TeamOutlined style={{ color: '#4F46E5' }} />,
  dynamic_fields: <FormOutlined style={{ color: '#0D9488' }} />,
  whatsapp: <MessageOutlined style={{ color: '#10B981' }} />,
  campaigns: <SendOutlined style={{ color: '#059669' }} />,
  template_studio: <EditOutlined style={{ color: '#DB2777' }} />,
  reports: <BarChartOutlined style={{ color: '#0284C7' }} />,
  settings: <SettingOutlined style={{ color: '#64748B' }} />,
};

export default function SidebarAccessEditor() {
  const [clients, setClients] = useState([]);
  const [selectedClientId, setSelectedClientId] = useState(null);
  const [globalConfig, setGlobalConfig] = useState({});
  const [orgOverride, setOrgOverride] = useState({});
  const [globalLabels, setGlobalLabels] = useState({});
  const [orgOverrideLabels, setOrgOverrideLabels] = useState({});
  const [draftConfig, setDraftConfig] = useState(() => resolveSidebarConfig({}, {}));
  const [draftLabels, setDraftLabels] = useState({});
  const [applyToAll, setApplyToAll] = useState(false);
  const [loadingClients, setLoadingClients] = useState(true);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const loadClients = useCallback(async () => {
    setLoadingClients(true);
    try {
      const res = await apiRequest('/admin/clients', {
        auth: true,
        clientId: false,
      });
      const list = Array.isArray(res?.data) ? res.data : res?.data?.items || [];
      setClients(list);
    } catch (err) {
      notifyApiError(err);
    } finally {
      setLoadingClients(false);
    }
  }, []);

  const syncFromResponse = useCallback((data, clientId) => {
    const nextGlobal = data.globalConfig || {};
    const nextOverride = data.orgOverride || {};
    const nextGlobalLabels = data.globalLabels || {};
    const nextOrgLabels = data.orgOverrideLabels || {};
    setGlobalConfig(nextGlobal);
    setOrgOverride(nextOverride);
    setGlobalLabels(nextGlobalLabels);
    setOrgOverrideLabels(nextOrgLabels);
    setDraftConfig(resolveSidebarConfig(nextGlobal, nextOverride));
    setDraftLabels(clientId ? { ...nextOrgLabels } : { ...nextGlobalLabels });
  }, []);

  const loadSidebarSettings = useCallback(async (clientId) => {
    setLoadingConfig(true);
    try {
      const qs = clientId ? `?clientId=${encodeURIComponent(clientId)}` : '';
      const res = await apiRequest(`/admin/sidebar-settings${qs}`, {
        auth: true,
        clientId: false,
      });
      syncFromResponse(res?.data || {}, clientId);
    } catch (err) {
      notifyApiError(err);
    } finally {
      setLoadingConfig(false);
    }
  }, [syncFromResponse]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadClients();
    });
    return () => {
      active = false;
    };
  }, [loadClients]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadSidebarSettings(selectedClientId);
    });
    return () => {
      active = false;
    };
  }, [selectedClientId, loadSidebarSettings]);

  const selectedClient = useMemo(
    () => clients.find((c) => Number(c.id) === Number(selectedClientId)) || null,
    [clients, selectedClientId]
  );

  const clientOptions = useMemo(
    () =>
      clients.map((c) => ({
        value: Number(c.id),
        label: `${c.name} (${c.client_code})`,
        searchText: `${c.name} ${c.client_code}`.toLowerCase(),
      })),
    [clients]
  );

  const sidebarItems = useMemo(() => {
    const byKey = new Map();
    for (const item of NAV_ITEMS) {
      if (item.sidebarKey) byKey.set(item.sidebarKey, item);
    }
    return SIDEBAR_KEYS.map((key) => {
      const nav = byKey.get(key);
      return {
        key,
        defaultLabel: DEFAULT_SIDEBAR_LABELS[key] || nav?.label || key,
        path: nav?.path || `/${key}`,
        description: nav?.description || '',
      };
    });
  }, []);

  const handleToggle = (key, checked) => {
    setDraftConfig((prev) => ({
      ...prev,
      [key]: checked,
    }));
  };

  const handleLabelChange = (key, value) => {
    setDraftLabels((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const handleResetAllDefaults = () => {
    const allVisible = {};
    for (const key of SIDEBAR_KEYS) {
      allVisible[key] = true;
    }
    setDraftConfig(allVisible);
    setDraftLabels({});
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const cleanLabels = {};
      for (const key of SIDEBAR_KEYS) {
        const val = typeof draftLabels[key] === 'string' ? draftLabels[key].trim() : '';
        if (val) cleanLabels[key] = val;
      }

      const body = selectedClientId
        ? { clientId: selectedClientId, sidebarConfig: draftConfig, sidebarLabels: cleanLabels }
        : { clientId: null, sidebarConfig: draftConfig, sidebarLabels: cleanLabels, applyToAll };

      const res = await apiRequest('/admin/sidebar-settings', {
        method: 'PUT',
        auth: true,
        clientId: false,
        body,
      });

      syncFromResponse(res?.data || {}, selectedClientId);
      if (!selectedClientId) setApplyToAll(false);
      notifySuccess('Sidebar settings saved', res?.message || 'Sidebar names and visibility updated.');
    } catch (err) {
      notifyApiError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleResetToGlobal = async () => {
    if (!selectedClientId) return;
    setResetting(true);
    try {
      const res = await apiRequest('/admin/sidebar-settings/reset', {
        method: 'POST',
        auth: true,
        clientId: false,
        body: { clientId: selectedClientId },
      });
      syncFromResponse(res?.data || {}, selectedClientId);
      notifySuccess('Reset to Global Default', res?.message || 'Organization override cleared.');
    } catch (err) {
      notifyApiError(err);
    } finally {
      setResetting(false);
    }
  };

  const isGlobalScope = !selectedClientId;
  const hasOrgOverrides =
    Object.keys(orgOverride || {}).length > 0 || Object.keys(orgOverrideLabels || {}).length > 0;

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Card
        className="neu-card"
        variant="borderless"
        styles={{ body: { padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 14 } }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ minWidth: 240, flex: '1 1 320px' }}>
            <Text strong style={{ fontSize: 13.5, display: 'block', marginBottom: 6 }}>
              Target Organization Scope
            </Text>
            <AppSelect
              allowClear
              showSearch
              loading={loadingClients}
              value={selectedClientId}
              onChange={(val) => {
                setSelectedClientId(val ?? null);
                setApplyToAll(false);
              }}
              placeholder="All Organizations (Global Default)"
              options={clientOptions}
              filterOption={(input, option) =>
                (option?.searchText || '').includes(String(input || '').toLowerCase())
              }
              style={{ width: '100%', maxWidth: 420 }}
            />
          </div>

          <Space wrap size={8}>
            {isGlobalScope ? (
              <>
                <Checkbox
                  checked={applyToAll}
                  onChange={(e) => setApplyToAll(e.target.checked)}
                >
                  <Text style={{ fontSize: 12.5 }}>
                    Also overwrite organizations that have custom overrides
                  </Text>
                </Checkbox>
                <AppButton icon={<CheckOutlined />} onClick={handleResetAllDefaults} disabled={loadingConfig || saving}>
                  Reset to Defaults
                </AppButton>
                {applyToAll ? (
                  <Popconfirm
                    title="Overwrite all organization overrides?"
                    description="This will clear every organization's custom sidebar overrides and apply the global default to all."
                    okText="Overwrite & Save"
                    onConfirm={handleSave}
                  >
                    <AppButton type="primary" icon={<SaveOutlined />} loading={saving} disabled={loadingConfig}>
                      Save for All Organizations
                    </AppButton>
                  </Popconfirm>
                ) : (
                  <AppButton
                    type="primary"
                    icon={<SaveOutlined />}
                    loading={saving}
                    disabled={loadingConfig}
                    onClick={handleSave}
                  >
                    Save for All Organizations
                  </AppButton>
                )}
              </>
            ) : (
              <>
                <Popconfirm
                  title={`Reset ${selectedClient?.name || 'organization'} to Global Default?`}
                  description="This clears this organization's custom sidebar names and visibility overrides so it inherits the global default."
                  okText="Reset"
                  onConfirm={handleResetToGlobal}
                  disabled={!hasOrgOverrides && !loadingConfig}
                >
                  <AppButton
                    icon={<UndoOutlined />}
                    loading={resetting}
                    disabled={loadingConfig || saving}
                  >
                    Reset to Global Default
                  </AppButton>
                </Popconfirm>
                <AppButton
                  type="primary"
                  icon={<SaveOutlined />}
                  loading={saving}
                  disabled={loadingConfig}
                  onClick={handleSave}
                >
                  Save Organization Override
                </AppButton>
              </>
            )}
          </Space>
        </div>

        <Alert
          type={isGlobalScope ? 'info' : 'warning'}
          showIcon
          message={
            isGlobalScope
              ? 'Editing Global Default — changes apply to all organizations using the default sidebar.'
              : `Editing override for ${selectedClient?.name || `Organization #${selectedClientId}`} — overrides Global Default for this organization only.`
          }
          description="Edit any sidebar item's display name (leave blank to inherit) or toggle visibility. Super Admin always retains the default platform sidebar."
        />
      </Card>

      <Card
        className="neu-card"
        variant="borderless"
        styles={{ body: { padding: '8px 18px' } }}
      >
        {loadingConfig ? (
          <div style={{ padding: 36, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : (
          <div>
            {sidebarItems.map((item, idx) => {
              const isVisible = draftConfig[item.key] !== false;
              const inheritedLabel = isGlobalScope
                ? item.defaultLabel
                : globalLabels[item.key] || item.defaultLabel;
              const draftLabelVal = draftLabels[item.key] ?? '';
              const hasLabelOverride = !isGlobalScope && Boolean(String(draftLabelVal).trim());
              const hasVisOverride =
                !isGlobalScope && typeof orgOverride?.[item.key] === 'boolean';
              const isExplicitOverride = hasLabelOverride || hasVisOverride;
              const badgeLabel = isGlobalScope
                ? String(draftLabelVal).trim() || globalConfig?.[item.key] === false
                  ? 'Global'
                  : 'Default'
                : isExplicitOverride
                  ? 'Override'
                  : 'Inherited';
              const badgeColor = isGlobalScope
                ? badgeLabel === 'Global'
                  ? 'blue'
                  : 'default'
                : isExplicitOverride
                  ? 'orange'
                  : 'default';

              return (
                <div
                  key={item.key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 12,
                    padding: '12px 0',
                    borderBottom:
                      idx < sidebarItems.length - 1
                        ? '1px solid rgba(208, 208, 208, 0.35)'
                        : 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 220, flex: '1 1 280px' }}>
                    <span
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        display: 'grid',
                        placeItems: 'center',
                        background: 'rgba(123, 104, 238, 0.08)',
                        fontSize: 16,
                        flexShrink: 0,
                      }}
                    >
                      {ITEM_ICONS[item.key]}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <Space size={8} wrap>
                        <Text strong style={{ fontSize: 14, color: 'var(--neu-heading)' }}>
                          {item.defaultLabel}
                        </Text>
                        <Text type="secondary" code style={{ fontSize: 11.5 }}>
                          {item.path}
                        </Text>
                        <StatusTag value={badgeLabel} label={badgeLabel} color={badgeColor} />
                      </Space>
                      {item.description && (
                        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>
                          {item.description}
                        </Text>
                      )}
                    </div>
                  </div>

                  <Space size={12} wrap style={{ flex: '0 1 auto', alignItems: 'center' }}>
                    <AppInput
                      allowClear
                      maxLength={60}
                      value={draftLabelVal}
                      placeholder={inheritedLabel}
                      aria-label={`Custom sidebar name for ${item.defaultLabel}`}
                      onChange={(e) => handleLabelChange(item.key, e.target.value)}
                      style={{ width: 220 }}
                    />
                    <Switch
                      checked={isVisible}
                      checkedChildren="Visible"
                      unCheckedChildren="Hidden"
                      aria-label={`Toggle ${item.defaultLabel} visibility`}
                      onChange={(checked) => handleToggle(item.key, checked)}
                    />
                  </Space>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </Space>
  );
}
