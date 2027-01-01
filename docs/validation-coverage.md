# Sitewide Validation Coverage Report (Final)

## Summary
- **API Routes (alidate() middleware):** 144/144 (100%)
- **Socket Events Validated:** 1/1
- **BullMQ Processors Validated:** 3/3
- **Env Validated at Boot:** true
- **Internal Loopback Bridge Validated:** true
- **Web Form.Items:** 95 total (68 shared, 0 handwritten, 0 none, 27 exceptions) — **100%** shared/documented
- **Web Search/Filter Controls:** 25, **URL Param Reads:** 4

## API Routes (144)
| Method | Path | Declared | NoInput | Params | Query | Body/Files |
|---|---|---|---|---|---|---|
| POST | /internal/whatsapp/:action | yes | no | ok | MISSING | ok |
| GET | /api/v1/health | yes | yes | ok | ok | ok |
| GET | /api/v1/foundation/blueprint | yes | yes | ok | ok | ok |
| POST | /api/v1/client-errors | yes | no | ok | MISSING | ok |
| GET | /api/v1/dev/simulate/:type | yes | no | ok | MISSING | ok |
| GET | /api/v1/public/landing-content | yes | yes | ok | ok | ok |
| GET | /api/v1/public/workspace/:slug | yes | no | ok | MISSING | ok |
| POST | /api/v1/auth/verify-send-credentials | yes | no | ok | MISSING | ok |
| POST | /api/v1/auth/forgot-password | yes | no | ok | MISSING | ok |
| POST | /api/v1/auth/reset-password | yes | no | ok | MISSING | ok |
| POST | /api/v1/auth/login | yes | no | ok | MISSING | ok |
| POST | /api/v1/auth/refresh | yes | no | ok | MISSING | ok |
| POST | /api/v1/auth/logout | yes | yes | ok | ok | ok |
| GET | /api/v1/auth/me | yes | yes | ok | ok | ok |
| GET | /api/v1/auth/sessions | yes | yes | ok | ok | ok |
| DELETE | /api/v1/auth/sessions/:id | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/backup/config | yes | yes | ok | ok | ok |
| GET | /api/v1/admin/backup/jobs | yes | yes | ok | ok | ok |
| GET | /api/v1/admin/backup/jobs/:jobId | yes | no | ok | MISSING | ok |
| POST | /api/v1/admin/backup | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/backup/:jobId/download | yes | no | ok | MISSING | ok |
| POST | /api/v1/admin/backup/restore/validate | yes | no | ok | MISSING | ok |
| POST | /api/v1/admin/backup/restore/execute | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/sidebar-settings | yes | no | ok | ok | ok |
| PUT | /api/v1/admin/sidebar-settings | yes | no | ok | MISSING | ok |
| POST | /api/v1/admin/sidebar-settings/reset | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/dashboard | yes | yes | ok | ok | ok |
| GET | /api/v1/admin/reports | yes | yes | ok | ok | ok |
| POST | /api/v1/admin/clients/:id/assign-admin | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/clients | yes | no | ok | ok | ok |
| POST | /api/v1/admin/clients | yes | no | ok | MISSING | ok |
| PUT | /api/v1/admin/clients/:id | yes | no | ok | MISSING | ok |
| PATCH | /api/v1/admin/clients/:id/status | yes | no | ok | MISSING | ok |
| PUT | /api/v1/admin/clients/:id/limits | yes | no | ok | MISSING | ok |
| PUT | /api/v1/admin/clients/:id/modules | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/clients/:id/usage | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/clients/:id/fields | yes | no | ok | MISSING | ok |
| POST | /api/v1/admin/clients/:id/fields | yes | no | ok | MISSING | ok |
| PUT | /api/v1/admin/fields/:id | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/audit-logs | yes | no | ok | ok | ok |
| GET | /api/v1/admin/error-logs | yes | no | ok | ok | ok |
| DELETE | /api/v1/admin/error-logs/prune | yes | no | ok | ok | ok |
| GET | /api/v1/admin/error-logs/:errorId | yes | no | ok | MISSING | ok |
| GET | /api/v1/admin/charts | yes | no | ok | ok | ok |
| GET | /api/v1/admin/landing-content | yes | yes | ok | ok | ok |
| PUT | /api/v1/admin/landing-content | yes | no | ok | MISSING | ok |
| POST | /api/v1/admin/landing-content/reset | yes | yes | ok | ok | ok |
| GET | /api/v1/admin/releases | yes | no | ok | ok | ok |
| POST | /api/v1/admin/releases | yes | no | ok | MISSING | ok |
| PUT | /api/v1/admin/releases/:id | yes | no | ok | MISSING | ok |
| PATCH | /api/v1/admin/releases/:id/status | yes | no | ok | MISSING | ok |
| GET | /api/v1/releases/unseen | yes | yes | ok | ok | ok |
| POST | /api/v1/releases/:id/seen | yes | no | ok | MISSING | MISSING |
| GET | /api/v1/releases | yes | yes | ok | ok | ok |
| GET | /api/v1/users/check-username | yes | no | ok | ok | ok |
| GET | /api/v1/users | yes | no | ok | ok | ok |
| POST | /api/v1/users | yes | no | ok | MISSING | ok |
| PUT | /api/v1/users/:id | yes | no | ok | MISSING | ok |
| DELETE | /api/v1/users/:id | yes | no | ok | MISSING | ok |
| GET | /api/v1/users/:id/permissions | yes | no | ok | MISSING | ok |
| PUT | /api/v1/users/:id/permissions | yes | no | ok | MISSING | ok |
| GET | /api/v1/roles | yes | yes | ok | ok | ok |
| POST | /api/v1/roles | yes | no | ok | MISSING | ok |
| PUT | /api/v1/roles/:id/permissions | yes | no | ok | MISSING | ok |
| GET | /api/v1/config/fields | yes | no | ok | ok | ok |
| POST | /api/v1/config/fields | yes | no | ok | MISSING | ok |
| PUT | /api/v1/config/fields/:id | yes | no | ok | MISSING | ok |
| GET | /api/v1/config/excel-template/:key | yes | no | ok | MISSING | ok |
| GET | /api/v1/contacts | yes | no | ok | ok | ok |
| GET | /api/v1/contacts/export | yes | yes | ok | ok | ok |
| POST | /api/v1/contacts/bulk | yes | no | ok | MISSING | ok |
| PUT | /api/v1/contacts/:id | yes | no | ok | MISSING | ok |
| POST | /api/v1/contacts | yes | no | ok | MISSING | ok |
| DELETE | /api/v1/contacts/:id | yes | no | ok | MISSING | ok |
| PATCH | /api/v1/contacts/:id/opt-out | yes | no | ok | MISSING | ok |
| POST | /api/v1/contacts/import/validate | yes | no | ok | ok | ok |
| POST | /api/v1/contacts/import | yes | no | ok | ok | ok |
| GET | /api/v1/contact-groups | yes | no | ok | ok | ok |
| POST | /api/v1/contact-groups | yes | no | ok | MISSING | ok |
| POST | /api/v1/contact-groups/:id/members | yes | no | ok | MISSING | ok |
| PUT | /api/v1/contact-groups/:id | yes | no | ok | MISSING | ok |
| DELETE | /api/v1/contact-groups/:id | yes | no | ok | MISSING | ok |
| DELETE | /api/v1/contact-groups/:id/members/:contactId | yes | no | ok | MISSING | ok |
| GET | /api/v1/whatsapp/accounts | yes | no | ok | ok | ok |
| POST | /api/v1/whatsapp/connect | yes | no | ok | MISSING | ok |
| GET | /api/v1/whatsapp/:id/qr-stream | yes | no | ok | MISSING | ok |
| GET | /api/v1/whatsapp/:id/qr | yes | no | ok | MISSING | ok |
| GET | /api/v1/whatsapp/:id/status | yes | no | ok | MISSING | ok |
| POST | /api/v1/whatsapp/:id/confirm-test | yes | no | ok | MISSING | ok |
| POST | /api/v1/whatsapp/:id/disconnect | yes | no | ok | MISSING | MISSING |
| DELETE | /api/v1/whatsapp/:id | yes | no | ok | MISSING | ok |
| PATCH | /api/v1/whatsapp/:id | yes | no | ok | MISSING | ok |
| POST | /api/v1/whatsapp/:id/reconnect | yes | no | ok | MISSING | ok |
| GET | /api/v1/whatsapp/:id/users | yes | no | ok | MISSING | ok |
| PUT | /api/v1/whatsapp/:id/users | yes | no | ok | MISSING | ok |
| GET | /api/v1/whatsapp/messages | yes | no | ok | ok | ok |
| GET | /api/v1/message-templates | yes | no | ok | ok | ok |
| POST | /api/v1/message-templates | yes | no | ok | MISSING | ok |
| POST | /api/v1/message-templates/:id/clone | yes | no | ok | MISSING | MISSING |
| PUT | /api/v1/message-templates/:id | yes | no | ok | MISSING | ok |
| DELETE | /api/v1/message-templates/:id | yes | no | ok | MISSING | ok |
| POST | /api/v1/message-templates/translate | yes | no | ok | MISSING | ok |
| POST | /api/v1/campaigns/process-scheduled | yes | yes | ok | ok | ok |
| GET | /api/v1/campaigns | yes | no | ok | ok | ok |
| POST | /api/v1/campaigns | yes | no | ok | MISSING | ok |
| POST | /api/v1/campaigns/from-excel | yes | no | ok | MISSING | ok |
| POST | /api/v1/campaigns/:id/preview | yes | no | ok | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/send | yes | no | ok | MISSING | ok |
| POST | /api/v1/campaigns/:id/pause | yes | no | ok | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/resume | yes | no | ok | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/retry | yes | no | ok | MISSING | MISSING |
| POST | /api/v1/campaigns/:id/cancel | yes | no | ok | MISSING | MISSING |
| PATCH | /api/v1/campaigns/:id/schedule | yes | no | ok | MISSING | ok |
| POST | /api/v1/campaigns/media/signature | yes | no | ok | MISSING | ok |
| POST | /api/v1/campaigns/media | yes | no | ok | MISSING | ok |
| GET | /api/v1/campaigns/:id/report | yes | no | ok | MISSING | ok |
| GET | /api/v1/pdf/templates | yes | yes | ok | ok | ok |
| POST | /api/v1/pdf/templates/upload | yes | no | ok | MISSING | ok |
| GET | /api/v1/pdf/templates/:id | yes | no | ok | MISSING | ok |
| GET | /api/v1/pdf/templates/:id/file | yes | no | ok | MISSING | ok |
| PUT | /api/v1/pdf/templates/:id | yes | no | ok | MISSING | ok |
| DELETE | /api/v1/pdf/templates/:id | yes | no | ok | MISSING | ok |
| POST | /api/v1/pdf/templates/:id/mappings | yes | no | ok | MISSING | ok |
| PUT | /api/v1/pdf/templates/:id/mappings/:mappingId | yes | no | ok | MISSING | ok |
| POST | /api/v1/pdf/delivery/process-scheduled | yes | yes | ok | ok | ok |
| POST | /api/v1/pdf/delivery/send | yes | no | ok | MISSING | ok |
| GET | /api/v1/pdf/delivery/:jobId/preview | yes | no | ok | MISSING | ok |
| POST | /api/v1/pdf/delivery/:jobId/retry | yes | no | ok | MISSING | MISSING |
| GET | /api/v1/pdf/delivery/:jobId/report | yes | no | ok | MISSING | ok |
| POST | /api/v1/pdf/delivery/:jobId/cancel | yes | no | ok | MISSING | MISSING |
| PATCH | /api/v1/pdf/delivery/:jobId/schedule | yes | no | ok | MISSING | ok |
| POST | /api/v1/pdf/excel/parse | yes | no | ok | ok | ok |
| POST | /api/v1/pdf/excel/sample | yes | no | ok | MISSING | ok |
| POST | /api/v1/pdf/generate/preview | yes | no | ok | MISSING | ok |
| POST | /api/v1/pdf/generate/bulk | yes | no | ok | MISSING | ok |
| GET | /api/v1/pdf/jobs/:id | yes | no | ok | MISSING | ok |
| GET | /api/v1/pdf/documents | yes | no | ok | ok | ok |
| GET | /api/v1/pdf/documents/:id/download | yes | no | ok | MISSING | ok |
| PATCH | /api/v1/pdf/documents/:id/rename | yes | no | ok | MISSING | ok |
| GET | /api/v1/pdf/jobs/:id/download-all | yes | no | ok | MISSING | ok |
| GET | /api/v1/reports/overview | yes | yes | ok | ok | ok |
| GET | /api/v1/reports/delivery-logs | yes | no | ok | ok | ok |
| GET | /api/v1/reports/charts | yes | no | ok | ok | ok |
| POST | /api/v1/exports/table | yes | no | ok | MISSING | ok |

