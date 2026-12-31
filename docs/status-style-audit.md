# Status & Small Label Style Audit

Branch: `fix/unified-status-tags`

## Phase 0: Before-State Audit

### Key Visual Inconsistencies Found
1. **Same meaning, different component & depth:**
   - `Consented` in Contacts uses `.neu-badge--success` (mint `#D8F0E4`, white border, raised neumorphic shadow `--neu-shadow-raised-sm`, dark green `#14532D`, Title Case).
   - `Completed`, `Active`, `Sent`, `Delivered` use AntD `<Tag color="green">` via `StatusTag` (very pale AntD green fill, bright green border/text, flat/no shadow, `UPPERCASE`).
   - `On WhatsApp` / `Not on WhatsApp` / `ACTIVE` / `OFFLINE` use `<StatusDot>` (8px dot + capitalized text, no pill).
2. **Negative / Neutral outcomes using wrong tones:**
   - `inactive` in `activeStatusColor()` maps to `red` (danger) instead of `neutral`.
   - `skipped` in `deliveryStatusColor()` maps to `gold` (warning) instead of `neutral`.
   - `scheduled` in `deliveryStatusColor()` and `campaignStatusColor()` maps to `purple` (brand accent) instead of `info`.
   - `LOGIN_SUCCESS`, `LOGOUT`, `LOGIN_FAILED` in Dashboard/Reports audit tables all render as `purple` (`StatusTag value={a} color="purple"`), hiding whether an auth event succeeded, failed, or logged out.
3. **Inconsistent sizes & casing:**
   - `.ant-tag` sets `font-size: 13.5px; padding: 3px 11px`, but inline overrides in `template-studio` (`fontSize: 10`, `fontSize: 11`) and `SocketStatusChip` (`fontSize: 12`) shrink text below 13px.
   - `StatusTag` forces `.toUpperCase()` on `value`, while `label` props and `.neu-badge` use Title Case, and `template-studio` overrides `textTransform: 'capitalize'`.

### Inventory of Label Usages (Before)

