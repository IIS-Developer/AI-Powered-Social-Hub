'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  DeleteOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Card,
  Col,
  Collapse,
  Divider,
  Popconfirm,
  Row,
  Space,
  Spin,
  Switch,
  Typography,
} from 'antd';
import { DEFAULT_LANDING_CONTENT, mergeLandingContent } from '@social-hub/shared';
import { apiRequest } from '../services/apiClient';
import { notifyApiError, notifySuccess } from '../lib/notify';
import { AppButton, AppInput, StatusTag } from './shared';

const { Text } = Typography;
const { TextArea } = AppInput;

function Field({ label, children, span = 12 }) {
  return (
    <Col xs={24} md={span}>
      <div style={{ marginBottom: 12 }}>
        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4, fontWeight: 600 }}>
          {label}
        </Text>
        {children}
      </div>
    </Col>
  );
}

export default function LandingPageEditor() {
  const [content, setContent] = useState(() => mergeLandingContent(null));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);

  const loadContent = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/admin/landing-content', {
        auth: true,
        clientId: false,
      });
      setContent(mergeLandingContent(res?.data?.content));
      setUpdatedAt(res?.data?.updatedAt || null);
      setDirty(false);
    } catch (err) {
      notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadContent();
    });
    return () => {
      active = false;
    };
  }, [loadContent]);

  const updateSection = (section, updater) => {
    setContent((prev) => {
      const current = prev[section];
      const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
      return { ...prev, [section]: next };
    });
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiRequest('/admin/landing-content', {
        method: 'PUT',
        auth: true,
        clientId: false,
        body: { content },
      });
      setContent(mergeLandingContent(res?.data?.content));
      setUpdatedAt(res?.data?.updatedAt || new Date().toISOString());
      setDirty(false);
      notifySuccess('Published', res?.message || 'Landing page content saved and published to the public site.');
    } catch (err) {
      notifyApiError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      const res = await apiRequest('/admin/landing-content/reset', {
        method: 'POST',
        auth: true,
        clientId: false,
      });
      setContent(mergeLandingContent(res?.data?.content || DEFAULT_LANDING_CONTENT));
      setUpdatedAt(null);
      setDirty(false);
      notifySuccess('Reset', res?.message || 'Landing page content reset to defaults.');
    } catch (err) {
      notifyApiError(err);
    } finally {
      setResetting(false);
    }
  };

  if (loading) {
    return (
      <Card className="neu-card" variant="borderless">
        <div style={{ padding: 48, textAlign: 'center' }}>
          <Spin />
        </div>
      </Card>
    );
  }

  const collapseItems = [
    {
      key: 'navbar',
      label: <Text strong>1. Navigation Bar &amp; Brand</Text>,
      children: (
        <Row gutter={16}>
          <Field label="Brand Name">
            <AppInput
              value={content.navbar.brandName}
              onChange={(e) => updateSection('navbar', { brandName: e.target.value })}
            />
          </Field>
          <Field label="Brand Subtitle">
            <AppInput
              value={content.navbar.brandSubtitle}
              onChange={(e) => updateSection('navbar', { brandSubtitle: e.target.value })}
            />
          </Field>
          <Field label="Nav Link: Features" span={6}>
            <AppInput
              value={content.navbar.links.features}
              onChange={(e) =>
                updateSection('navbar', (cur) => ({ ...cur, links: { ...cur.links, features: e.target.value } }))
              }
            />
          </Field>
          <Field label="Nav Link: How it works" span={6}>
            <AppInput
              value={content.navbar.links.howItWorks}
              onChange={(e) =>
                updateSection('navbar', (cur) => ({ ...cur, links: { ...cur.links, howItWorks: e.target.value } }))
              }
            />
          </Field>
          <Field label="Nav Link: Plans" span={6}>
            <AppInput
              value={content.navbar.links.plans}
              onChange={(e) =>
                updateSection('navbar', (cur) => ({ ...cur, links: { ...cur.links, plans: e.target.value } }))
              }
            />
          </Field>
          <Field label="Nav Link: FAQ" span={6}>
            <AppInput
              value={content.navbar.links.faq}
              onChange={(e) =>
                updateSection('navbar', (cur) => ({ ...cur, links: { ...cur.links, faq: e.target.value } }))
              }
            />
          </Field>
          <Field label="Client Login Button" span={8}>
            <AppInput
              value={content.navbar.buttons.clientLogin}
              onChange={(e) =>
                updateSection('navbar', (cur) => ({ ...cur, buttons: { ...cur.buttons, clientLogin: e.target.value } }))
              }
            />
          </Field>
          <Field label="Primary CTA Button" span={8}>
            <AppInput
              value={content.navbar.buttons.primaryCta}
              onChange={(e) =>
                updateSection('navbar', (cur) => ({ ...cur, buttons: { ...cur.buttons, primaryCta: e.target.value } }))
              }
            />
          </Field>
          <Field label="Logged-in Workspace Button" span={8}>
            <AppInput
              value={content.navbar.buttons.workspaceButton}
              onChange={(e) =>
                updateSection('navbar', (cur) => ({ ...cur, buttons: { ...cur.buttons, workspaceButton: e.target.value } }))
              }
            />
          </Field>
        </Row>
      ),
    },
    {
      key: 'hero',
      label: <Text strong>2. Hero Section</Text>,
      children: (
        <Row gutter={16}>
          <Field label="Top Badge" span={24}>
            <AppInput
              value={content.hero.badge}
              onChange={(e) => updateSection('hero', { badge: e.target.value })}
            />
          </Field>
          <Field label="Headline" span={24}>
            <AppInput
              value={content.hero.headline}
              onChange={(e) => updateSection('hero', { headline: e.target.value })}
            />
          </Field>
          <Field label="Subtitle" span={24}>
            <TextArea
              rows={3}
              value={content.hero.subtitle}
              onChange={(e) => updateSection('hero', { subtitle: e.target.value })}
            />
          </Field>
          <Field label="Primary CTA Label">
            <AppInput
              value={content.hero.primaryCta}
              onChange={(e) => updateSection('hero', { primaryCta: e.target.value })}
            />
          </Field>
          <Field label="Secondary CTA Label">
            <AppInput
              value={content.hero.secondaryCta}
              onChange={(e) => updateSection('hero', { secondaryCta: e.target.value })}
            />
          </Field>
        </Row>
      ),
    },
    {
      key: 'workflowCard',
      label: <Text strong>3. Hero Workflow Card</Text>,
      children: (
        <Row gutter={16}>
          <Field label="Card Title">
            <AppInput
              value={content.workflowCard.title}
              onChange={(e) => updateSection('workflowCard', { title: e.target.value })}
            />
          </Field>
          <Field label="Right Badge">
            <AppInput
              value={content.workflowCard.rightBadge}
              onChange={(e) => updateSection('workflowCard', { rightBadge: e.target.value })}
            />
          </Field>
          {content.workflowCard.steps.map((step, idx) => (
            <Col span={24} key={step.number || idx}>
              <Card size="small" style={{ marginBottom: 12 }} title={`Step ${step.number || idx + 1}`}>
                <Row gutter={12}>
                  <Field label="Title" span={12}>
                    <AppInput
                      value={step.title}
                      onChange={(e) =>
                        updateSection('workflowCard', (cur) => ({
                          ...cur,
                          steps: cur.steps.map((s, i) => (i === idx ? { ...s, title: e.target.value } : s)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Role Badge" span={12}>
                    <AppInput
                      value={step.roleBadge}
                      onChange={(e) =>
                        updateSection('workflowCard', (cur) => ({
                          ...cur,
                          steps: cur.steps.map((s, i) => (i === idx ? { ...s, roleBadge: e.target.value } : s)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Description" span={24}>
                    <TextArea
                      rows={2}
                      value={step.description}
                      onChange={(e) =>
                        updateSection('workflowCard', (cur) => ({
                          ...cur,
                          steps: cur.steps.map((s, i) => (i === idx ? { ...s, description: e.target.value } : s)),
                        }))
                      }
                    />
                  </Field>
                </Row>
              </Card>
            </Col>
          ))}
        </Row>
      ),
    },
    {
      key: 'stats',
      label: <Text strong>4. Platform Highlights (Stats Strip)</Text>,
      children: (
        <Row gutter={16}>
          {content.stats.map((stat, idx) => (
            <Col xs={24} md={12} key={idx}>
              <Card size="small" style={{ marginBottom: 12 }} title={`Stat #${idx + 1}`}>
                <Row gutter={12}>
                  <Field label="Value" span={12}>
                    <AppInput
                      value={stat.value}
                      onChange={(e) =>
                        updateSection('stats', (cur) =>
                          cur.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                        )
                      }
                    />
                  </Field>
                  <Field label="Label" span={12}>
                    <AppInput
                      value={stat.label}
                      onChange={(e) =>
                        updateSection('stats', (cur) =>
                          cur.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item))
                        )
                      }
                    />
                  </Field>
                  <Field label="Note" span={24}>
                    <AppInput
                      value={stat.note}
                      onChange={(e) =>
                        updateSection('stats', (cur) =>
                          cur.map((item, i) => (i === idx ? { ...item, note: e.target.value } : item))
                        )
                      }
                    />
                  </Field>
                </Row>
              </Card>
            </Col>
          ))}
        </Row>
      ),
    },
    {
      key: 'features',
      label: <Text strong>5. Features Grid</Text>,
      children: (
        <Row gutter={16}>
          <Field label="Eyebrow" span={8}>
            <AppInput
              value={content.features.eyebrow}
              onChange={(e) => updateSection('features', { eyebrow: e.target.value })}
            />
          </Field>
          <Field label="Heading" span={16}>
            <AppInput
              value={content.features.heading}
              onChange={(e) => updateSection('features', { heading: e.target.value })}
            />
          </Field>
          <Field label="Subtitle" span={24}>
            <TextArea
              rows={2}
              value={content.features.subtitle}
              onChange={(e) => updateSection('features', { subtitle: e.target.value })}
            />
          </Field>
          {content.features.items.map((item, idx) => (
            <Col xs={24} md={12} key={item.id || idx}>
              <Card size="small" style={{ marginBottom: 12 }} title={item.title || `Feature #${idx + 1}`}>
                <Row gutter={12}>
                  <Field label="Title" span={24}>
                    <AppInput
                      value={item.title}
                      onChange={(e) =>
                        updateSection('features', (cur) => ({
                          ...cur,
                          items: cur.items.map((f, i) => (i === idx ? { ...f, title: e.target.value } : f)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Description" span={24}>
                    <TextArea
                      rows={2}
                      value={item.description}
                      onChange={(e) =>
                        updateSection('features', (cur) => ({
                          ...cur,
                          items: cur.items.map((f, i) => (i === idx ? { ...f, description: e.target.value } : f)),
                        }))
                      }
                    />
                  </Field>
                </Row>
              </Card>
            </Col>
          ))}
        </Row>
      ),
    },
    {
      key: 'howItWorks',
      label: <Text strong>6. How It Works (4 Steps)</Text>,
      children: (
        <Row gutter={16}>
          <Field label="Eyebrow" span={8}>
            <AppInput
              value={content.howItWorks.eyebrow}
              onChange={(e) => updateSection('howItWorks', { eyebrow: e.target.value })}
            />
          </Field>
          <Field label="Heading" span={16}>
            <AppInput
              value={content.howItWorks.heading}
              onChange={(e) => updateSection('howItWorks', { heading: e.target.value })}
            />
          </Field>
          <Field label="Subtitle" span={24}>
            <TextArea
              rows={2}
              value={content.howItWorks.subtitle}
              onChange={(e) => updateSection('howItWorks', { subtitle: e.target.value })}
            />
          </Field>
          {content.howItWorks.steps.map((step, idx) => (
            <Col xs={24} md={12} key={step.stepLabel || idx}>
              <Card size="small" style={{ marginBottom: 12 }} title={`Step ${step.stepLabel || idx + 1}`}>
                <Row gutter={12}>
                  <Field label="Title" span={24}>
                    <AppInput
                      value={step.title}
                      onChange={(e) =>
                        updateSection('howItWorks', (cur) => ({
                          ...cur,
                          steps: cur.steps.map((s, i) => (i === idx ? { ...s, title: e.target.value } : s)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Description" span={24}>
                    <TextArea
                      rows={2}
                      value={step.description}
                      onChange={(e) =>
                        updateSection('howItWorks', (cur) => ({
                          ...cur,
                          steps: cur.steps.map((s, i) => (i === idx ? { ...s, description: e.target.value } : s)),
                        }))
                      }
                    />
                  </Field>
                </Row>
              </Card>
            </Col>
          ))}
        </Row>
      ),
    },
    {
      key: 'useCases',
      label: <Text strong>7. Use Cases</Text>,
      children: (
        <Row gutter={16}>
          <Field label="Eyebrow" span={8}>
            <AppInput
              value={content.useCases.eyebrow}
              onChange={(e) => updateSection('useCases', { eyebrow: e.target.value })}
            />
          </Field>
          <Field label="Heading" span={16}>
            <AppInput
              value={content.useCases.heading}
              onChange={(e) => updateSection('useCases', { heading: e.target.value })}
            />
          </Field>
          <Field label="Subtitle" span={24}>
            <TextArea
              rows={2}
              value={content.useCases.subtitle}
              onChange={(e) => updateSection('useCases', { subtitle: e.target.value })}
            />
          </Field>
          {content.useCases.tabs.map((tab, idx) => (
            <Col span={24} key={tab.id || idx}>
              <Card size="small" style={{ marginBottom: 12 }} title={tab.tabLabel || `Use Case #${idx + 1}`}>
                <Row gutter={12}>
                  <Field label="Tab Label" span={12}>
                    <AppInput
                      value={tab.tabLabel}
                      onChange={(e) =>
                        updateSection('useCases', (cur) => ({
                          ...cur,
                          tabs: cur.tabs.map((t, i) => (i === idx ? { ...t, tabLabel: e.target.value } : t)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Headline" span={12}>
                    <AppInput
                      value={tab.headline}
                      onChange={(e) =>
                        updateSection('useCases', (cur) => ({
                          ...cur,
                          tabs: cur.tabs.map((t, i) => (i === idx ? { ...t, headline: e.target.value } : t)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Description" span={24}>
                    <TextArea
                      rows={2}
                      value={tab.description}
                      onChange={(e) =>
                        updateSection('useCases', (cur) => ({
                          ...cur,
                          tabs: cur.tabs.map((t, i) => (i === idx ? { ...t, description: e.target.value } : t)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Bullets (one per line)" span={24}>
                    <TextArea
                      rows={3}
                      value={(tab.bullets || []).join('\n')}
                      onChange={(e) =>
                        updateSection('useCases', (cur) => ({
                          ...cur,
                          tabs: cur.tabs.map((t, i) =>
                            i === idx ? { ...t, bullets: e.target.value.split('\n').filter(Boolean) } : t
                          ),
                        }))
                      }
                    />
                  </Field>
                </Row>
              </Card>
            </Col>
          ))}
        </Row>
      ),
    },
    {
      key: 'plans',
      label: <Text strong>8. Pricing &amp; Plans</Text>,
      children: (
        <Row gutter={16}>
          <Field label="Eyebrow" span={8}>
            <AppInput
              value={content.plans.eyebrow}
              onChange={(e) => updateSection('plans', { eyebrow: e.target.value })}
            />
          </Field>
          <Field label="Heading" span={16}>
            <AppInput
              value={content.plans.heading}
              onChange={(e) => updateSection('plans', { heading: e.target.value })}
            />
          </Field>
          <Field label="Subtitle" span={24}>
            <TextArea
              rows={2}
              value={content.plans.subtitle}
              onChange={(e) => updateSection('plans', { subtitle: e.target.value })}
            />
          </Field>
          {content.plans.items.map((plan, idx) => (
            <Col xs={24} lg={8} key={plan.id || idx}>
              <Card
                size="small"
                style={{ marginBottom: 12 }}
                title={plan.name || `Plan #${idx + 1}`}
                extra={
                  <Space size={6}>
                    <Text style={{ fontSize: 12 }}>Popular</Text>
                    <Switch
                      size="small"
                      checked={Boolean(plan.isPopular)}
                      onChange={(checked) =>
                        updateSection('plans', (cur) => ({
                          ...cur,
                          items: cur.items.map((p, i) => (i === idx ? { ...p, isPopular: checked } : p)),
                        }))
                      }
                    />
                  </Space>
                }
              >
                <Row gutter={12}>
                  <Field label="Plan Name" span={24}>
                    <AppInput
                      value={plan.name}
                      onChange={(e) =>
                        updateSection('plans', (cur) => ({
                          ...cur,
                          items: cur.items.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Price" span={12}>
                    <AppInput
                      value={plan.price}
                      onChange={(e) =>
                        updateSection('plans', (cur) => ({
                          ...cur,
                          items: cur.items.map((p, i) => (i === idx ? { ...p, price: e.target.value } : p)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Badge" span={12}>
                    <AppInput
                      value={plan.badge}
                      onChange={(e) =>
                        updateSection('plans', (cur) => ({
                          ...cur,
                          items: cur.items.map((p, i) => (i === idx ? { ...p, badge: e.target.value } : p)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Tagline" span={24}>
                    <AppInput
                      value={plan.tagline}
                      onChange={(e) =>
                        updateSection('plans', (cur) => ({
                          ...cur,
                          items: cur.items.map((p, i) => (i === idx ? { ...p, tagline: e.target.value } : p)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="CTA Label" span={24}>
                    <AppInput
                      value={plan.ctaLabel}
                      onChange={(e) =>
                        updateSection('plans', (cur) => ({
                          ...cur,
                          items: cur.items.map((p, i) => (i === idx ? { ...p, ctaLabel: e.target.value } : p)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Included Limits (one per line)" span={24}>
                    <TextArea
                      rows={5}
                      value={(plan.bullets || []).join('\n')}
                      onChange={(e) =>
                        updateSection('plans', (cur) => ({
                          ...cur,
                          items: cur.items.map((p, i) =>
                            i === idx ? { ...p, bullets: e.target.value.split('\n').filter(Boolean) } : p
                          ),
                        }))
                      }
                    />
                  </Field>
                </Row>
              </Card>
            </Col>
          ))}
        </Row>
      ),
    },
    {
      key: 'faq',
      label: <Text strong>9. Frequently Asked Questions ({content.faq.items.length})</Text>,
      children: (
        <Row gutter={16}>
          <Field label="Eyebrow" span={8}>
            <AppInput
              value={content.faq.eyebrow}
              onChange={(e) => updateSection('faq', { eyebrow: e.target.value })}
            />
          </Field>
          <Field label="Heading" span={16}>
            <AppInput
              value={content.faq.heading}
              onChange={(e) => updateSection('faq', { heading: e.target.value })}
            />
          </Field>
          <Field label="Subtitle" span={24}>
            <TextArea
              rows={2}
              value={content.faq.subtitle}
              onChange={(e) => updateSection('faq', { subtitle: e.target.value })}
            />
          </Field>
          <Col span={24}>
            {content.faq.items.map((item, idx) => (
              <Card
                key={item.id || idx}
                size="small"
                style={{ marginBottom: 12 }}
                title={`Question #${idx + 1}`}
                extra={
                  <AppButton
                    danger
                    size="small"
                    icon={<DeleteOutlined />}
                    onClick={() =>
                      updateSection('faq', (cur) => ({
                        ...cur,
                        items: cur.items.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    Remove
                  </AppButton>
                }
              >
                <Row gutter={12}>
                  <Field label="Question" span={24}>
                    <AppInput
                      value={item.question}
                      onChange={(e) =>
                        updateSection('faq', (cur) => ({
                          ...cur,
                          items: cur.items.map((q, i) => (i === idx ? { ...q, question: e.target.value } : q)),
                        }))
                      }
                    />
                  </Field>
                  <Field label="Answer" span={24}>
                    <TextArea
                      rows={2}
                      value={item.answer}
                      onChange={(e) =>
                        updateSection('faq', (cur) => ({
                          ...cur,
                          items: cur.items.map((q, i) => (i === idx ? { ...q, answer: e.target.value } : q)),
                        }))
                      }
                    />
                  </Field>
                </Row>
              </Card>
            ))}
            <AppButton
              icon={<PlusOutlined />}
              onClick={() =>
                updateSection('faq', (cur) => ({
                  ...cur,
                  items: [
                    ...cur.items,
                    { id: `faq-${Date.now()}`, question: 'New Question', answer: 'Answer goes here.' },
                  ],
                }))
              }
            >
              Add FAQ Item
            </AppButton>
          </Col>
        </Row>
      ),
    },
    {
      key: 'footerCta',
      label: <Text strong>10. Final CTA &amp; Footer</Text>,
      children: (
        <Row gutter={16}>
          <Field label="CTA Heading" span={24}>
            <AppInput
              value={content.footerCta.heading}
              onChange={(e) => updateSection('footerCta', { heading: e.target.value })}
            />
          </Field>
          <Field label="CTA Subtitle" span={24}>
            <TextArea
              rows={2}
              value={content.footerCta.subtitle}
              onChange={(e) => updateSection('footerCta', { subtitle: e.target.value })}
            />
          </Field>
          <Field label="Primary Button Label" span={12}>
            <AppInput
              value={content.footerCta.primaryButton.label}
              onChange={(e) =>
                updateSection('footerCta', (cur) => ({
                  ...cur,
                  primaryButton: { ...cur.primaryButton, label: e.target.value },
                }))
              }
            />
          </Field>
          <Field label="Copyright Text" span={12}>
            <AppInput
              value={content.footerCta.copyrightText}
              onChange={(e) => updateSection('footerCta', { copyrightText: e.target.value })}
            />
          </Field>
        </Row>
      ),
    },
  ];

  return (
    <Card className="neu-card" variant="borderless">
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <Space size={8} align="center">
              <Text strong style={{ fontSize: 16 }}>
                Public Landing Page Content
              </Text>
              {dirty && <StatusTag color="orange" value="Unsaved Changes" label="Unsaved Changes" />}
              {!dirty && updatedAt && (
                <StatusTag color="green" value={`Published ${new Date(updatedAt).toLocaleDateString()}`} label={`Published ${new Date(updatedAt).toLocaleDateString()}`} />
              )}
            </Space>
            <div>
              <Text type="secondary" style={{ fontSize: 13 }}>
                Customize the copy, features, plans, and FAQ shown on the public marketing page (<code>/</code>).
              </Text>
            </div>
          </div>

          <Space wrap>
            <AppButton icon={<ReloadOutlined />} onClick={loadContent} disabled={saving || resetting}>
              Reload
            </AppButton>
            <AppButton icon={<EyeOutlined />} href="/" target="_blank" rel="noreferrer">
              View Landing Page
            </AppButton>
            <Popconfirm
              title="Reset landing page to factory defaults?"
              description="All custom edits will be replaced by the default marketing copy."
              okText="Reset"
              cancelText="Cancel"
              onConfirm={handleReset}
            >
              <AppButton icon={<UndoOutlined />} loading={resetting} disabled={saving}>
                Reset Defaults
              </AppButton>
            </Popconfirm>
            <AppButton
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={resetting}
              onClick={handleSave}
            >
              Save &amp; Publish
            </AppButton>
          </Space>
        </div>


        <Divider style={{ margin: '4px 0' }} />

        <Collapse defaultActiveKey={['hero']} items={collapseItems} />
      </Space>
    </Card>
  );
}
