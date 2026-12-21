# MASTER PROMPT — Landing Page + Client Portal UX Redesign (AI Powered Social Hub)

> Copy everything below the line into a fresh agent session. It is self-contained.

---

## ROLE & CONTEXT

You are a senior full-stack engineer + product designer working on **AI Powered Social Hub**, a multi-tenant SaaS that lets client organizations (wedding studios, election/civic campaigns, schools, NGOs, businesses) manage contacts, run WhatsApp campaigns, design PDF templates interactively, generate personalized PDFs in bulk, and deliver them via WhatsApp.

**Repo layout (npm workspaces):**
- `apps/web` — Next.js 15 (App Router, client components) + Ant Design 5 + `@social-hub/shared`
- `apps/api` — Express 4 REST API at `/api/v1`, JWT+cookie auth, PostgreSQL, Swagger at `/api-docs`
- `packages/shared` — constants (`MODULE_KEYS`, `USER_ROLES`, `PERMISSIONS`, `FIELD_TYPES`) + zod auth schema
- `apps/api/src/database/migrations/` + `seeds/` — SQL migrations/seeds (`npm run db:migrate`, `db:seed`, `db:verify`)

**Existing routes (`apps/web/src/app/`):** `/` (placeholder landing), `/login`, `/admin/login` (super admin), `/dashboard`, `/super-admin`, `/contacts`, `/users`, `/dynamic-fields`, `/whatsapp`, `/template-studio`, `/pdf-delivery`, `/reports`, `/database-design`.

**Roles:** `super_admin` (platform owner), `client_admin` (organization owner), `client_staff` (team member with permission overrides).

**Modules (feature flags per client):** dashboard, users, dynamic_fields, contacts, whatsapp, campaigns, pdf_templates, pdf_generation, pdf_delivery, reports, whats_new.

**Auth/data layer already exists — DO NOT rebuild it:**
- `apps/web/src/services/apiClient.js`: `apiRequest`, `apiUpload`, `apiDownloadBlob`, token refresh, GET cache, `x-client-id` for super admin.
- `apps/web/src/context/AuthContext.jsx`: `user`, `limits`, `clientsList`, `activeClientId`, `login`, `logout`, `selectClientContext`, `refreshProfile`.
- `apps/web/src/components/AppShell.jsx`: sidebar shell, release-notes modal, route guards (`PUBLIC_ROUTES`, `CLIENT_SCOPED_ROUTES`).
- Middleware chain on API: `authenticate → requireTenant → requireModule → requirePermission → checkClientLimit`.

**Current design system (`apps/web/src/app/globals.css`):** CSS variables `--neu-base:#E8E8E8`, `--neu-surface`, `--neu-blue:#C8E0F4`, `--neu-pink:#F5E0E8`, `--neu-light`, `--neu-dark`, `--neu-accent:#7B68EE` (purple), `--neu-heading`, `--neu-text`, `--neu-muted`. Neumorphic utilities: `.neu-card`, `.button` variants (`.button--primary`, `.button--ghost`, `.button--compact`), inset inputs, progress bars. Soft dual shadows: `-6px -6px 16px rgba(255,255,255,.88), 6px 6px 16px rgba(196,198,208,.68)`.

---

## YOUR TASK

### PART A — Proper Public Landing Page (`/`)

Replace the placeholder `apps/web/src/app/page.jsx` with a **production-quality marketing landing page** for the product. It must be a **public route** (no auth required) and must not load the AppShell.

**Content sections (in order):**
1. **Navbar** — logo/wordmark, links (Features, How it works, Pricing/Plans hint, FAQ), "Client Login" → `/login`, "Admin Login" (subtle) → `/admin/login`, primary CTA "Start Free Trial" → `/login`.
2. **Hero** — headline + subheadline + dual CTA (Start Free Trial / Watch how it works → scroll to demo section). Include a lightweight product visual: an embedded **interactive mini-demo** or static SVG/CSS mock of the template-studio canvas — NOT a heavy video or screenshot dependency.
3. **Social proof strip** — stats row (e.g., "PDF templates designed", "Messages delivered", "Clients onboarded") using neumorphic stat cards; use plausible demo numbers clearly labeled, or wire to a public-safe endpoint if one exists — do not expose tenant data.
4. **Features grid** — 6–8 cards covering: WhatsApp campaigns, Excel contact import, dynamic custom fields, interactive PDF template studio, bulk personalized PDF generation, WhatsApp PDF delivery, role-based access, audit reports. Each card: icon (use `@ant-design/icons` only — already installed), title, 1–2 line description.
5. **How it works** — 3–4 step timeline (Import contacts → Design template → Generate PDFs → Deliver on WhatsApp).
6. **Use-case tabs or cards** — Wedding invitations, Election/civic outreach, School certificates, NGO drives, Business marketing.
7. **Pricing/Plans section** — 3 neumorphic pricing cards (Starter / Growth / Enterprise) with feature lists mapped to `client_limits` concepts (users, WhatsApp accounts, monthly messages, monthly PDFs, storage). Include a "Contact sales" CTA for Enterprise → mailto or `/login`.
8. **FAQ** — Ant Design `Collapse` with 5–6 Q&As (data privacy/opt-out, WhatsApp policy note, PDF fonts for Gujarati/Hindi, multi-user roles, data export).
9. **Final CTA + Footer** — CTA band, footer with product links, "Client Login", "Super Admin", copyright, version tag.

