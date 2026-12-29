'use client';

import React from 'react';
import Link from 'next/link';
import { Col, Row, Segmented, Typography } from 'antd';
import {
  BarChart,
  CHART_PALETTE,
  DonutChart,
  LineChart,
  ProgressRing,
} from './shared';
import { NEU_TOKENS } from '../lib/themeTokens';

const { Text } = Typography;

function sumArr(arr) {
  return (arr || []).reduce((acc, v) => acc + Number(v || 0), 0);
}

export default function DashboardCharts({ user, days = 30, onDaysChange, data, loading = false }) {
  if (!user) return null;
  const isSuper = user.role === 'super_admin';
  const labels = data?.labels || [];

  const rangeControl = (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 12,
        minWidth: 0,
      }}
    >
      <Text strong style={{ fontSize: 16, color: 'var(--neu-heading)' }}>
        Activity &amp; Trends
      </Text>
      <Segmented
        value={days}
        onChange={onDaysChange}
        options={[
          { label: '7 days', value: 7 },
          { label: '30 days', value: 30 },
          { label: '90 days', value: 90 },
        ]}
      />
    </div>
  );

  if (isSuper) {
    const sentTotal = sumArr(data?.platformMessagesPerDay?.sent);
    const failedTotal = sumArr(data?.platformMessagesPerDay?.failed);
    const totalAttempts = sentTotal + failedTotal;
    const rate = totalAttempts > 0 ? Math.round((sentTotal / totalAttempts) * 100) : 100;
    const pdfTotal = sumArr(data?.platformPdfsPerDay);
    const clientSegs = (data?.clientsByStatus || []).map((r) => ({
      label: String(r.status || 'unknown').toUpperCase(),
      value: r.count,
      color: r.status === 'active' ? NEU_TOKENS.success : r.status === 'suspended' ? NEU_TOKENS.warning : NEU_TOKENS.muted,
    }));
    const topClientItems = (data?.topClientsByUsage || []).map((c) => ({
      label: c.name,
      value: Number(c.messages_sent || 0) + Number(c.pdfs_generated || 0),
    }));
    const errItems = (data?.errorsByType || []).map((e) => ({
      label: String(e.error_type || 'other').toUpperCase(),
      value: e.count,
    }));
    const summarySpanXl = errItems.length > 0 ? 8 : 12;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
        {rangeControl}
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={12} style={{ minWidth: 0 }}>
            <LineChart
              title="Platform Messages"
              summary={`${sentTotal.toLocaleString()} sent · ${failedTotal.toLocaleString()} failed in ${days}d (${rate}% delivered)`}
              action={<Link href="/reports" style={{ fontSize: 13.5, fontWeight: 600 }}>Details →</Link>}
              labels={labels}
              emptyText={`No messages sent in the last ${days} days`}
              series={[
                { name: 'Sent', data: data?.platformMessagesPerDay?.sent || [], color: CHART_PALETTE[0] },
                { name: 'Failed', data: data?.platformMessagesPerDay?.failed || [], color: NEU_TOKENS.danger },
              ]}
              loading={loading}
            />
          </Col>
          <Col xs={24} lg={12} style={{ minWidth: 0 }}>
            <LineChart
              title="Platform PDFs Generated"
              summary={`${pdfTotal.toLocaleString()} personalized PDFs built in ${days} days`}
              action={<Link href="/reports" style={{ fontSize: 13.5, fontWeight: 600 }}>Details →</Link>}
              labels={labels}
              emptyText={`No PDFs generated in the last ${days} days`}
              series={[{ name: 'PDFs', data: data?.platformPdfsPerDay || [], color: CHART_PALETTE[1] }]}
              loading={loading}
            />
          </Col>
          <Col xs={24} md={12} xl={summarySpanXl} style={{ minWidth: 0 }}>
            <DonutChart
              title="Workspaces by Status"
              summary="Distribution of active and suspended client workspaces"
              action={<Link href="/super-admin" style={{ fontSize: 13.5, fontWeight: 600 }}>Manage →</Link>}
              segments={clientSegs}
              centerLabel="Clients"
              emptyText="No client workspaces created yet"
              loading={loading}
            />
          </Col>
          <Col xs={24} md={12} xl={summarySpanXl} style={{ minWidth: 0 }}>
            <BarChart
              title="Top Workspaces by Activity"
              summary="Combined messages sent and PDFs generated"
              action={<Link href="/super-admin" style={{ fontSize: 13.5, fontWeight: 600 }}>View all →</Link>}
              items={topClientItems}
              horizontal
              emptyText={`No workspace activity in the last ${days} days`}
              loading={loading}
            />
          </Col>
          {errItems.length > 0 && (
            <Col xs={24} md={24} xl={8} style={{ minWidth: 0 }}>
              <BarChart
                title={`Errors by Source (${days}d)`}
                summary="Grouped across frontend, backend, worker, WhatsApp, and DB"
                action={<Link href="/reports" style={{ fontSize: 13.5, fontWeight: 600 }}>Error logs →</Link>}
                items={errItems}
                emptyText={`No errors recorded in the last ${days} days`}
                loading={loading}
              />
            </Col>
          )}
        </Row>
      </div>
    );
  }

  const msgSent = sumArr(data?.messagesPerDay?.sent);
  const msgFailed = sumArr(data?.messagesPerDay?.failed);
  const msgAttempts = msgSent + msgFailed;
  const msgRate = msgAttempts > 0 ? Math.round((msgSent / msgAttempts) * 100) : 100;
  const pdfTotal = sumArr(data?.pdfsPerDay);
  const contactsTotal = sumArr(data?.contactsPerDay);

  const q = data?.quotaUsage;
  const quotaRings = q
    ? [
        { label: 'Users', pct: q.max_users > 0 ? Math.round((q.users_used / q.max_users) * 100) : 0 },
        { label: 'WhatsApp', pct: q.max_whatsapp_accounts > 0 ? Math.round((q.wa_used / q.max_whatsapp_accounts) * 100) : 0 },
        { label: 'Messages', pct: q.max_monthly_messages > 0 ? Math.round((q.messages_used / q.max_monthly_messages) * 100) : 0 },
        { label: 'PDFs', pct: q.max_monthly_pdfs > 0 ? Math.round((q.pdfs_used / q.max_monthly_pdfs) * 100) : 0 },
        { label: 'Storage', pct: q.max_storage_mb > 0 ? Math.round((Number(q.storage_bytes || 0) / (q.max_storage_mb * 1048576)) * 100) : 0 },
      ]
    : [];

  const summaryCharts = [
    data?.campaignsByStatus && (
      <DonutChart
        key="campaigns"
        title="Campaigns by Status"
        summary="Current breakdown of all bulk campaigns"
        action={<Link href="/campaigns" style={{ fontSize: 13.5, fontWeight: 600 }}>View all →</Link>}
        segments={data.campaignsByStatus.map((r) => ({
          label: String(r.status || 'draft').toUpperCase(),
          value: r.count,
        }))}
        centerLabel="Campaigns"
        emptyText="No campaigns created yet"
        loading={loading}
      />
    ),
    data?.pdfDeliveriesByStatus && (
      <DonutChart
        key="deliveries"
        title="PDF Deliveries by Status"
        summary="Delivery outcomes across WhatsApp sends"
        action={<Link href="/reports" style={{ fontSize: 13.5, fontWeight: 600 }}>Logs →</Link>}
        segments={data.pdfDeliveriesByStatus.map((r) => ({
          label: String(r.status || 'pending').toUpperCase(),
          value: r.count,
        }))}
        centerLabel="Deliveries"
        emptyText="No PDF deliveries recorded yet"
        loading={loading}
      />
    ),
    data?.whatsappByStatus && (
      <DonutChart
        key="whatsapp"
        title="WhatsApp Senders"
        summary="Linked vs offline sender accounts"
        action={<Link href="/whatsapp" style={{ fontSize: 13.5, fontWeight: 600 }}>WhatsApp →</Link>}
        segments={data.whatsappByStatus.map((r) => ({
          label: String(r.status || 'offline').toUpperCase(),
          value: r.count,
          color: r.status === 'connected' ? NEU_TOKENS.success : NEU_TOKENS.muted,
        }))}
        centerLabel="Senders"
        emptyText="No WhatsApp accounts added yet"
        loading={loading}
      />
    ),
  ].filter(Boolean);

  const clientSummaryXl = summaryCharts.length >= 3 ? 8 : 12;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
      {rangeControl}
      <Row gutter={[16, 16]}>
        {data?.messagesPerDay && (
          <Col xs={24} lg={12} style={{ minWidth: 0 }}>
            <LineChart
              title="Messages Sent vs Failed"
              summary={`${msgSent.toLocaleString()} sent in ${days} days, ${msgRate}% delivered`}
              action={<Link href="/campaigns" style={{ fontSize: 13.5, fontWeight: 600 }}>Campaigns →</Link>}
              labels={labels}
              emptyText={`No messages sent in the last ${days} days`}
              series={[
                { name: 'Sent', data: data.messagesPerDay.sent || [], color: CHART_PALETTE[0] },
                { name: 'Failed', data: data.messagesPerDay.failed || [], color: NEU_TOKENS.danger },
              ]}
              loading={loading}
            />
          </Col>
        )}
        {data?.pdfsPerDay && (
          <Col xs={24} lg={12} style={{ minWidth: 0 }}>
            <LineChart
              title="PDFs Generated"
              summary={`${pdfTotal.toLocaleString()} PDFs generated in ${days} days`}
              action={<Link href="/template-studio" style={{ fontSize: 13.5, fontWeight: 600 }}>Studio →</Link>}
              labels={labels}
              emptyText={`No PDFs generated in the last ${days} days`}
              series={[{ name: 'PDFs', data: data.pdfsPerDay, color: CHART_PALETTE[1] }]}
              loading={loading}
            />
          </Col>
        )}
        {data?.contactsPerDay && (
          <Col xs={24} lg={12} style={{ minWidth: 0 }}>
            <LineChart
              title="Contacts Added"
              summary={`${contactsTotal.toLocaleString()} new contacts added in ${days} days`}
              action={<Link href="/contacts" style={{ fontSize: 13.5, fontWeight: 600 }}>Contacts →</Link>}
              labels={labels}
              emptyText={`No contacts added in the last ${days} days`}
              series={[{ name: 'Contacts', data: data.contactsPerDay, color: CHART_PALETTE[1] }]}
              loading={loading}
            />
          </Col>
        )}
        {summaryCharts.map((chart, idx) => (
          <Col key={idx} xs={24} md={12} xl={clientSummaryXl} style={{ minWidth: 0 }}>
            {chart}
          </Col>
        ))}
      </Row>

      {quotaRings.length > 0 && (
        <div
          className="neu-table-surface"
          style={{
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 14,
          }}
        >
          <div>
            <Text strong style={{ fontSize: 15, display: 'block', color: 'var(--neu-heading)' }}>Monthly Quota Utilization</Text>
            <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)' }}>Live usage against workspace limits</Text>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
            {quotaRings.map((r) => (
              <ProgressRing key={r.label} percent={r.pct} label={r.label} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
