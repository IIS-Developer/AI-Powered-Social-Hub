'use client';

import React, { useState } from 'react';
import { notFound } from 'next/navigation';
import { Divider, Space, Typography } from 'antd';
import { PlusOutlined, ReloadOutlined, UserOutlined } from '@ant-design/icons';
import { useAuth } from '../../../../context/AuthContext';
import {
  ActionButton,
  AppButton,
  AppInput,
  AppSelect,
  AppTable,
  CardSkeleton,
  CopyableCode,
  EmptyState,
  FieldRow,
  FilterBar,
  FormDrawer,
  FormModal,
  FormSection,
  IconButton,
  InlineAlert,
  KpiStrip,
  PageContainer,
  PageToolbar,
  PhoneNumberInput,
  SearchInput,
  SettingRow,
  SettingsSection,
  SettingsTabs,
  StatusDot,
  StatusTag,
  TableSkeleton,
  TableToolbar,
  ToggleRow,
} from '../../../../components/shared';

const { Text } = Typography;

export default function DevComponentsGalleryPage() {
  const { user } = useAuth();
  const [modalOpen, setModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toggleVal, setToggleVal] = useState(true);
  const [phone, setPhone] = useState('919876543210');

  if (process.env.NODE_ENV === 'production') {
    notFound();
  }

  if (user && user.role !== 'super_admin') {
    return (
      <PageContainer>
        <InlineAlert type="error" message="Super Admin access required for /dev/components." />
      </PageContainer>
    );
  }

  const sampleRows = [
    { id: 1, name: 'Aarav Mehta', status: 'active', role: 'client_admin' },
    { id: 2, name: 'Priya Shah', status: 'pending', role: 'client_staff' },
  ];

  return (
    <PageContainer>
      <PageToolbar
        left={<Text strong>Shared UI Component Gallery (Dev Only)</Text>}
        right={
          <Space>
            <AppButton onClick={() => setDrawerOpen(true)}>Open Drawer</AppButton>
            <ActionButton icon={<PlusOutlined />} onClick={() => setModalOpen(true)}>Open Modal</ActionButton>
          </Space>
        }
      />

      <KpiStrip
        items={[
          { label: 'Total Contacts', value: '1,240', hint: '+12% this week', icon: <UserOutlined /> },
          { label: 'Delivered', value: '96.4%', hint: 'Last 30 days' },
          { label: 'Active Senders', value: 4, hint: 'All healthy' },
        ]}
      />

      <Divider style={{ margin: '4px 0' }} />

      <FormSection title="Buttons, Inputs & Filters" description="Compact 32px controls">
        <FilterBar>
          <SearchInput placeholder="Filter records..." />
          <AppSelect defaultValue="all" style={{ width: 140 }} options={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }]} />
          <AppButton>Default</AppButton>
          <ActionButton>Primary</ActionButton>
          <IconButton title="Refresh" icon={<ReloadOutlined />} />
        </FilterBar>
        <FieldRow style={{ marginTop: 12 }}>
          <AppInput placeholder="Text input" />
          <PhoneNumberInput value={phone} onChange={setPhone} />
          <CopyableCode value="sh_demo_token_abc123" />
        </FieldRow>
      </FormSection>

      <FormSection title="Feedback & Status (All Tones & Sizes)">
        <Space wrap size={10}>
          <StatusTag status="consented" />
          <StatusTag status="processing" />
          <StatusTag status="pending" />
          <StatusTag status="failed" />
          <StatusTag status="cancelled" />
          <StatusTag tone="accent" label="Client Admin" />
        </Space>
        <Space wrap size={10} style={{ marginTop: 10 }}>
          <StatusDot status="active" />
          <StatusDot status="qr_ready" />
          <StatusDot status="unchecked" />
          <StatusDot status="not_on_whatsapp" />
          <StatusTag size="small" status="scheduled" label="Small Pill" />
          <StatusTag
            status="disconnected_with_error"
            label="Very Long Status Label Truncates Cleanly With Tooltip"
            style={{ maxWidth: 200 }}
          />
        </Space>
        <InlineAlert type="info" message="Inline alert using design tokens." style={{ marginTop: 10 }} />
      </FormSection>

      <SettingsSection title="Settings Section" description="Grouped settings without stacked cards">
        <ToggleRow label="Compact Mode" description="Keep tables and forms dense" checked={toggleVal} onChange={setToggleVal} />
        <SettingRow label="Default Region" description="Used for mobile inputs" control={<Text code>+91 IN</Text>} />
      </SettingsSection>

      <SettingsTabs
        items={[
          {
            key: 'table',
            label: 'Table',
            children: (
              <>
                <TableToolbar left={<SearchInput placeholder="Search table..." />} right={<AppButton size="small">Export</AppButton>} />
                <AppTable
                  rowKey="id"
                  dataSource={sampleRows}
                  columns={[
                    { title: 'Name', dataIndex: 'name' },
                    { title: 'Role', dataIndex: 'role' },
                    { title: 'Status', dataIndex: 'status', render: (s) => <StatusDot status={s} color={s === 'active' ? 'green' : 'gold'} /> },
                  ]}
                  pagination={false}
                />
              </>
            ),
          },
          { key: 'empty', label: 'Empty & Skeletons', children: <Space direction="vertical" style={{ width: '100%' }}><EmptyState /><TableSkeleton rows={3} minHeight={140} /><CardSkeleton rows={2} minHeight={100} /></Space> },
        ]}
      />

      <FormModal open={modalOpen} title="Sample FormModal" onCancel={() => setModalOpen(false)} onOk={() => setModalOpen(false)}>
        <Text>Flat Ant Design v5 modal with 16px padding.</Text>
      </FormModal>

      <FormDrawer open={drawerOpen} title="Sample FormDrawer" onClose={() => setDrawerOpen(false)}>
        <Text>Flat Ant Design v5 drawer.</Text>
      </FormDrawer>
    </PageContainer>
  );
}