**Design rules for the landing page:**
- Neumorphism everywhere (raised/inset cards, soft dual shadows) but **multi-hue**: use the existing blue/pink pastel variables plus introduce 2–3 new accent pastels (e.g., mint `#D8F0E4`, peach `#FBE3D0`, lavender `#E4DEF8`) assigned per feature/use-case. Purple may remain one accent, not the only one.
- Keep it **light**: no heavy animation libraries, no video, no large image assets. CSS transitions ≤200ms, subtle hover lift. Respect `prefers-reduced-motion`.
- Fully responsive (mobile-first), accessible (semantic HTML, alt text, focus-visible rings, sufficient contrast — neumorphism often fails contrast; ensure text meets WCAG AA).
- Must work as a **server component shell + small client islands** where needed (navbar mobile menu, FAQ collapse, tabs). Do not `'use client'` the entire page if avoidable.

### PART B — Client Portal Enhancements (client_admin & client_staff)

Enhance existing pages — do not rewrite working API integrations. All changes must keep using `apiClient` + `AuthContext`.

**B1. Role-aware dashboard (`/dashboard`)**
- Today it shows generic stats. Make it role-aware:
  - `client_admin`: full overview — usage vs limits progress bars (users, WhatsApp accounts, monthly messages, monthly PDFs, storage), recent campaigns with status chips, pending PDF delivery count, quick actions (Import contacts, New campaign, Upload template).
  - `client_staff`: scoped view — only modules they have permission for; hide admin-only widgets; show "your recent activity" if an endpoint exists, otherwise their permitted modules' summaries.
- Add an onboarding empty-state for new clients (no contacts/templates yet) with step-by-step checklist linking to the right pages.

**B2. AppShell/navigation polish (`AppShell.jsx`)**
- Group sidebar items into sections: **Main** (Dashboard), **Audience** (Contacts, Contact Groups, Dynamic Fields), **Messaging** (WhatsApp, Templates & Campaigns), **Documents** (Template Studio, PDF Delivery, Reports), **Workspace** (Users, What's New).
- Filter menu items by the user's `enabledModules` + role (staff see only permitted modules; hide items leading to 403s).
- Add a workspace/tenant chip showing `clientName` for client users; keep super-admin client switcher.
- Mobile: ensure sider collapses to drawer; keep it lightweight.

**B3. Module-enabled empty states**
- Any page whose module is disabled for the tenant should show a friendly neumorphic empty state ("This feature isn't enabled for your workspace — contact your admin") instead of raw 403 errors. Implement via a shared `<ModuleDisabledState>` component checking `user.enabledModules`.

**B4. Contacts page (`/contacts`)**
- Add quick filters bar (search, group, opted-out toggle) if not present; keep existing import/export.
- Add a "duplicate mobile" warning style and consent badges (consent_given / is_opted_out) as small neumorphic chips.

**B5. Super admin (`/super-admin`)** — keep functional; minor UX pass only (consistent cards, confirm modals already exist). Do NOT change admin API contracts.

### PART C — Cross-cutting requirements

- **Design system first**: extend `globals.css` CSS variables into a proper token set — add accent palette variables (`--neu-mint`, `--neu-peach`, `--neu-lavender`, etc.), spacing/radius/shadow tokens, and utility classes (`.neu-inset`, `.neu-chip`, `.neu-stat`, `.neu-empty-state`, `.neu-badge--success|warning|danger`). Refactor existing pages to use tokens where touched — do not do a big-bang restyle of untouched pages.
- **Performance budget**: landing page initial JS ≤ ~150KB gzipped added weight; no new heavy deps without justification (prefer CSS/antd components already installed). Lazy-load below-the-fold sections if needed. Keep `next.config.mjs` optimizePackageImports.
- **Client-friendly language**: replace jargon ("tenant", "actorType", "module_key") in UI copy with plain words ("workspace", "team member", "feature").
- **Database changes allowed but minimal**: if a feature genuinely needs persistence (e.g., landing-page CTA signups, FAQ content), add a new numbered migration `002_*.sql` + update `verifyWorkflow.js` expected tables. Prefer reusing existing tables (`system_settings`, `app_releases`) over new ones. Do NOT modify `001_initial_schema.sql`.
- **API changes**: additive only — new endpoints under existing conventions (`authenticate → requireTenant → requireModule → requirePermission`, `sendSuccess`/`sendError`, zod inline schemas, audit logs for mutations). Never break existing contracts used by current pages.
- **Verification**: `npm run build` must pass; `npm test` must stay green; manually verify `/`, `/login`, `/dashboard` render for all three roles (seeded accounts: `superadmin@socialhub.local`/`Admin@12345`, `admin@election-demo.local`/`Client@12345`, `staff@election-demo.local`/`Staff@12345`).

### Explicit NON-goals
- No dark mode, no animations library (framer-motion etc.), no Tailwind migration, no backend rewrites, no changes to the WhatsApp/PDF pipelines, no new auth mechanism.
- Do not touch `apps/api/src/modules/whatsapp`, `pdf-*`, `campaigns` logic.

### Acceptance criteria
1. `/` is a polished public landing page (all 9 sections), zero auth required, fast.
2. Dashboard adapts correctly for all 3 roles; staff never see forbidden modules.
3. Sidebar is grouped, module-filtered, and mobile-friendly.
4. Neumorphic multi-accent design system in `globals.css`; all touched pages use tokens.
5. No console errors; `npm run build` + `npm test` green; DB verify still passes.
6. Everything documented: update `CHANGELOG.md` (new version entry) and `docs/task-tracker.csv` if scope maps to tasks.

---

## END OF PROMPT