## Web Pages & Components
| File | Form Items | Shared | Handwritten | None | Exceptions | Search/Filter | URL Params |
|---|---|---|---|---|---|---|---|
| apps/web/src/app/(app)/campaigns/page.client.jsx | 5 | 3 | 0 | 0 | 2 | 2 | 0 |
| apps/web/src/app/(app)/contacts/page.jsx | 13 | 9 | 0 | 0 | 4 | 4 | 0 |
| apps/web/src/app/(app)/dev/components/page.jsx | 0 | 0 | 0 | 0 | 0 | 3 | 0 |
| apps/web/src/app/(app)/dynamic-fields/page.jsx | 15 | 8 | 0 | 0 | 7 | 2 | 0 |
| apps/web/src/app/(app)/reports/page.jsx | 0 | 0 | 0 | 0 | 0 | 8 | 0 |
| apps/web/src/app/(app)/settings/page.jsx | 4 | 2 | 0 | 0 | 2 | 0 | 0 |
| apps/web/src/app/(app)/super-admin/page.jsx | 28 | 21 | 0 | 0 | 7 | 0 | 0 |
| apps/web/src/app/(app)/template-studio/page.client.jsx | 12 | 8 | 0 | 0 | 4 | 0 | 0 |
| apps/web/src/app/(app)/users/page.jsx | 9 | 8 | 0 | 0 | 1 | 2 | 0 |
| apps/web/src/app/(app)/whatsapp/page.client.jsx | 0 | 0 | 0 | 0 | 0 | 3 | 0 |
| apps/web/src/app/reset-password/page.jsx | 2 | 2 | 0 | 0 | 0 | 0 | 0 |
| apps/web/src/app/shop/[slug]/page.jsx | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| apps/web/src/components/AuthLoginCard.jsx | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| apps/web/src/components/NavProgress.jsx | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| apps/web/src/components/SendVerifyModal.jsx | 2 | 2 | 0 | 0 | 0 | 0 | 0 |
| apps/web/src/components/shared/ClientQuotaFields.jsx | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| apps/web/src/components/super-admin/AdminErrorLogsTab.jsx | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
