# Sitewide Validation Coverage Report

## Summary
- **API Routes (alidate() middleware):** 0/144 (0%)
- **Socket Events Validated:** 0/1
- **BullMQ Processors Validated:** 0/3
- **Env Validated at Boot:** false
- **Internal Loopback Bridge Validated:** false
- **Web Form.Items:** 95 total (0 shared, 61 handwritten, 34 none, 0 exceptions) — **0%** shared/documented
- **Web Search/Filter Controls:** 25, **URL Param Reads:** 4

## API Routes (144)
| Method | Path | Declared | NoInput | Params | Query | Body/Files |
|---|---|---|---|---|---|---|
| POST | /internal/whatsapp/:action | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/health | no | no | ok | MISSING | ok |
| GET | /api/v1/foundation/blueprint | no | no | ok | MISSING | ok |
| POST | /api/v1/client-errors | no | no | ok | MISSING | MISSING |
| GET | /api/v1/dev/simulate/:type | no | no | MISSING | MISSING | ok |
| GET | /api/v1/public/landing-content | no | no | ok | MISSING | ok |
| GET | /api/v1/public/workspace/:slug | no | no | MISSING | MISSING | ok |
| POST | /api/v1/auth/verify-send-credentials | no | no | ok | MISSING | MISSING |
| POST | /api/v1/auth/forgot-password | no | no | ok | MISSING | MISSING |
| POST | /api/v1/auth/reset-password | no | no | ok | MISSING | MISSING |
| POST | /api/v1/auth/login | no | no | ok | MISSING | MISSING |
| POST | /api/v1/auth/refresh | no | no | ok | MISSING | MISSING |
| POST | /api/v1/auth/logout | no | no | ok | MISSING | MISSING |
| GET | /api/v1/auth/me | no | no | ok | MISSING | ok |
| GET | /api/v1/auth/sessions | no | no | ok | MISSING | ok |
| DELETE | /api/v1/auth/sessions/:id | no | no | MISSING | MISSING | ok |
| GET | /api/v1/admin/backup/config | no | no | ok | MISSING | ok |
| GET | /api/v1/admin/backup/jobs | no | no | ok | MISSING | ok |
| GET | /api/v1/admin/backup/jobs/:jobId | no | no | MISSING | MISSING | ok |
| POST | /api/v1/admin/backup | no | no | ok | MISSING | MISSING |
| GET | /api/v1/admin/backup/:jobId/download | no | no | MISSING | MISSING | ok |
| POST | /api/v1/admin/backup/restore/validate | no | no | ok | MISSING | MISSING |
| POST | /api/v1/admin/backup/restore/execute | no | no | ok | MISSING | MISSING |
| GET | /api/v1/admin/sidebar-settings | no | no | ok | MISSING | ok |
| PUT | /api/v1/admin/sidebar-settings | no | no | ok | MISSING | MISSING |
| POST | /api/v1/admin/sidebar-settings/reset | no | no | ok | MISSING | MISSING |
| GET | /api/v1/admin/dashboard | no | no | ok | MISSING | ok |
| GET | /api/v1/admin/reports | no | no | ok | MISSING | ok |
| POST | /api/v1/admin/clients/:id/assign-admin | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/admin/clients | no | no | ok | MISSING | ok |
| POST | /api/v1/admin/clients | no | no | ok | MISSING | MISSING |
| PUT | /api/v1/admin/clients/:id | no | no | MISSING | MISSING | MISSING |
| PATCH | /api/v1/admin/clients/:id/status | no | no | MISSING | MISSING | MISSING |
| PUT | /api/v1/admin/clients/:id/limits | no | no | MISSING | MISSING | MISSING |
| PUT | /api/v1/admin/clients/:id/modules | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/admin/clients/:id/usage | no | no | MISSING | MISSING | ok |
| GET | /api/v1/admin/clients/:id/fields | no | no | MISSING | MISSING | ok |
| POST | /api/v1/admin/clients/:id/fields | no | no | MISSING | MISSING | MISSING |
| PUT | /api/v1/admin/fields/:id | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/admin/audit-logs | no | no | ok | MISSING | ok |
| GET | /api/v1/admin/error-logs | no | no | ok | MISSING | ok |
| DELETE | /api/v1/admin/error-logs/prune | no | no | ok | MISSING | ok |
| GET | /api/v1/admin/error-logs/:errorId | no | no | MISSING | MISSING | ok |
| GET | /api/v1/admin/charts | no | no | ok | MISSING | ok |
| GET | /api/v1/admin/landing-content | no | no | ok | MISSING | ok |
| PUT | /api/v1/admin/landing-content | no | no | ok | MISSING | MISSING |
| POST | /api/v1/admin/landing-content/reset | no | no | ok | MISSING | MISSING |
| GET | /api/v1/admin/releases | no | no | ok | MISSING | ok |
| POST | /api/v1/admin/releases | no | no | ok | MISSING | MISSING |
| PUT | /api/v1/admin/releases/:id | no | no | MISSING | MISSING | MISSING |
| PATCH | /api/v1/admin/releases/:id/status | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/releases/unseen | no | no | ok | MISSING | ok |
| POST | /api/v1/releases/:id/seen | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/releases | no | no | ok | MISSING | ok |
| GET | /api/v1/users/check-username | no | no | ok | MISSING | ok |
| GET | /api/v1/users | no | no | ok | MISSING | ok |
| POST | /api/v1/users | no | no | ok | MISSING | MISSING |
| PUT | /api/v1/users/:id | no | no | MISSING | MISSING | MISSING |
| DELETE | /api/v1/users/:id | no | no | MISSING | MISSING | ok |
| GET | /api/v1/users/:id/permissions | no | no | MISSING | MISSING | ok |
| PUT | /api/v1/users/:id/permissions | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/roles | no | no | ok | MISSING | ok |
| POST | /api/v1/roles | no | no | ok | MISSING | MISSING |
| PUT | /api/v1/roles/:id/permissions | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/config/fields | no | no | ok | MISSING | ok |
| POST | /api/v1/config/fields | no | no | ok | MISSING | MISSING |
| PUT | /api/v1/config/fields/:id | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/config/excel-template/:key | no | no | MISSING | MISSING | ok |
| GET | /api/v1/contacts | no | no | ok | MISSING | ok |
| GET | /api/v1/contacts/export | no | no | ok | MISSING | ok |
| POST | /api/v1/contacts/bulk | no | no | ok | MISSING | MISSING |
| PUT | /api/v1/contacts/:id | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/contacts | no | no | ok | MISSING | MISSING |
| DELETE | /api/v1/contacts/:id | no | no | MISSING | MISSING | ok |
| PATCH | /api/v1/contacts/:id/opt-out | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/contacts/import/validate | no | no | ok | MISSING | MISSING |
| POST | /api/v1/contacts/import | no | no | ok | MISSING | MISSING |
| GET | /api/v1/contact-groups | no | no | ok | MISSING | ok |
| POST | /api/v1/contact-groups | no | no | ok | MISSING | MISSING |
| POST | /api/v1/contact-groups/:id/members | no | no | MISSING | MISSING | MISSING |
| PUT | /api/v1/contact-groups/:id | no | no | MISSING | MISSING | MISSING |
| DELETE | /api/v1/contact-groups/:id | no | no | MISSING | MISSING | ok |
| DELETE | /api/v1/contact-groups/:id/members/:contactId | no | no | MISSING | MISSING | ok |
| GET | /api/v1/whatsapp/accounts | no | no | ok | MISSING | ok |
| POST | /api/v1/whatsapp/connect | no | no | ok | MISSING | MISSING |
| GET | /api/v1/whatsapp/:id/qr-stream | no | no | MISSING | MISSING | ok |
| GET | /api/v1/whatsapp/:id/qr | no | no | MISSING | MISSING | ok |
| GET | /api/v1/whatsapp/:id/status | no | no | MISSING | MISSING | ok |
| POST | /api/v1/whatsapp/:id/confirm-test | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/whatsapp/:id/disconnect | no | no | MISSING | MISSING | MISSING |
| DELETE | /api/v1/whatsapp/:id | no | no | MISSING | MISSING | ok |
| PATCH | /api/v1/whatsapp/:id | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/whatsapp/:id/reconnect | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/whatsapp/:id/users | no | no | MISSING | MISSING | ok |
| PUT | /api/v1/whatsapp/:id/users | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/whatsapp/messages | no | no | ok | MISSING | ok |
| GET | /api/v1/message-templates | no | no | ok | MISSING | ok |
| POST | /api/v1/message-templates | no | no | ok | MISSING | MISSING |
| POST | /api/v1/message-templates/:id/clone | no | no | MISSING | MISSING | MISSING |
| PUT | /api/v1/message-templates/:id | no | no | MISSING | MISSING | MISSING |
| DELETE | /api/v1/message-templates/:id | no | no | MISSING | MISSING | ok |
| POST | /api/v1/message-templates/translate | no | no | ok | MISSING | MISSING |
| POST | /api/v1/campaigns/process-scheduled | no | no | ok | MISSING | MISSING |
| GET | /api/v1/campaigns | no | no | ok | MISSING | ok |
| POST | /api/v1/campaigns | no | no | ok | MISSING | MISSING |
| POST | /api/v1/campaigns/from-excel | no | no | ok | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/preview | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/send | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/pause | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/resume | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/retry | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/cancel | no | no | MISSING | MISSING | MISSING |
| PATCH | /api/v1/campaigns/:id/schedule | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/campaigns/media/signature | no | no | ok | MISSING | MISSING |
| POST | /api/v1/campaigns/media | no | no | ok | MISSING | MISSING |
| GET | /api/v1/campaigns/:id/report | no | no | MISSING | MISSING | ok |
| GET | /api/v1/pdf/templates | no | no | ok | MISSING | ok |
| POST | /api/v1/pdf/templates/upload | no | no | ok | MISSING | MISSING |
| GET | /api/v1/pdf/templates/:id | no | no | MISSING | MISSING | ok |
| GET | /api/v1/pdf/templates/:id/file | no | no | MISSING | MISSING | ok |
| PUT | /api/v1/pdf/templates/:id | no | no | MISSING | MISSING | MISSING |
| DELETE | /api/v1/pdf/templates/:id | no | no | MISSING | MISSING | ok |
| POST | /api/v1/pdf/templates/:id/mappings | no | no | MISSING | MISSING | MISSING |
| PUT | /api/v1/pdf/templates/:id/mappings/:mappingId | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/pdf/delivery/process-scheduled | no | no | ok | MISSING | MISSING |
| POST | /api/v1/pdf/delivery/send | no | no | ok | MISSING | MISSING |
| GET | /api/v1/pdf/delivery/:jobId/preview | no | no | MISSING | MISSING | ok |
| POST | /api/v1/pdf/delivery/:jobId/retry | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/pdf/delivery/:jobId/report | no | no | MISSING | MISSING | ok |
| POST | /api/v1/pdf/delivery/:jobId/cancel | no | no | MISSING | MISSING | MISSING |
| PATCH | /api/v1/pdf/delivery/:jobId/schedule | no | no | MISSING | MISSING | MISSING |
| POST | /api/v1/pdf/excel/parse | no | no | ok | MISSING | MISSING |
| POST | /api/v1/pdf/excel/sample | no | no | ok | MISSING | MISSING |
| POST | /api/v1/pdf/generate/preview | no | no | ok | MISSING | MISSING |
| POST | /api/v1/pdf/generate/bulk | no | no | ok | MISSING | MISSING |
| GET | /api/v1/pdf/jobs/:id | no | no | MISSING | MISSING | ok |
| GET | /api/v1/pdf/documents | no | no | ok | MISSING | ok |
| GET | /api/v1/pdf/documents/:id/download | no | no | MISSING | MISSING | ok |
| PATCH | /api/v1/pdf/documents/:id/rename | no | no | MISSING | MISSING | MISSING |
| GET | /api/v1/pdf/jobs/:id/download-all | no | no | MISSING | MISSING | ok |
| GET | /api/v1/reports/overview | no | no | ok | MISSING | ok |
| GET | /api/v1/reports/delivery-logs | no | no | ok | MISSING | ok |
| GET | /api/v1/reports/charts | no | no | ok | MISSING | ok |
| POST | /api/v1/exports/table | no | no | ok | MISSING | MISSING |

