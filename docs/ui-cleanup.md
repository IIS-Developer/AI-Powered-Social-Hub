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
