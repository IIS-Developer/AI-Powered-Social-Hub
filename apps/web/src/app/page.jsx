import React from 'react';
import Link from 'next/link';
import { headers } from 'next/headers';
import {
  ArrowRightOutlined,
  BarChartOutlined,
  CheckOutlined,
  CloudUploadOutlined,
  EditOutlined,
  FileExcelOutlined,
  FilePdfOutlined,
  FormOutlined,
  MessageOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { DEFAULT_LANDING_CONTENT, mergeLandingContent } from '@social-hub/shared';
import LandingReveal from '../components/LandingReveal';
import {
  FaqAccordion,
  HeroMiniDemo,
  LandingNavbar,
  UseCasesSection,
} from '../components/LandingInteractive';

export const dynamic = 'force-dynamic';

const ICON_MAP = {
  MessageOutlined: <MessageOutlined />,
  FileExcelOutlined: <FileExcelOutlined />,
  FormOutlined: <FormOutlined />,
  EditOutlined: <EditOutlined />,
  FilePdfOutlined: <FilePdfOutlined />,
  SendOutlined: <SendOutlined />,
  TeamOutlined: <TeamOutlined />,
  BarChartOutlined: <BarChartOutlined />,
};

async function getLandingContent() {
  const internalRaw = String(process.env.INTERNAL_API_BASE_URL || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  const publicRaw = String(process.env.NEXT_PUBLIC_API_BASE_URL || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  let baseUrl = '';
  if (/^https?:\/\//i.test(internalRaw)) {
    baseUrl = /\/api\/v1$/i.test(internalRaw) ? internalRaw : `${internalRaw}/api/v1`;
  } else if (/^https?:\/\//i.test(publicRaw)) {
    baseUrl = publicRaw;
  } else if (process.env.VERCEL) {
    try {
      const hdrs = await headers();
      const host = hdrs.get('x-forwarded-host') || hdrs.get('host');
      const proto = hdrs.get('x-forwarded-proto') || 'https';
      if (host) {
        baseUrl = `${proto}://${host}/api/v1`;
      }
    } catch {
      // fall through to default
    }
  }
  if (!baseUrl) {
    baseUrl = 'http://localhost:4000/api/v1';
  }

  try {
    const res = await fetch(`${baseUrl}/public/landing-content`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      return DEFAULT_LANDING_CONTENT;
    }
    const json = await res.json();
    return mergeLandingContent(json?.data?.content);
  } catch {
    return DEFAULT_LANDING_CONTENT;
  }
}

export async function generateMetadata() {
  const content = await getLandingContent();
  return {
    title: content?.navbar?.brandName || DEFAULT_LANDING_CONTENT.navbar.brandName,
    description: content?.hero?.subtitle || DEFAULT_LANDING_CONTENT.hero.subtitle,
  };
}

export default async function LandingPage() {
  const content = await getLandingContent();
  const { navbar, hero, workflowCard, stats, features, howItWorks, useCases, plans, faq, footerCta } = content;

  return (
    <div className="neu-shell" style={{ minHeight: '100vh', padding: '18px 20px 64px' }}>
      <div style={{ maxWidth: 1220, margin: '0 auto' }}>
        {/* 1. Navbar */}
        <LandingNavbar content={navbar} />

        {/* 2. Hero */}
        <section style={{ marginBottom: 44 }}>
          <div className="neu-card" style={{ padding: '32px 28px', borderRadius: '1.75rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: 32, alignItems: 'center' }}>
              <div>
                <span className="neu-badge neu-badge--success lp-anim" style={{ marginBottom: 14, '--lp-delay': '40ms' }}>
                  <SafetyCertificateOutlined /> {hero.badge}
                </span>
                <h1 className="lp-anim" style={{ margin: '0 0 14px 0', fontSize: 'clamp(2rem, 3.6vw, 2.75rem)', lineHeight: 1.15, color: 'var(--neu-heading)', '--lp-delay': '90ms' }}>
                  {hero.headline}
                </h1>
                <p className="lp-anim" style={{ margin: '0 0 24px 0', fontSize: 16.5, lineHeight: 1.65, color: 'var(--neu-text)', '--lp-delay': '150ms' }}>
                  {hero.subtitle}
                </p>
                <div className="lp-anim" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', '--lp-delay': '210ms' }}>
                  <Link href="/login" className="button button--primary" style={{ textDecoration: 'none' }}>
                    <span>{hero.primaryCta}</span>
                    <ArrowRightOutlined />
                  </Link>
                  <a href="#demo-preview" className="button" style={{ textDecoration: 'none' }}>
                    <CloudUploadOutlined />
                    <span>{hero.secondaryCta}</span>
                  </a>
                </div>
              </div>

              <div className="lp-anim" style={{ '--lp-delay': '140ms' }}>
                <HeroMiniDemo content={workflowCard} />
              </div>
            </div>
          </div>
        </section>

        {/* 3. Social Proof Strip */}
        <section aria-label="Platform highlights" style={{ marginBottom: 52 }}>
          <LandingReveal>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 18 }}>
              {stats.map((s) => (
                <div key={s.label} className="neu-stat">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                    <span className={`chip chip--sm ${s.chipClass}`} aria-hidden="true">
                      <CheckOutlined />
                    </span>
                    <span style={{ fontSize: 26, fontWeight: 800, color: 'var(--neu-heading)' }}>{s.value}</span>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--neu-heading)' }}>{s.label}</div>
                  <div style={{ fontSize: 13, color: 'var(--neu-muted)', marginTop: 2 }}>{s.note}</div>
                </div>
              ))}
            </div>
          </LandingReveal>
        </section>

        {/* 4. Features Grid */}
        <section id="features" style={{ marginBottom: 56 }}>
          <LandingReveal>
            <div style={{ textAlign: 'center', maxWidth: 680, margin: '0 auto 28px' }}>
              <span className="neu-eyebrow">{features.eyebrow}</span>
              <h2 style={{ margin: '0 0 8px 0', fontSize: 30 }}>{features.heading}</h2>
              <p style={{ margin: 0, fontSize: 16, color: 'var(--neu-muted)' }}>
                {features.subtitle}
              </p>
            </div>
          </LandingReveal>
          <LandingReveal delay={90}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(255px, 1fr))', gap: 20 }}>
              {features.items.map((f, fi) => (
                <article key={f.id || f.title} className="neu-card lp-card-hover" style={{ padding: 22, borderRadius: '1.35rem', '--lp-delay': `${fi * 40}ms` }}>
                  <span className={`chip ${f.chipClass}`} aria-hidden="true" style={{ marginBottom: 14 }}>
                    {ICON_MAP[f.icon] || <MessageOutlined />}
                  </span>
                  <h3 style={{ margin: '0 0 8px 0', fontSize: 17.5, color: 'var(--neu-heading)' }}>{f.title}</h3>
                  <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: 'var(--neu-text)' }}>{f.description}</p>
                </article>
              ))}
            </div>
          </LandingReveal>
        </section>

        {/* 5. How It Works */}
        <section id="how-it-works" style={{ marginBottom: 56 }}>
          <LandingReveal>
            <div style={{ textAlign: 'center', maxWidth: 640, margin: '0 auto 28px' }}>
              <span className="neu-eyebrow">{howItWorks.eyebrow}</span>
              <h2 style={{ margin: '0 0 8px 0', fontSize: 30 }}>{howItWorks.heading}</h2>
              <p style={{ margin: 0, fontSize: 16, color: 'var(--neu-muted)' }}>
                {howItWorks.subtitle}
              </p>
            </div>
          </LandingReveal>
          <LandingReveal delay={90}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 18 }}>
              {howItWorks.steps.map((st) => (
                <div key={st.stepLabel} className="neu-card lp-card-hover" style={{ padding: 22, borderRadius: '1.35rem' }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--neu-accent)', letterSpacing: '0.06em', marginBottom: 8 }}>
                    STEP {st.stepLabel}
                  </div>
                  <h3 style={{ margin: '0 0 8px 0', fontSize: 17.5 }}>{st.title}</h3>
                  <p style={{ margin: 0, fontSize: 14.5, color: 'var(--neu-text)', lineHeight: 1.55 }}>{st.description}</p>
                </div>
              ))}
            </div>
          </LandingReveal>
        </section>

        {/* 6. Use Cases */}
        <section id="use-cases" style={{ marginBottom: 56 }}>
          <LandingReveal>
            <div style={{ textAlign: 'center', maxWidth: 640, margin: '0 auto 28px' }}>
              <span className="neu-eyebrow">{useCases.eyebrow}</span>
              <h2 style={{ margin: '0 0 8px 0', fontSize: 30 }}>{useCases.heading}</h2>
              <p style={{ margin: 0, fontSize: 16, color: 'var(--neu-muted)' }}>
                {useCases.subtitle}
              </p>
            </div>
          </LandingReveal>
          <LandingReveal delay={90}>
            <UseCasesSection tabs={useCases.tabs} />
          </LandingReveal>
        </section>

        {/* 7. Pricing / Plans */}
        <section id="plans" style={{ marginBottom: 56 }}>
          <LandingReveal>
            <div style={{ textAlign: 'center', maxWidth: 640, margin: '0 auto 28px' }}>
              <span className="neu-eyebrow">{plans.eyebrow}</span>
              <h2 style={{ margin: '0 0 8px 0', fontSize: 30 }}>{plans.heading}</h2>
              <p style={{ margin: 0, fontSize: 16, color: 'var(--neu-muted)' }}>
                {plans.subtitle}
              </p>
            </div>
          </LandingReveal>
          <LandingReveal delay={90}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 22 }}>
              {plans.items.map((plan) => (
                <div
                  key={plan.id || plan.name}
                  className="neu-card lp-card-hover"
                  style={{
                    padding: 26,
                    borderRadius: '1.5rem',
                    border: plan.isPopular ? '2px solid var(--neu-accent)' : '1px solid rgba(255,255,255,0.78)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                      <span className={`chip chip--sm ${plan.chipClass}`} aria-hidden="true">
                        <CheckOutlined />
                      </span>
                      {plan.isPopular && (
                        <span className="neu-badge neu-badge--success">{plan.badge || 'Most Popular'}</span>
                      )}
                    </div>
                    <h3 style={{ margin: '0 0 4px 0', fontSize: 21 }}>{plan.name}</h3>
                    <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--neu-heading)', marginBottom: 4 }}>{plan.price}</div>
                    <p style={{ margin: '0 0 18px 0', fontSize: 14, color: 'var(--neu-muted)' }}>{plan.tagline}</p>
                    <ul style={{ margin: '0 0 22px 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 9, fontSize: 14.5, color: 'var(--neu-text)' }}>
                      {(plan.bullets || []).map((lim) => (
                        <li key={lim}>{lim}</li>
                      ))}
                    </ul>
                  </div>
                  <Link
                    href={plan.ctaHref || '/login'}
                    className={`button ${plan.isPopular ? 'button--primary' : ''}`}
                    style={{ textDecoration: 'none', width: '100%' }}
                  >
                    <span>{plan.ctaLabel}</span>
                    <ArrowRightOutlined />
                  </Link>
                </div>
              ))}
            </div>
          </LandingReveal>
        </section>

        {/* 8. FAQ */}
        <section id="faq" style={{ marginBottom: 56 }}>
          <LandingReveal>
            <div style={{ textAlign: 'center', maxWidth: 640, margin: '0 auto 24px' }}>
              <span className="neu-eyebrow">{faq.eyebrow}</span>
              <h2 style={{ margin: '0 0 8px 0', fontSize: 30 }}>{faq.heading}</h2>
              <p style={{ margin: 0, fontSize: 16, color: 'var(--neu-muted)' }}>
                {faq.subtitle}
              </p>
            </div>
          </LandingReveal>
          <LandingReveal delay={90}>
            <FaqAccordion items={faq.items} />
          </LandingReveal>
        </section>

        {/* 9. Final CTA + Footer */}
        <section className="neu-card" style={{ padding: '32px 28px', borderRadius: '1.75rem', textAlign: 'center', marginBottom: 32 }}>
          <LandingReveal>
            <h2 style={{ margin: '0 0 10px 0', fontSize: 28 }}>{footerCta.heading}</h2>
            <p style={{ margin: '0 auto 20px', maxWidth: 600, fontSize: 16, color: 'var(--neu-text)' }}>
              {footerCta.subtitle}
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
              <Link href={footerCta.primaryButton?.href || '/login'} className="button button--primary" style={{ textDecoration: 'none' }}>
                <span>{footerCta.primaryButton?.label || 'Client & Staff Login'}</span>
                <ArrowRightOutlined />
              </Link>
            </div>
          </LandingReveal>
        </section>

        <footer
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 14,
            padding: '16px 8px',
            borderTop: '1px solid rgba(208, 208, 208, 0.65)',
            fontSize: 13.5,
            color: 'var(--neu-muted)',
          }}
        >
          <span>{footerCta.copyrightText}</span>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <a href="#features" style={{ color: 'var(--neu-muted)', textDecoration: 'none' }}>{footerCta.footerLinks?.features || 'Features'}</a>
            <a href="#plans" style={{ color: 'var(--neu-muted)', textDecoration: 'none' }}>{footerCta.footerLinks?.plans || 'Plans'}</a>
            <a href="#faq" style={{ color: 'var(--neu-muted)', textDecoration: 'none' }}>{footerCta.footerLinks?.faq || 'FAQ'}</a>
            <Link href="/login" style={{ color: 'var(--neu-heading)', fontWeight: 600, textDecoration: 'none' }}>{footerCta.footerLinks?.clientLogin || 'Client Login'}</Link>
          </div>
        </footer>
      </div>
    </div>
  );
}
