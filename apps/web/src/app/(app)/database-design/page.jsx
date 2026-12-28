'use client';

import React, { useEffect, useState } from 'react';
import { DatabaseOutlined, NodeIndexOutlined, SearchOutlined } from '@ant-design/icons';
import {Alert, Card, Col, Row, Space, Steps, Typography} from 'antd';
import AppShell from '../../../components/AppShell';
import { apiRequest } from '../../../services/apiClient';
import { resolveErrorInfo } from '../../../lib/errorMessages';

import { AppInput, AppTable, PageHeader, StatusTag } from '../../../components/shared';
const { Title, Paragraph, Text } = Typography;

export default function DatabaseDesignPage() {
  const [areas, setAreas] = useState([]);
  const [workflowSteps, setWorkflowSteps] = useState([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    apiRequest('/foundation/blueprint')
      .then((res) => {
        setAreas(res.data?.schemaAreas || []);
        setWorkflowSteps(res.data?.workflowSteps || []);
      })
      .catch((err) => setError(resolveErrorInfo(err).message));
  }, []);

  const rows = areas.flatMap((area) =>
    area.tables
      .filter(
        (t) =>
          !search ||
          t.toLowerCase().includes(search.toLowerCase()) ||
          area.area.toLowerCase().includes(search.toLowerCase())
      )
      .map((tableName) => ({
        key: tableName,
        tableName,
        area: area.area,
        purpose: area.purpose,
        tenantScoped: ![
          'system_admins',
          'system_settings',
          'permissions',
          'app_releases',
        ].includes(tableName),
      }))
  );

  return (
    <AppShell>
      <Space direction="vertical" size={20} style={{ width: '100%' }}>
        <PageHeader icon={<DatabaseOutlined />} title={<>Database Workflow &amp; Schema</>} subtitle={<>PostgreSQL multi-tenant architecture (52 tables) ready for DBeaver inspection.</>} />

        {error && <Alert type="warning" showIcon message={error} />}

        <div className="inset">
          <Space align="start">
            <span className="chip chip--sm" aria-hidden="true"><DatabaseOutlined /></span>
            <div>
              <Text strong>DBeaver Workflow</Text>
              <Paragraph style={{ margin: 0, fontSize: 13 }}>
                Connect DBeaver to PostgreSQL (<code>localhost:5432</code>) → run <code>CREATE DATABASE ai_social_hub;</code> → run <code>npm run db:migrate</code>, <code>npm run db:seed</code>, and <code>npm run db:verify</code> → double-click <code>Schemas → public → Tables</code> in DBeaver for the full ER Diagram.
              </Paragraph>
            </div>
          </Space>
        </div>

        {workflowSteps.length > 0 && (
          <Card
            className="neu-card"
            variant="borderless"
            title={
              <Space>
                <span className="chip chip--sm chip--pink" aria-hidden="true"><NodeIndexOutlined /></span>
                <span>End-to-End Multi-Tenant Database Workflow (Stages 1–6)</span>
              </Space>
            }
          >
            <div className="neu-table-surface" style={{ padding: 16 }}>
              <Steps
                direction="vertical"
                current={1}
                items={workflowSteps.map((wf) => ({
                  title: (
                    <Space wrap>
                      <Text strong>{`${wf.step}. ${wf.title}`}</Text>
                      {wf.tables.map((t) => (
                        <StatusTag key={t} color="purple" value={t} label={t} />
                      ))}
                    </Space>
                  ),
                  description: wf.summary,
                  status: wf.step <= 2 ? 'process' : 'wait',
                }))}
              />
            </div>
          </Card>
        )}

        <Row gutter={[16, 16]}>
          <Col xs={24}>
            <Card
              className="neu-card"
              variant="borderless"
              title={`Schema Table Catalog (${rows.length} tables shown)`}
              extra={
                <AppInput
                  prefix={<SearchOutlined />}
                  placeholder="Filter tables or area..."
                  aria-label="Filter database tables or area"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  style={{ width: 260 }}
                  allowClear
                />
              }
            >
                <AppTable
                  tableId="db-schema-catalog"
                  size="small"
                  dataSource={rows}
                  pagination={{ pageSize: 15 }}
                  columns={[
                    {
                      title: 'Table Name',
                      dataIndex: 'tableName',
                      render: (name) => <Text code>{name}</Text>,
                    },
                    {
                      title: 'Module Area',
                      dataIndex: 'area',
                      render: (area) => <StatusTag color="blue" value={area} label={area} />,
                    },
                    {
                      title: 'Multi-Tenant Scope',
                      dataIndex: 'tenantScoped',
                      render: (scoped) =>
                        scoped ? (
                          <StatusTag color="green" value="client_id indexed" label="client_id indexed" />
                        ) : (
                          <StatusTag color="purple" value="Platform / Global" label="Platform / Global" />
                        ),
                    },
                    {
                      title: 'Area Purpose',
                      dataIndex: 'purpose',
                    },
                  ]}
                />
            </Card>
          </Col>
        </Row>
      </Space>
    </AppShell>
  );
}
