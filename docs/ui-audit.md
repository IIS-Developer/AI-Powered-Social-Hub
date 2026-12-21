# UI & Readability Audit — AI Powered Social Hub

**Date:** 2026-12-15  
**Scope:** `apps/web` — Public Landing (`/`), Auth Portals (`/login`, `/admin/login`), AppShell, Dashboard, Contacts, Users, Custom Fields, WhatsApp, Template Studio, Send PDFs, Reports, Super Admin, and Database Design.

---

## Prioritized Punch List

### P0 — Contrast, Tokens & Readability (`globals.css`)
1. **Muted text contrast on `#E8E8E8`:** `--neu-muted: #71717A` sits just below 4.5:1 on `#E8E8E8` for small captions. Darken `--neu-muted` to `#575762` (≥ 5.2:1 WCAG AA contrast).
2. **Missing semantic & spacing tokens:** Add `--neu-success`, `--neu-warning`, `--neu-info`, `--neu-danger`, `--neu-focus-ring`, `--neu-radius-pill`, and `--space-1`..`--space-6`.
3. **Subtle micro-animations:** Add CSS-only `neu-fade-up` (≤ 220ms) for page content entrance, `neu-float` (3s ambient) for the hero demo card, and `.neu-well` / `.neu-badge--info` / `.neu-badge--muted`, all disabled under `prefers-reduced-motion: reduce`.

### P1 — AppShell & Navigation (`AppShell.jsx`)
1. **Sidebar section grouping:** Organize items into **Main**, **Audience**, **Messaging**, **Documents**, and **Workspace** (for Super Admin) while preserving `hasModule` + `hasPerm` filtering and persistent collapse state.
2. **Header polish:** Add an unread dot (`Badge`) on the `Updates` bell when `unseenIds.length > 0`, a clean user avatar chip beside the user's name, and smooth sider width transition (`180ms ease`).
3. **Mobile tap targets:** Ensure header/sidebar interactive buttons meet ≥ 44px touch height.

### P2 — Page-Level Polish
1. **Dashboard (`/dashboard`):** Apply `.neu-stat` to stat cards for consistent hover lift and shadow depth; wrap page content in `.neu-fade-up`.
2. **Auth Portals (`/login`, `/admin/login`):** Add `.neu-fade-up` entrance and a clear `"Forgot your workspace code?"` helper hint on `/login`.
3. **WhatsApp (`/whatsapp`):** Display QR code and pairing code inside `.neu-well` inset containers with a one-click copyable pairing code block.
4. **Landing Page (`/` + `LandingInteractive.jsx`):** Add centered section eyebrow labels, consistent `64px` section spacing, and subtle `.neu-float` on `HeroMiniDemo`.
