# Manual Validation QA Checklist

Run through each role (`super_admin`, `client_admin`, `client_staff`) verifying:
1. **Empty submit** highlights required fields and scrolls/focuses the first error.
2. **Invalid formats** (bad email, 5-digit phone, `admin` slug/username, weak password, unclosed `{tag}`) show inline messages on blur.
3. **Unicode & whitespace** (Hindi `आरव पटेल`, Gujarati `કરણ ભાજીવાલા`, leading/trailing spaces) are accepted and trimmed cleanly.
4. **Server error preservation** (e.g. `409 USERNAME_TAKEN` / `ALREADY_REGISTERED`) keeps the modal open and preserves typed values.
5. **Double-submit lock & Enter key** prevent duplicate writes.
6. **URL/query resilience** (`?page=abc`, `/shop/invalid$$slug`, `/reset-password` without token) falls back gracefully without crashing.

## Per-Page Checklist
- [ ] `/login` & `/shop/[slug]`: Email + password login; Forgot Password modal rejects empty/invalid email or username.
- [ ] `/reset-password`: Password policy (8+ chars, letter + digit) and confirm-password mismatch.
- [ ] `/super-admin`: Create Shop (slug, industry, email, phone, bounded quotas, admin group), Edit Shop, Assign Admin, Releases (semver, audience).
- [ ] `/users`: Create & edit user (`personName`, `email`, `username`, `PhoneNumberInput`, `password`), permission overrides.
- [ ] `/contacts`: Single add/edit, bulk add, dynamic fields by type, Excel upload validation.
- [ ] `/dynamic-fields`: Field label, type, comma-separated options for dropdown/radio.
- [ ] `/campaigns`: Campaign name, WhatsApp sender, template, schedule in the future.
- [ ] `/template-studio`: PDF upload (magic bytes), field placement, font size `6–72`, filename pattern, template metadata.
- [ ] `/settings`: Message templates (`titleText`, `placeholderText`), Landing CMS, Sidebar Access, Data & Backup.
- [ ] `/reports` & `/dashboard`: Search inputs (capped at 100 chars), date/days filters, table pagination/sorting.
