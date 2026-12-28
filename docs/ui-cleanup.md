# UI Cleanup & Migration Summary (Phase 3)

All authenticated pages and shared UI components were migrated to `@/components/shared` with ESLint `no-restricted-imports` raised to `error` (with `WhatsappQrConnectModal.jsx` exempted to remain untouched).

## Card & Density Improvements

| Page | Before (Cards) | After (Cards / Surfaces) | Key Changes |
| :--- | :--- | :--- | :--- |
| `users` | 1 outer card + table | 0 outer cards (`PageContainer scrollMode="table"`) | `PageToolbar`, `FilterBar`, `AppTable` autoHeight, 2-col `FieldRow` modals |
| `dynamic-fields` | 2 outer cards | 0 outer cards (table surface + form preview surface) | `PageToolbar`, `FilterBar`, 2-col `FieldRow` modals |
| `reports` | 5 cards (`4 StatCard` + outer card) | 0 cards (`KpiStrip` + `SettingsTabs` + `AppTable`) | `PageToolbar`, `KpiStrip`, `SettingsTabs`, `StatusTag` |
| `settings` | 1 outer card + N template cards | N flat template cards (no nested card-in-card) | `PageToolbar`, `FormModal`, `StatusTag` |
| `contacts` | 1 outer card + bulk cards | 0 outer cards (`PageContainer scrollMode="table"`) | `PageToolbar`, `FilterBar`, `StatusDot`, `FieldRow` modals |
| `campaigns` | 1 outer card + inner cards | 0 outer cards (`PageContainer scrollMode="table"`) | `PageToolbar`, `FilterBar`, `AppTable` autoHeight |
| `whatsapp` | 1 outer card | 0 outer cards (`PageContainer scrollMode="table"`) | `PageToolbar`, `FilterBar`, `StatusDot`, `FormModal` |
| `super-admin` | 1 outer card + permission cards | 0 outer cards on main view (`PageContainer scrollMode="table"`) | `PageToolbar`, `SettingsTabs`, `StatusTag` |
| `template-studio` | Multi-card studio | `PageContainer` + `PageToolbar` (canvas untouched) | `AppTable`, `FormModal`, `StatusTag` |
| `dashboard` | 12+ cards (next-step + KPIs + outer card) | 0 outer cards (`KpiStrip` + `SettingsSection` + `SettingsTabs`) | `PageToolbar`, `KpiStrip`, `StatusDot` |


## Addendum: Restored Comfortable Neumorphic Baseline

While preserving Phase 3's single shared component library (`@/components/shared`), card-budget discipline (no card-inside-card clutter), `KpiStrip`, `SettingsSection`, and `AppTable` sticky-header/column-manager architecture:

- **Restored Soft Dual Neumorphism (`apps/web/src/app/globals.css`):** Rewrote `globals.css` cleanly in 12 ordered sections with zero duplicate selectors, soft dual light/shadow tokens (`--neu-shadow-raised`, `--neu-shadow-raised-sm`, `--neu-shadow-inset`, `--neu-shadow-inset-sm`), calm translucent modal/drawer masks (`rgba(232, 232, 236, 0.72)`), and unclipped 1.5px focus/error borders. `.neu-table-surface` remains crisp `#FFFFFF` for dense data grids.
- **Comfortable Typography & Controls (`apps/web/src/lib/themeTokens.js`, `ThemeDensityContext.jsx`):** Restored `15px` body copy, `42px` control height, `12/13.5/15/16/20/24px` typography scale, and defaulted density to `comfortable` (via `sh_ui_density_v2`).
- **Multi-Hue Pastel Warmth (`DataParts.jsx`, `themeTokens.js`):** Restored soft pastel icon chips (`blue`, `lavender`, `mint`, `peach`, `pink`) across `KpiStrip` / `StatTile` and `EmptyState`.
- **Template Studio Beginner Polish:** Aligned `Quick Edit | Manual Settings` segmented control height with `Test PDF` / `Generate`, top-aligned Step 1 and Step 2, enlarged page selector buttons, and added a 3-step guide in `Quick Edit Card Details`.
