# PostgreSQL Database Design & ERD — AI Powered Social Hub

> **Database Engine:** PostgreSQL 16 (adapted from the MySQL plan in Assignment Section 8 so you can inspect, query, and view ER diagrams directly in **DBeaver**).

## Core Multi-Tenant Rules Implemented in Schema

1. **Tenant Isolation (`client_id`)**: Every client-scoped table includes `client_id BIGINT NOT NULL REFERENCES clients(id)` with composite indexes starting with `client_id` (`(client_id, ...)`).
2. **Dynamic Fields (`JSONB`)**: Dynamic fields per client are stored in `custom_fields` + `custom_field_options`, while per-contact values live in `contacts.custom_data JSONB` (indexed with a GIN index). No SQL columns are ever added per field.
3. **Interactive Template Placement (`pdf_field_mappings`)**:
   - Coordinates (`x_ratio`, `y_ratio`, `width_ratio`, `height_ratio`) are stored as normalized ratios (`0.0` to `1.0`) relative to the original PDF page dimensions, never screen pixels.
   - `source_mode` supports `'dynamic_field'` (linked to `custom_fields`), `'manual_entry'` (direct manual placement & text entry on the template), or `'hybrid'` (mapped field with manual override).
4. **Duplicate Prevention**:
   - `UNIQUE (client_id, mobile_number)` on `contacts`
   - `UNIQUE (client_id, generated_document_id, contact_id)` on `document_delivery`
   - `UNIQUE (client_id, field_key)` on `custom_fields`
   - `UNIQUE (release_id, user_id)` on `user_release_views`
5. **Soft Delete & Auditability**: Users, contacts, clients, and templates use `is_active` and `deleted_at`. Message, delivery, and audit records are never hard-deleted.

---

## Entity-Relationship Diagram (Mermaid)

### 1. Core, Clients, Users & RBAC

```mermaid
erDiagram
    system_admins ||--o{ clients : creates
    clients ||--|| client_limits : has_quotas
    clients ||--o{ subscriptions : subscribes
    clients ||--o{ client_modules : enables
    clients ||--o{ client_users : owns
    clients ||--o{ roles : defines
    roles ||--o{ role_permissions : grants
    permissions ||--o{ role_permissions : mapped_in
    client_users ||--o{ user_roles : assigned
    roles ||--o{ user_roles : includes
    client_users ||--o{ user_permission_overrides : overrides
    client_users ||--o{ user_devices : active_sessions
    clients ||--o{ login_history : tracks

    clients {
        bigint id PK
        varchar client_code UK
        varchar name
        varchar status
        boolean is_active
    }
    client_users {
        bigint id PK
        bigint client_id FK
        varchar email
        varchar user_type
        boolean is_active
    }
    user_devices {
        bigint id PK
        bigint client_id FK
        varchar actor_type
        bigint actor_id
        text refresh_token_hash
        boolean is_active
    }
```

### 2. Dynamic Fields, Contacts & Excel Imports

```mermaid
erDiagram
    clients ||--o{ custom_fields : configures
    custom_fields ||--o{ custom_field_options : has_options
    custom_fields ||--o{ custom_field_versions : snapshots
    clients ||--o{ contacts : stores
    clients ||--o{ contact_groups : organizes
    contact_groups ||--o{ contact_group_members : groups
    contacts ||--o{ contact_group_members : belongs_to
    clients ||--o{ import_jobs : runs
    import_jobs ||--o{ import_job_errors : logs_invalid_rows
    contacts ||--o{ contact_custom_history : audits_changes

    custom_fields {
        bigint id PK
        bigint client_id FK
        varchar field_key
        varchar field_type
        boolean allow_excel_import
        boolean allow_pdf_mapping
    }
    contacts {
        bigint id PK
        bigint client_id FK
        varchar mobile_number
        jsonb custom_data
        boolean consent_given
        boolean is_opted_out
    }
```

### 3. PDF Template Studio, Generation & WhatsApp Delivery

```mermaid
erDiagram
    clients ||--o{ pdf_templates : uploads
    pdf_templates ||--o{ pdf_template_versions : versions
    pdf_template_versions ||--o{ pdf_field_mappings : places_fields
    custom_fields ||--o{ pdf_field_mappings : optionally_maps
    pdf_templates ||--o{ pdf_generation_jobs : generates
    pdf_generation_jobs ||--o{ generated_documents : outputs
    contacts ||--o{ generated_documents : linked_by_id
    generated_documents ||--o{ document_delivery : delivered_via
    whatsapp_accounts ||--o{ document_delivery : sends

    pdf_field_mappings {
        bigint id PK
        bigint client_id FK
        bigint pdf_template_version_id FK
        varchar field_key
        varchar source_mode
        int page_number
        numeric x_ratio
        numeric y_ratio
        numeric width_ratio
        numeric height_ratio
    }
    generated_documents {
        bigint id PK
        bigint client_id FK
        bigint contact_id FK
        bigint file_storage_id FK
        jsonb rendered_values
        varchar status
    }
```

### 4. WhatsApp Messaging, Campaigns, Common Logs & Releases

```mermaid
erDiagram
    clients ||--o{ whatsapp_accounts : connects
    whatsapp_accounts ||--|| whatsapp_sessions : encrypted_auth
    clients ||--o{ message_templates : writes
    clients ||--o{ campaigns : launches
    campaigns ||--o{ campaign_recipients : targets
    campaigns ||--o{ messages : sends
    messages ||--o{ message_status_history : tracks_status
    clients ||--o{ opt_out_records : enforces_dpdp
    clients ||--o{ audit_logs : audits
    app_releases ||--o{ release_targets : targets
    app_releases ||--o{ user_release_views : seen_by
```

---

## Complete Table Inventory (51 Application Tables + `schema_migrations`)

| Area | Tables | Count |
|---|---|---|
| Core & Clients | `system_admins`, `clients`, `client_limits`, `subscriptions`, `client_modules`, `system_settings` | 6 |
| Users & Permissions | `client_users`, `roles`, `permissions`, `role_permissions`, `user_roles`, `user_permission_overrides`, `user_devices`, `login_history` | 8 |
| Dynamic Fields | `custom_fields`, `custom_field_options`, `custom_field_versions`, `client_form_configurations` | 4 |
| Contacts & Excel | `contacts`, `contact_groups`, `contact_group_members`, `import_jobs`, `import_job_errors`, `import_mappings`, `contact_custom_history` | 7 |
| WhatsApp | `whatsapp_accounts`, `whatsapp_sessions`, `whatsapp_account_users`, `message_templates`, `campaigns`, `campaign_recipients`, `messages`, `message_status_history`, `whatsapp_webhooks`, `sending_queue`, `opt_out_records` | 11 |
| PDF & Delivery | `pdf_templates`, `pdf_template_versions`, `pdf_field_mappings`, `pdf_template_assets`, `pdf_generation_jobs`, `generated_documents`, `document_delivery` | 7 |
| Common | `file_storage`, `audit_logs`, `notifications`, `background_jobs`, `api_logs` | 5 |
| Versions & What's New | `app_releases`, `release_targets`, `user_release_views` | 3 |
