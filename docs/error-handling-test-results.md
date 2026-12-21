# Error Handling Test Results

| Scenario | Steps | Expected | Observed | Status |
| :--- | :--- | :--- | :--- | :--- |
| Request ID & Unknown Route | `GET /api/v1/does-not-exist` with safe & unsafe `X-Request-Id` | JSON `404 NOT_FOUND` with `requestId`; unsafe id replaced | Verified in `errorHandling.test.js` | PASS |
| CORS Rejection & Headers | Preflight + blocked origin `https://evil-attacker.example.com` | Exposes `X-Request-Id`, `Retry-After`, `Idempotent-Replay`; blocked returns `403 CORS_FORBIDDEN` | Verified in `errorHandling.test.js` | PASS |
| Malformed JSON & Size Cap | `POST` invalid JSON & >2MB payload & >4KB `/client-errors` | `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE` | Verified in `errorHandling.test.js` | PASS |
| Postgres & 5xx Masking | `22P02`, `23503`, `57014`, `40P01`, raw SQL `Error` | Mapped to `400 INVALID_INPUT`, `409 RECORD_IN_USE`, `504 QUERY_TIMEOUT`, `503 TRANSACTION_CONFLICT` (`Retry-After`), `500 INTERNAL_ERROR` (no SQL/stack) | Verified in `errorHandling.test.js` | PASS |
| Idempotency (Redis) | Duplicate `Idempotency-Key` replay, concurrent in-flight, Redis down | Replay returns `Idempotent-Replay: true`; concurrent returns `409 REQUEST_IN_PROGRESS`; Redis down skips | Verified in `errorHandling.test.js` | PASS |
| Optimistic Concurrency | `PUT` with stale `expectedUpdatedAt` | `409 STALE_RECORD` with no row data; frontend shows `[Reload latest]` | Verified in `errorHandling.test.js` + edit forms | PASS |
| Client Error Reporting | `POST /api/v1/client-errors` with token/phone/query & 21st req | Strips tokens/phones/queries, dedupes 60s, rate limits at 20/min (`429` + `Retry-After`) | Verified in `errorHandling.test.js` | PASS |
| Missing File Download | `GET /api/v1/pdf/documents/:id/download` when file missing (`ENOENT`) | `404 FILE_NOT_AVAILABLE`; frontend offers `[Regenerate]` | Verified in `errorHandling.test.js` | PASS |
| Campaign Pause & Per-Item Fail | WhatsApp disconnect mid-campaign; `NOT_ON_WHATSAPP` on one contact | `NOT_ON_WHATSAPP` fails only that recipient; disconnect sets campaign `paused` & leaves remaining `pending` | Verified in `errorHandling.test.js` | PASS |
| Dev Simulator Guard | `GET /api/v1/dev/simulate/500` with `NODE_ENV=production` | Returns `404 NOT_FOUND` | Verified in `errorHandling.test.js` | PASS |
| Frontend Build & Lint | `npm run lint --workspace=apps/web` & `npm run build` | `0` ESLint errors, `0` build errors | Verified after PR 2A & PR 2B | PASS |
