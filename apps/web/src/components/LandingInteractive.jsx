'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  FilePdfOutlined,
  LoginOutlined,
  MenuOutlined,
  MessageOutlined,
} from '@ant-design/icons';
import { Collapse } from 'antd';
import { DEFAULT_LANDING_CONTENT } from '@social-hub/shared';
import { useAuth } from '../context/AuthContext';

export function LandingNavbar({ content }) {
  const { user, authReady } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const nav = content || DEFAULT_LANDING_CONTENT.navbar;

  return (
    <header className="landing-nav">
      <div className="landing-nav-inner">
        <Link href="/" className="landing-nav-brand">
          <span className="chip chip--sm" aria-hidden="true">
            <FilePdfOutlined />
          </span>
          <span className="landing-nav-brand-text">
            <span className="landing-nav-brand-name">{nav.brandName}</span>
            <span className="landing-nav-brand-sub">{nav.brandSubtitle}</span>
          </span>
        </Link>

        <nav aria-label="Primary navigation" className="landing-nav-links">
          <a href="#features" className="landing-nav-link">{nav.links.features}</a>
          <a href="#how-it-works" className="landing-nav-link">{nav.links.howItWorks}</a>
          <a href="#plans" className="landing-nav-link">{nav.links.plans}</a>
          <a href="#faq" className="landing-nav-link">{nav.links.faq}</a>
        </nav>

        <div className="landing-nav-actions">
          {user ? (
            <Link href="/dashboard" className="button button--primary button--compact" style={{ textDecoration: 'none' }}>
              <span>{nav.buttons?.workspaceButton || DEFAULT_LANDING_CONTENT.navbar.buttons.workspaceButton}</span>
              <ArrowRightOutlined />
            </Link>
          ) : authReady ? (
            <>
              <Link href="/login" className="button button--compact landing-nav-hide-sm" style={{ textDecoration: 'none' }}>
                <LoginOutlined />
                <span>{nav.buttons.clientLogin}</span>
              </Link>
              <Link href="/login" className="button button--primary button--compact" style={{ textDecoration: 'none' }}>
                <span>{nav.buttons.primaryCta}</span>
              </Link>
            </>
          ) : null}
          <button
            type="button"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="button button--compact landing-nav-burger"
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? <CloseOutlined /> : <MenuOutlined />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="landing-nav-mobile">
          <a href="#features" className="landing-nav-link" onClick={() => setMobileOpen(false)}>{nav.links.features}</a>
          <a href="#how-it-works" className="landing-nav-link" onClick={() => setMobileOpen(false)}>{nav.links.howItWorks}</a>
          <a href="#plans" className="landing-nav-link" onClick={() => setMobileOpen(false)}>{nav.links.plans}</a>
          <a href="#faq" className="landing-nav-link" onClick={() => setMobileOpen(false)}>{nav.links.faq}</a>
          {user ? (
            <Link href="/dashboard" className="landing-nav-link" onClick={() => setMobileOpen(false)}>
              {nav.buttons?.workspaceButton || DEFAULT_LANDING_CONTENT.navbar.buttons.workspaceButton}
            </Link>
          ) : authReady ? (
            <Link href="/login" className="landing-nav-link" onClick={() => setMobileOpen(false)}>{nav.buttons.clientLogin}</Link>
          ) : null}
        </div>
      )}
    </header>
  );
}