## Web Pages & Components
| File | Form Items | Shared | Handwritten | None | Exceptions | Search/Filter | URL Params |
|---|---|---|---|---|---|---|---|
| apps/web/src/app/(app)/campaigns/page.client.jsx | 5 | 0 | 3 | 2 | 0 | 2 | 0 |
| apps/web/src/app/(app)/contacts/page.jsx | 13 | 0 | 9 | 4 | 0 | 4 | 0 |
| apps/web/src/app/(app)/dev/components/page.jsx | 0 | 0 | 0 | 0 | 0 | 3 | 0 |
| apps/web/src/app/(app)/dynamic-fields/page.jsx | 15 | 0 | 5 | 10 | 0 | 2 | 0 |
| apps/web/src/app/(app)/reports/page.jsx | 0 | 0 | 0 | 0 | 0 | 8 | 0 |
| apps/web/src/app/(app)/settings/page.jsx | 4 | 0 | 2 | 2 | 0 | 0 | 0 |
| apps/web/src/app/(app)/super-admin/page.jsx | 28 | 0 | 21 | 7 | 0 | 0 | 0 |
| apps/web/src/app/(app)/template-studio/page.client.jsx | 12 | 0 | 4 | 8 | 0 | 0 | 0 |
| apps/web/src/app/(app)/users/page.jsx | 9 | 0 | 8 | 1 | 0 | 2 | 0 |
| apps/web/src/app/(app)/whatsapp/page.client.jsx | 0 | 0 | 0 | 0 | 0 | 3 | 0 |
| apps/web/src/app/reset-password/page.jsx | 2 | 0 | 2 | 0 | 0 | 0 | 0 |
| apps/web/src/app/shop/[slug]/page.jsx | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| apps/web/src/components/AuthLoginCard.jsx | 4 | 0 | 4 | 0 | 0 | 0 | 0 |
| apps/web/src/components/NavProgress.jsx | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| apps/web/src/components/SendVerifyModal.jsx | 2 | 0 | 2 | 0 | 0 | 0 | 0 |
| apps/web/src/components/shared/ClientQuotaFields.jsx | 1 | 0 | 1 | 0 | 0 | 0 | 0 |
| apps/web/src/components/super-admin/AdminErrorLogsTab.jsx | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
