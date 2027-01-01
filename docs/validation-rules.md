# Sitewide Validation Rule Catalogue

All reusable validation rules live in `packages/shared/src/validation/` (`rules.js`, `auth.schema.js`, `clientLimits.schema.js`, `antd.js`) and are enforced identically on the API via `validate()` and on the Web via `AppForm.Item` (`rule="..."`, `schema={...}`, `rulesFor()`, `toAntdRules()`).

| Rule Key | Rule Summary | Default Error Message | Where Used |
|---|---|---|---|
| `email` | Trim + lowercase, `<= 255` chars, valid email | `Please enter a valid email address.` | Login, Forgot Password, Users, Contacts, Super Admin |
| `mobile` | 10–15 digits, 10-digit Indian normalized to `91XXXXXXXXXX` | `Mobile number must be 10 to 15 digits.` | Contacts, Users, Super Admin, WhatsApp |
| `personName` | 1–120 chars, Unicode supported, no control chars or HTML tags | `Full name is required.` | Users, Contacts, Super Admin |
| `organizationName` | 2–150 chars, Unicode supported, no control chars or HTML tags | `Organization name is required.` | Super Admin (Create/Edit Client) |
| `slug` | 2–64 lowercase alphanumeric + single hyphens, blocks reserved words | `Slug may only contain lowercase letters, numbers, and single hyphens.` | Super Admin, `/shop/[slug]` |
| `username` | 3–30 lowercase `a-z0-9._-`, no consecutive/edge punctuation, blocks reserved | `Username must be 3 to 30 characters...` | Users, Super Admin, Forgot Password |
| `password` | 8–72 chars, at least 1 letter & 1 digit, blocks common passwords | `Password must be 8 to 72 characters.` | Reset Password, Users, Assign Admin |
| `url` | `http://` or `https://`, `<= 2048` chars | `URL must start with http:// or https://.` | Landing CMS, Campaign media |
| `date` | Valid calendar `YYYY-MM-DD` | `Please enter a valid calendar date.` | Reports, Releases, Dynamic Fields |
| `semver` | `MAJOR.MINOR.PATCH` (+ optional prerelease) | `Version must follow semantic versioning (e.g. 1.4.0).` | Super Admin Releases |
| `hexColor` | `#RGB` or `#RRGGBB` | `Color must be a valid hex code (e.g. #1F2937).` | Template Studio |
| `fieldKey` | `^[a-z][a-z0-9_]{1,49}$` | `Field key must start with a letter...` | Dynamic Fields, Template Studio |
| `filename` | 1–180 chars, no `/`, `\`, `..`, control chars, or Windows reserved names | `Filename cannot contain slashes or special path characters.` | PDF Rename, Exports |
| `filenamePattern` | Safe filename chars + balanced `{tag}` placeholders | `Filename pattern cannot contain slashes or path traversal.` | Template Studio bulk generation |
| `searchQuery` | Trim, `<= 100` chars, no control chars; `escapeIlikeWildcards()` on SQL | `Search query must be 100 characters or fewer.` | All list endpoints & `SearchInput` |
| `multilineMessage` | 1–4096 chars, newlines allowed, control chars blocked | `Message is required.` | Campaigns, Template Studio, Releases |
| `placeholderText` | Balanced `{tag}` syntax (optionally checked against `knownTags`) | `Unclosed "{" placeholder.` | Message Templates |
| `positiveId` | Integer `>= 1` | `ID must be a positive integer.` | All `:id` route params & selects |
| `percentage` | Number `0` to `100` | `Percentage must be between 0 and 100.` | Quotas / Reports |
| `ratio` | Number `0` to `1` | `Value must be between 0 and 1.` | PDF field mapping coordinates |
| `fontSizePt` | Integer `6` to `72` | `Font size must be between 6 and 72.` | Template Studio |
| `pagination` | `page >= 1`, `pageSize` `1..100` | `Page size cannot exceed 100.` | All list endpoints |
| `fileRules` | Extension, maxBytes, maxCount, magic-byte signature verification | `Unsupported file type` / `INVALID_PDF_FILE` | Contacts Excel, PDF Templates, Backup Restore |