export function HeroMiniDemo({ content }) {
  const wf = content || DEFAULT_LANDING_CONTENT.workflowCard;
  const steps = (wf.steps || []).map((s) => ({
    num: s.number,
    title: s.title,
    desc: s.description,
    chip: s.roleBadge,
  }));

  return (
    <div id="demo-preview" className="neu-card neu-float" style={{ padding: 22, borderRadius: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <span style={{ fontWeight: 700, fontSize: 15, color: 'var(--neu-heading)' }}>
          {wf.title}
        </span>
        <span className="neu-badge neu-badge--success">
          <CheckCircleOutlined /> {wf.rightBadge}
        </span>
      </div>

      <div style={{ display: 'grid', gap: 12 }}>
        {steps.map((s) => (
          <div
            key={s.num}
            style={{
              padding: '12px 14px',
              borderRadius: 14,
              background: 'var(--neu-surface)',
              boxShadow: 'var(--neu-shadow-inset)',
              display: 'flex',
              gap: 12,
              alignItems: 'flex-start',
            }}
          >
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: 10,
                background: 'var(--neu-accent)',
                color: '#FFFFFF',
                fontWeight: 800,
                fontSize: 13,
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              {s.num}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--neu-heading)' }}>{s.title}</span>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--neu-accent)' }}>{s.chip}</span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 13.5, lineHeight: 1.5, color: 'var(--neu-text)' }}>
                {s.desc}
              </p>
            </div>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, color: 'var(--neu-muted)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <MessageOutlined style={{ color: '#0F766E' }} /> Real-time Status &amp; Background Delivery
        </span>
        <span>Role-Based Access Control</span>
      </div>
    </div>
  );
}

const USE_CASES = [
  {
    key: 'wedding',
    title: 'Wedding Studios',
    chipClass: 'chip--pink',
    headline: 'Send 1,000+ personalized wedding cards in minutes',
    summary: 'Upload your Canva or designer PDF once, draw a box for Guest Name, import your Excel guest list, and deliver individual PDFs on WhatsApp.',
    bullets: ['Supports English, Gujarati & Hindi names', 'Multi-page invitations with custom fonts', 'Zero manual renaming or ZIP emailing'],
  },
  {
    key: 'civic',
    title: 'Election & Civic',
    chipClass: 'chip',
    headline: 'Booth slips & ward updates at scale',
    summary: 'Generate personalized voter information slips with booth number, polling station, and ward details, and track every WhatsApp delivery.',
    bullets: ['Built-in opt-out & consent compliance', 'Instant search & jump-to-row for large lists', 'Retry failed deliveries without duplicates'],
  },
  {
    key: 'schools',
    title: 'Schools & Colleges',
    chipClass: 'chip--mint',
    headline: 'Certificates, admit cards & fee receipts',
    summary: 'Produce individualized achievement certificates or event passes from a student spreadsheet and send them directly to parents or students.',
    bullets: ['Auto-fit long student names inside boxes', 'Landscape & portrait PDF layouts', 'Role-based staff access controls'],
  },
  {
    key: 'ngo',
    title: 'NGOs & Community',
    chipClass: 'chip--peach',
    headline: 'Donor receipts & event passes',
    summary: 'Keep donor and volunteer groups organized, run festival greetings from Excel, and audit every message sent by your team.',
    bullets: ['WhatsApp DM preview before blasting', 'Quick emoji templates for greetings', 'Full delivery & audit trail in Reports'],
  },
  {
    key: 'business',
    title: 'Business Marketing',
    chipClass: 'chip--lavender',
    headline: 'VIP passes, summit invites & updates',
    summary: 'Run targeted WhatsApp broadcasts from Excel or saved groups with personalized placeholders and clear usage limits per workspace.',
    bullets: ['Multi-workspace isolation for agencies', 'No phonebook saving required to send', 'Live delivery status & failure reasons'],
  },
];

