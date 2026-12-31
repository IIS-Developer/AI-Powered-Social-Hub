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

---

## Final Unified System (After)

All small labels across the app now render through a single shared component (`StatusTag`, with `StatusDot` delegating to `<StatusTag dot />`) using six semantic CSS token sets in `apps/web/src/app/globals.css`:

- **Single Shadow Token:** `--sh-tag-shadow: none` (set to `var(--neu-shadow-raised-sm)` to switch every label to soft raised depth globally).
- **Shape & Typography:** Pill radius (`var(--neu-radius-pill)`), height `25px` (`24px` for `size="small"`), padding `0 10px`, `13px` font, weight `600`, `line-height: 1`, Title Case via `formatStatusLabel`, single-line ellipsis with `title` tooltip.

| Tone | CSS Tokens (`--sh-tag-<tone>-*`) | Background | Border | Text | WCAG AA Contrast | Mapped Meanings |
|---|---|---|---|---|---|---|
| `success` | `--sh-tag-success-{bg,border,text}` | `#E3F4E8` | `#A9DDB7` | `#14612F` | `6.61:1` (PASS) | `active`, `completed`, `connected`, `sent`, `delivered`, `read`, `consented`, `success`, `login_success`, `online`, `approved`, `resolved`, `verified`, `published`, `new`, `my_custom`, `on_whatsapp`, `current` |
| `info` | `--sh-tag-info-{bg,border,text}` | `#E3EFFB` | `#A7CBEF` | `#124C85` | `7.51:1` (PASS) | `processing`, `running`, `scheduled`, `queued`, `qr_ready`, `sending`, `linking`, `connecting`, `open`, `premade`, `already_added`, `global`, `backup` |
| `warning` | `--sh-tag-warning-{bg,border,text}` | `#FFF2DB` | `#F2CF8B` | `#7A4A00` | `6.76:1` (PASS) | `pending`, `paused`, `draft`, `delayed`, `needs_reconnect`, `qr_expired`, `unknown`, `unchecked`, `acknowledged`, `partial`, `no_consent`, `duplicate_in_file`, `unsaved_changes`, `warning`, `worker`, `restore`, `override`, `restricted` |
| `danger` | `--sh-tag-danger-{bg,border,text}` | `#FDE7E7` | `#F3AAAA` | `#9B1C1C` | `6.89:1` (PASS) | `failed`, `error`, `suspended`, `rejected`, `blocked`, `opted_out`, `login_failed`, `access_denied`, `disconnected_with_error`, `critical`, `missed`, `not_on_whatsapp`, `invalid`, `empty`, `backend`, `database` |
| `neutral` | `--sh-tag-neutral-{bg,border,text}` | `#ECEDF1` | `#C9CCD6` | `#3F4352` | `8.40:1` (PASS) | `cancelled`, `inactive`, `deactivated`, `offline`, `logout`, `archived`, `closed`, `skipped`, `none`, `inherited`, `standard_workspace`, `disconnected`, unknown fallback |
| `accent` | `--sh-tag-accent-{bg,border,text}` | `#EEEAFE` | `#C5BBF5` | `#4B34B0` | `7.38:1` (PASS) | Role & category labels only (`Super Admin`, `Client Admin`, `Staff`, `You`, module names, `Frontend`, `Per-Recipient`, `v*`) |