| File | Component / Class | Example Text | Tone / Color Used | Fill | Border | Shadow | Text Color | Case | Height / Padding | Font Size & Weight |
|---|---|---|---|---|---|---|---|---|---|---|
| `apps/web/src/components/shared/StatusTag.jsx` | `StatusTag` (`antd` `Tag`) | `ACTIVE`, `COMPLETED` | AntD preset (`green`, `red`, `blue`, `orange`, `gold`, `purple`, `volcano`, `geekblue`, `default`) | AntD pale preset | AntD 1px colored | None | AntD preset text | `UPPERCASE` (if `value`) / as-is (`label`) | `padding: 3px 11px` | `13.5px`, `600` |
| `apps/web/src/app/globals.css` | `.neu-badge--*` | `Consented`, `Opted Out` | `success`, `warning`, `danger`, `info`, `muted` | `--neu-mint/peach/pink/blue/surface-inset` | `var(--neu-border-light)` | `var(--neu-shadow-raised-sm)` | `#14532D`, `#7C2D12`, `#881337`, `#1E3A8A`, `--neu-muted` | Title Case | `padding: 4px 12px` | `13.5px`, `600` |
| `apps/web/src/components/shared/feedback/FeedbackParts.jsx` | `StatusDot` | `On WhatsApp`, `Active` | `green`, `blue`, `red`, `gold`, `purple`, `default` | Transparent (8px dot) | None | None | `var(--neu-text)` | `capitalize` | Inline | `13.5px`, `400` |
| `apps/web/src/app/(app)/contacts/page.jsx` | `.neu-badge`, `StatusDot`, `StatusTag` | `Consented`, `Opted Out`, `New`, `3` | `neu-badge--*`, `green`/`blue`/`orange`/`red`/`purple` | Mixed | Mixed | Mixed | Mixed | Mixed | Mixed | `13.5px` |
| `apps/web/src/app/(app)/campaigns/page.client.jsx` | `StatusTag` | `COMPLETED`, `SCHEDULED`, `Empty`, `WhatsApp Preview` | `green`, `red`, `orange`, `blue`, `purple`, `default` | AntD preset | AntD preset | None | AntD preset | `UPPERCASE` / Title | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/app/(app)/dashboard/page.jsx` | `StatusTag`, `StatusDot` | `ACTIVE`, `LOGIN SUCCESS`, `Standard Workspace` | `green`, `red`, `purple`, `blue` | AntD preset | AntD preset | None | AntD preset | `UPPERCASE` / Title | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/app/(app)/reports/page.jsx` | `StatusTag` | `DELIVERED`, `PDF`, `Message`, `LOGOUT` | `green`, `red`, `purple`, `blue`, `orange` | AntD preset | AntD preset | None | AntD preset | `UPPERCASE` / Title | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/app/(app)/whatsapp/page.client.jsx` | `StatusDot` | `ACTIVE`, `QR READY`, `CONNECTING`, `OFFLINE` | `green`, `processing`, `blue`, `default` | Dot only | None | None | `var(--neu-text)` | `capitalize` | Inline | `13.5px` |
| `apps/web/src/app/(app)/users/page.jsx` | `StatusTag` | `Client Admin`, `Staff`, `You` | `gold`, `blue`, `purple` | AntD preset | AntD preset | None | AntD preset | Title Case | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/app/(app)/super-admin/page.jsx` | `StatusTag` | `v1.0.0`, `Full Access`, `published` | `purple`, `green`, `orange`, `gold` | AntD preset | AntD preset | None | AntD preset | Mixed | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/app/(app)/template-studio/page.client.jsx` | `StatusTag` | `Per-Recipient`, `Page 1`, `Preview: ...` | `purple`, `geekblue`, `default`, `green` | AntD preset | AntD preset | None | AntD preset | Mixed | `3px 11px` | `10px`–`13.5px`, `600` |
| `apps/web/src/app/(app)/settings/page.jsx` | `StatusTag` | `Premade`, `My Custom`, `Inactive` | `blue`, `green`, `default` | AntD preset | AntD preset | None | AntD preset | Title Case | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/app/(app)/dynamic-fields/page.jsx` | `StatusTag` | `TEXT`, `DROPDOWN` | `default` | AntD preset | AntD preset | None | AntD preset | `UPPERCASE` | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/app/(app)/database-design/page.jsx` | `StatusTag` | `client_id indexed`, `Platform / Global` | `purple`, `blue`, `green` | AntD preset | AntD preset | None | AntD preset | Mixed | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/components/AppShell.jsx` | `StatusTag`, `Badge` | `Super Admin`, `Manav Services`, `v1.0.0` | `purple`, `blue`, `default` | AntD preset | AntD preset | None | AntD preset | Title Case | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/components/super-admin/AdminErrorLogsTab.jsx` | `StatusTag` | `FRONTEND`, `CRITICAL`, `HTTP 500` | `purple`, `red`, `orange`, `green`, `volcano`, `gold`, `default` | AntD preset | AntD preset | None | AntD preset | `UPPERCASE` | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/components/super-admin/AdminDataBackupTab.jsx` | `StatusTag` | `BACKUP`, `RESTORE`, `COMPLETED` | `purple`, `orange`, `green`, `red` | AntD preset | AntD preset | None | AntD preset | `UPPERCASE` | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/components/SidebarAccessEditor.jsx` | `StatusTag` | `Global`, `Override`, `Inherited` | `blue`, `orange`, `default` | AntD preset | AntD preset | None | AntD preset | Title Case | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/components/LandingPageEditor.jsx` | `StatusTag` | `Unsaved Changes`, `Published ...` | `orange`, `green` | AntD preset | AntD preset | None | AntD preset | Title Case | `3px 11px` | `13.5px`, `600` |
| `apps/web/src/components/SocketStatusChip.jsx` | `StatusTag` | `Live updates paused - reconnecting...` | `warning` | AntD preset | AntD preset | None | AntD preset | Sentence | `3px 11px` | `12px`, `600` |
| `apps/web/src/app/page.jsx` & `LandingInteractive.jsx` | `.neu-badge--*` | `Most Popular`, `WhatsApp & PDF` | `neu-badge--success`, `neu-badge--warning` | `--neu-mint/peach` | `var(--neu-border-light)` | `var(--neu-shadow-raised-sm)` | `#14532D`, `#7C2D12` | Title Case | `4px 12px` | `13.5px`, `600` |