export function UseCasesSection({ tabs }) {
  const list = (tabs && tabs.length ? tabs : DEFAULT_LANDING_CONTENT.useCases.tabs).map((t) => ({
    key: t.id,
    title: t.tabLabel,
    chipClass: t.chipClass,
    headline: t.headline,
    summary: t.description,
    bullets: t.bullets || [],
  }));
  const [activeKey, setActiveKey] = useState(list[0]?.key || 'wedding');
  const active = list.find((u) => u.key === activeKey) || list[0];

  return (
    <div className="neu-card" style={{ padding: 28, borderRadius: '1.5rem' }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 22 }}>
        {list.map((u) => (
          <button
            key={u.key}
            type="button"
            onClick={() => setActiveKey(u.key)}
            className={`button button--compact ${activeKey === u.key ? 'button--primary' : ''}`}
          >
            {u.title}
          </button>
        ))}
      </div>

      <div className="neu-inset" style={{ padding: 24 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 20, alignItems: 'center' }}>
          <div>
            <span className={`neu-badge ${active.key === 'schools' ? 'neu-badge--success' : 'neu-badge--warning'}`} style={{ marginBottom: 10 }}>
              {active.title}
            </span>
            <h3 style={{ margin: '0 0 8px 0', fontSize: 22, color: 'var(--neu-heading)' }}>{active.headline}</h3>
            <p style={{ margin: 0, color: 'var(--neu-text)', fontSize: 15, lineHeight: 1.6 }}>{active.summary}</p>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 10, color: 'var(--neu-heading)', fontSize: 14.5 }}>
            {active.bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

const FAQ_ITEMS = [
  {
    key: '1',
    label: 'How does data privacy & opt-out compliance work?',
    children: (
      <p style={{ margin: 0 }}>
        Every contact includes consent tracking and an explicit Opt-Out toggle. Opted-out numbers are automatically excluded from both WhatsApp text campaigns and bulk PDF deliveries, and every action is recorded in the workspace audit log.
      </p>
    ),
  },
  {
    key: '2',
    label: 'How does WhatsApp sending work without paid Cloud API fees?',
    children: (
      <p style={{ margin: 0 }}>
        Your workspace links a WhatsApp number via QR code or pairing code (like WhatsApp Web). Messages and personalized PDFs are sent directly through your linked number, and recipients do not need to be saved in your phonebook.
      </p>
    ),
  },
  {
    key: '3',
    label: 'Are Gujarati and Hindi names supported inside generated PDFs?',
    children: (
      <p style={{ margin: 0 }}>
        Yes. Our PDF engine includes a dedicated Chromium HTML-overlay renderer for non-Latin scripts, ensuring Gujarati and Hindi names render cleanly inside your chosen placement boxes.
      </p>
    ),
  },
  {
    key: '4',
    label: 'Can I invite team members and restrict what they can access?',
    children: (
      <p style={{ margin: 0 }}>
        Yes. Workspace Owners can create staff accounts, assign roles, and toggle individual permissions (View, Add, Edit, Delete, Import, Export, Send) per feature. Staff only see the tools they are permitted to use.
      </p>
    ),
  },
  {
    key: '5',
    label: 'Can we upload our own Canva or designer PDF templates?',
    children: (
      <p style={{ margin: 0 }}>
        Yes. Upload any multi-page PDF in Template Studio, drag to draw boxes on any page, link each box to an Excel/CSV column, preview every row with wrap-aware auto-fit, and generate or send in bulk.
      </p>
    ),
  },
  {
    key: '6',
    label: 'Can we export contacts and delivery logs?',
    children: (
      <p style={{ margin: 0 }}>
        Yes. Contacts and custom fields export cleanly to Excel (.xlsx) with formula-injection protection, and Reports provides filterable delivery logs for both PDFs and WhatsApp messages.
      </p>
    ),
  },
];

export function FaqAccordion({ items }) {
  const source = Array.isArray(items) ? items : DEFAULT_LANDING_CONTENT.faq.items;
  const collapseItems = source.map((item, idx) => ({
    key: item.id || String(idx + 1),
    label: item.question,
    children: <p style={{ margin: 0 }}>{item.answer}</p>,
  }));
  return (
    <div className="neu-card" style={{ padding: 16, borderRadius: '1.5rem' }}>
      <Collapse
        items={collapseItems}
        defaultActiveKey={collapseItems[0] ? [collapseItems[0].key] : []}
        bordered={false}
        style={{ background: 'transparent' }}
      />
    </div>
  );
}
