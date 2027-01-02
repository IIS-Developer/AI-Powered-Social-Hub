# Security Hardening Status Matrix

- **Branch:** `chore/security-hardening` (base tag: `demo-stable` @ `c9ea2bd`)
- **Baseline:**
  - `npm run validate:coverage`: 147/147 API routes (100%), Web `Form.Item`s: 69 shared + 27 documented exceptions (100%)
  - `npm run lint --workspace=apps/web`: 0 errors
  - `npm run build --workspace=apps/web`: 20/20 routes built
  - `npm test --workspace=apps/api`: 187/187 passed
- **Deployment Topology:** Single Vercel Services project (`ai-powered-social-hub`, `framework: "services"`, `fluid: true`, region `bom1`, Node `26.x`), Supabase Cloud PostgreSQL (`DATABASE_URL`), Upstash Redis (`REDIS_URL`), Cloudinary (media), Gmail API (OTP email), Baileys (WhatsApp sockets).

## Verification Matrix (13 Security Controls)

| # | Control | Status | Evidence (`file:line` / test) | Gap | Proposed Fix | Class |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | Secrets & passwords kept out of GitHub | **VERIFIED** | `scripts/secret-scan.mjs` (`0` tracked, `0` history), `.gitignore`, `seed.js` prod/remote guard, `.githooks/pre-commit`, `.github/workflows/security.yml`, `.github/dependabot.yml` | GitHub repo secret scanning & push protection UI toggle | Enable in GitHub Repo → Settings → Code security | **SAFE** (done) / **NEEDS-APPROVAL** (GitHub UI) |
| 2 | Admin page locked | **VERIFIED** (optional flags pending) | `admin/login/layout.jsx` (`noindex, nofollow`), `isolationSweep.test.js` (`35/35` `/admin/*` routes reject `client_admin` with `403`) | Optional `ADMIN_IP_ALLOWLIST` / `ADMIN_LOGIN_OTP` | Keep off by default behind env flags | **SAFE** (done) / **NEEDS-APPROVAL** (flags) |
| 3 | Proper login | **PARTIAL** | `auth.controller.js:13-14`, `securityAbuse.test.js` (`alg: none` & token confusion rejected) | Auth diff ready for approval (`jwt.js` iss/aud/alg pinning, refresh reuse revocation, dummy hash, `/login` rate limit, `SameSite=Lax`) | Apply after user reviews auth diff | **NEEDS-APPROVAL** (auth diff) |
| 4 | Users see only their own data (tenant isolation) | **VERIFIED** (provider RLS pending) | `isolationSweep.test.js` passed (`35/35` admin + cross-tenant `:id` + spoofed `x-client-id` blocked) | Supabase PostgREST RLS & signed Cloudinary URLs | Enable RLS / signed URLs on approval | **SAFE** (done) / **NEEDS-APPROVAL** (RLS/Cloudinary) |
| 5 | Every form & input checked against bad input | **VERIFIED** | `validate:coverage` (`147/147` routes, `100%` Web forms), `securityAbuse.test.js` (prototype pollution, `0` `dangerouslySetInnerHTML`) | None | — | **SAFE** (done) |
| 6 | Bots cannot spam login & public forms | **PARTIAL** | `rateLimit.middleware.js` on passwordReset, users, templates, clientErrors | `/auth/login` rate limit & Redis-backed store | Include `/auth/login` rate limit in auth diff; Turnstile optional | **NEEDS-APPROVAL** |
| 7 | HTTPS everywhere | **VERIFIED** (CSP enforce pending) | `app.js:24,30` (`trust proxy`, `helmet`), `next.config.mjs` (HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options`, `CSP-Report-Only`) | Redis TLS `rejectUnauthorized: false`; enforcing CSP | Test strict Redis TLS; enforce CSP after report-only check | **SAFE** (done) / **NEEDS-APPROVAL** |
| 8 | Passwords hashed (& secrets at rest) | **VERIFIED** | `password.js` (`bcryptjs` cost `12`, `needsPasswordRehash`, `verifyDummyPassword`), AES-256-GCM sessions & backups | Transparent rehash hook in `auth.service.js` | Included in auth diff | **SAFE** (done) |
| 9 | Debug mode off in production | **VERIFIED** (Swagger gate pending) | `securityAbuse.test.js` (`/dev/simulate/500` returns `404` in prod) | `/api-docs` is public (`SWAGGER_ACCESS=protected` needs approval) | Add `SWAGGER_ACCESS` flag on approval | **SAFE** (done) / **NEEDS-APPROVAL** |
| 10 | Error messages hidden | **VERIFIED** | `error.middleware.js` hides 5xx stacks/SQL; `requestId` returned | None | — | **SAFE** (done) |
| 11 | Old packages updated | **PARTIAL** | `npm audit fix` updated 8 packages (fixed `ws` high DoS) | `9` advisories require major upgrades (`next@16`, `zod@4`, `exceljs`) | Major upgrades require approval | **SAFE** (done) / **NEEDS-APPROVAL** (majors) |
| 12 | Unused code deleted | **VERIFIED** | `npx knip` scan run; removed `apps/api/diag_query.mjs` | None | — | **SAFE** (done) |
| 13 | Full security check run & documented | **VERIFIED** | `docs/security-audit.md` + `docs/security-status.md` | None | — | **SAFE** (done) |
