---
title: Contacts & Dynamic Fields
type: module
status: active
area: CRM
api_prefix: /api/v1/contacts
key_files:
  - apps/api/src/modules/contacts/contacts.routes.js
  - apps/api/src/modules/contacts/contactGroups.routes.js
  - apps/api/src/modules/dynamic-fields/dynamicFields.routes.js
  - apps/web/src/app/contacts/page.jsx
  - apps/web/src/app/dynamic-fields/page.jsx
tags:
  - module
  - contacts
  - dynamic-fields
---

# Contacts & Dynamic Fields

## Features

- **Dynamic Schema (`dynamic_fields`):** Tenants define custom fields (`text`, `number`, `dropdown`, `textarea`, etc.) stored in `contacts.custom_data` (JSONB).
- **Excel/CSV Import & Export:** Pre-import validation checks required fields, 10–15 digit phone numbers, dummy-pattern rejection, opt-out flags, and formula-injection neutralization (`safeCell` on export).
- **Contact Groups:** Reusable segments (`contact_groups`, `contact_group_members`) for targeted campaigns.

Related: [[Modules/Campaigns & Workers|Campaigns & Workers]], [[database-workflow]], [[00-Home]].
