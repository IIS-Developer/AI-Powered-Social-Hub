# Shared UI Component Library (`apps/web/src/components/shared`)

All shared UI primitives wrap Ant Design v5 with consistent density tokens, flat surfaces, accessibility attributes, and prop/ref pass-through. Direct imports of `Button`, `Select`, `Dropdown`, `Table`, `Modal`, `Drawer`, `Tabs`, `Tag`, `Input`, and `Form` from `antd` outside `src/components/shared` are flagged by ESLint (`no-restricted-imports`).

## Layout (`layout/AppShellParts.jsx`)

| Component | Purpose | Key Props |
| :--- | :--- | :--- |
| `TopBar` | Fixed top navigation bar displaying current page title from `lib/navigation.js` | `left`, `right`, `title`, `description`, `style` |
| `PageContainer` | Flex-column viewport-fit wrapper (`scrollMode="table"` locks page scroll) | `scrollMode` (`'auto' \| 'table'`), `children` |
| `PageToolbar` | Single-line compact toolbar (filters left, actions right) | `left`, `right`, `children` |
| `PageActionsSlot` | Slot in `TopBar` for page-level actions | `children` |
| `SidebarNav` / `SidebarItem` | Compact sidebar menu and label wrapper | `items`, `selectedKeys`, `onClick`, `collapsed` |

## Data (`AppTable.jsx`, `data/DataParts.jsx`)

| Component | Purpose | Key Props |
| :--- | :--- | :--- |
| `AppTable` | Sticky-header, auto-height scrolling table with column manager & sorting | `columns`, `dataSource`, `serverPagination`, `onTableChange`, `autoHeight` |
| `TableToolbar` | Compact toolbar directly above `AppTable` | `left`, `right`, `children` |
| `KpiStrip` | Responsive single-row KPI metric strip | `items`, `columns`, `children` |
| `StatTile` | Compact KPI metric tile (no nested card) | `label`, `value`, `suffix`, `hint`, `icon`, `trend`, `onClick` |
| `EmptyState` | Consistent empty-table/section fallback | `description`, `icon`, `action` |
| `TableSkeleton` / `CardSkeleton` | Height-reserving loading skeletons | `rows`, `minHeight` |

## Forms (`forms/FormParts.jsx`, `PhoneNumberInput.jsx`)

| Component | Purpose | Key Props |
| :--- | :--- | :--- |
| `AppButton` / `ActionButton` / `IconButton` | Prop/ref-forwarding buttons (`IconButton` enforces `aria-label`) | All AntD `Button` props + `title` |
| `AppInput` / `AppSelect` / `AppDropdown` | Prop/ref-forwarding inputs and dropdowns | All AntD props |
| `SearchInput` / `FilterBar` | Compact search input and single-row filter container | `placeholder`, `allowClear`, `children` |
| `PhoneNumberInput` | Country dial-code selector (default `+91 IN`) + national number input | `value`, `onChange`, `defaultCountryCode`, `disabled` |
| `FormModal` / `FormDrawer` | Flat AntD v5 modal/drawer (`destroyOnHidden`, `styles`) | All AntD `Modal` / `Drawer` props |
| `FormSection` / `FieldRow` | Multi-column form layout without nested cards | `title`, `description`, `columns`, `gap` |
| `ConfirmAction` / `CopyableCode` | Popconfirm wrapper and copy-to-clipboard code badge | `title`, `onConfirm`, `value`, `label` |

## Feedback & Settings (`feedback/FeedbackParts.jsx`, `settings/SettingsParts.jsx`)

| Component | Purpose | Key Props |
| :--- | :--- | :--- |
| `StatusTag` / `StatusDot` | Status chip or lightweight colored dot + text | `status`, `value`, `color`, `label` |
| `InlineAlert` | Compact inline alert | All AntD `Alert` props |
| `SettingsSection` / `SettingRow` / `ToggleRow` / `SettingsTabs` | Divider-separated settings layout | `title`, `description`, `label`, `control`, `checked`, `onChange` |
