# Security Audit Report — AI Powered Social Hub

- **Branch:** `chore/security-hardening` (from `demo-stable` @ `c9ea2bd`)
- **Date:** 2027-01-02
- **Topology:** Single Vercel Services project (`ai-powered-social-hub`, `framework: "services"`, `fluid: true`, region `bom1`, Node `26.x`), Supabase Cloud PostgreSQL (`DATABASE_URL`), Upstash Redis (`REDIS_URL`), Cloudinary (media), Gmail API (OTP email), Baileys (WhatsApp sockets).

## 1. OWASP Top 10 Assessment

| OWASP Category | Status | Evidence & Findings |
| :--- | :--- | :--- |
| **A01: Broken Access Control** | **VERIFIED (with NEEDS-APPROVAL items)** | `isolationSweep.test.js` verified all 35 `/api/v1/admin/*` routes reject `client_admin` with `403`, and cross-tenant `:id` / spoofed `x-client-id` requests return `403`/`404` with `client_id = 1` enforced. **NEEDS-APPROVAL:** Supabase PostgREST RLS (`NEEDS-APPROVAL`) and signed Cloudinary media URLs (`NEEDS-APPROVAL`). |
| **A02: Cryptographic Failures** | **PARTIAL → HARDENED** | `password.js` upgraded to `bcryptjs` cost `12` (`needsPasswordRehash` + `verifyDummyPassword` added). Baileys sessions encrypted with AES-256-GCM (`whatsappProvider.adapter.js:283`). Backups encrypted with AES-256-GCM (`backup.service.js`). Redis TLS currently uses `rejectUnauthorized: false` (`socket.js`, `queueFactory.js`, `whatsappProvider.adapter.js`) — flagged for strict TLS testing. |
| **A03: Injection** | **VERIFIED** | Parameterized SQL (`$1, $2...`) across PostgreSQL queries; `validate()` middleware on **147/147 (100%)** API routes; `searchQuery` escapes `%`/`_`; `0` occurrences of `dangerouslySetInnerHTML` in `apps/web/src` (`securityAbuse.test.js`). |
| **A04: Insecure Design** | **VERIFIED** | No-timer one-time password reset link + 6-digit OTP (`014_reset_otp_no_timer`), per-user cooldowns, anti-enumeration neutral messages, strict 1-device session replacement (`user_devices`). |
| **A05: Security Misconfiguration** | **PARTIAL → HARDENED** | Added `apps/web/next.config.mjs` security headers (`X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Strict-Transport-Security`, `Content-Security-Policy-Report-Only`) and `/admin/login` `noindex, nofollow` (`layout.jsx`). **NEEDS-APPROVAL:** `SWAGGER_ACCESS=protected` (currently public `/api-docs`), HSTS `preload`, enforcing CSP, and removing `DATABASE_URL`/`REDIS_URL` from Vercel `preview`. |
| **A06: Vulnerable & Outdated Components** | **PARTIAL** | Ran `npm audit fix` (updated 8 packages; resolved high-severity `ws` DoS). Remaining `9` advisories (`5` moderate, `4` high) are tied to major upgrades (`next@16`, `exceljs` downgrade, `zod@4`, `swagger-jsdoc`/`glob`) — listed under **NEEDS-APPROVAL**. |
| **A07: Identification & Authentication Failures** | **PARTIAL (Auth diff queued for approval)** | `securityAbuse.test.js` verified `alg: none` rejection and token-confusion rejection (`refresh` token rejected by `verifyAccessToken`). Gaps identified for user-approved diff: pinning `algorithm`/`issuer`/`audience` in `jwt.js`, refresh-token reuse revocation in `auth.service.js`, dummy hash on unknown users, rate limiter on `/auth/login`, and `SameSite=Lax` + Origin CSRF check. |
| **A08: Software & Data Integrity Failures** | **VERIFIED** | `package-lock.json` committed; `.githooks/pre-commit`, `.github/workflows/security.yml`, and `.github/dependabot.yml` added. Backup archives verified with HMAC/tamper + migration-level checks. |
| **A09: Security Logging & Monitoring** | **VERIFIED** | `audit_logs` + `login_history` + `error_logs` with `requestId`; `errorHandler` hides 5xx stacks/SQL from clients; secrets/OTPs/tokens/full phones excluded from audit metadata. |
| **A10: Server-Side Request Forgery (SSRF)** | **VERIFIED** | `urlSchema` restricts URLs to `http`/`https`; internal WhatsApp bridge (`/internal/whatsapp/:action`) enforces loopback IP + `crypto.timingSafeEqual` token (`app.js:126-140`). |

## 2. Automated Check Results
- **Secret Scan (`node scripts/secret-scan.mjs` & `--history`):** `0` secrets found in tracked files and `0` secrets found across full git history.
- **Validation Coverage (`npm run validate:coverage`):** `147/147` API routes (100%), `1/1` socket events, `3/3` BullMQ processors, `100%` Web `Form.Item`s.
- **Tenant Isolation Sweep (`isolationSweep.test.js`):** Passed — all `35` `/api/v1/admin/*` routes rejected `client_admin` with `403`; cross-tenant `:id` + spoofed `x-client-id` rejected with `403`/`404`.
- **Security Abuse Suite (`securityAbuse.test.js`):** Passed — hostile CORS `403`, `X-Powered-By` stripped, `X-Content-Type-Options: nosniff`, `/dev/simulate/500` returns `404` in production, prototype pollution safe, JWT `alg: none` & token confusion rejected, `bcryptjs` cost `12`, `0` `dangerouslySetInnerHTML`.
- **Dead Code (`npx knip`):** Removed `apps/api/diag_query.mjs` (`0` references).

## 3. Residual Risks & `NEEDS-APPROVAL` Items
1. **Auth/JWT/Rate-Limit/CSRF Diff** (per rule, shown for approval before committing):
   - Pin `algorithm: 'HS256'`, `issuer`, `audience` in `apps/api/src/utils/jwt.js`.
   - Revoke session family on refresh-token reuse + dummy bcrypt compare on unknown users in `apps/api/src/modules/auth/auth.service.js`.
   - Add rate limiter on `/auth/login` and `/auth/refresh` in `apps/api/src/modules/auth/auth.routes.js`.
   - Switch production cookies from `SameSite=None` to `SameSite=Lax` (same-origin Vercel Services) or add `Origin`/`Referer` CSRF middleware.
2. **Swagger Gate (`SWAGGER_ACCESS=protected`):** Gate `/api-docs` and `/api-docs.json` behind `super_admin` or basic auth in production.
3. **Supabase RLS & PostgREST:** Enable RLS with no public policies on all `public` tables (backend connects via Postgres owner/pooler role bypassing RLS) or disable Data API in Supabase Dashboard.
4. **Cloudinary Signed Media:** Switch tenant PDFs/images to signed/authenticated delivery URLs if strict private access is required.
5. **Major Dependency Upgrades:** `next@16`, `react@19`, `antd@6`, `express@5`, `zod@4` (fixes remaining `npm audit` items tied to `next`/`postcss` and `zod`).
6. **Optional Flags (OFF by default):** `ADMIN_IP_ALLOWLIST`, `ADMIN_LOGIN_OTP`, Turnstile/hCaptcha bot challenge, enforcing `Content-Security-Policy`, HSTS `preload`.
