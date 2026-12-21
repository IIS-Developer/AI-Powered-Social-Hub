---
title: WhatsApp & Baileys
type: module
status: active
area: Messaging
api_prefix: /api/v1/whatsapp
key_files:
  - apps/api/src/modules/whatsapp/whatsappProvider.adapter.js
  - apps/api/src/modules/whatsapp/whatsapp.routes.js
  - apps/api/src/modules/whatsapp/senderScope.js
  - apps/web/src/app/whatsapp/page.client.jsx
tags:
  - module
  - whatsapp
  - baileys
---

# WhatsApp & Baileys

> [!note] Socket Ownership & Worker Bridge
> Live `@whiskeysockets/baileys` WebSockets are held in-memory inside `apps/api/src/server.js` (`activeSockets`). Background workers (`apps/api/src/workers/index.js`) proxy `getAccountLiveStatus`, `sendText`, and `sendDocument` over the loopback-only, HMAC-authenticated `/internal/whatsapp/:action` bridge in `apps/api/src/app.js`.

## Key Capabilities

- **Multi-account pairing:** QR code and pairing-code flows with automatic QR refresh limits (`WHATSAPP_MAX_QR_ATTEMPTS`) and encrypted credential snapshots (`whatsapp_sessions`).
- **Scope & RBAC:** `super_admin` may manage platform-owned connectors (`client_id IS NULL`); `client_admin` manages tenant connectors; `client_staff` only sees/uses accounts assigned in `whatsapp_account_users`.
- **Delivery guarantees:**
  - Normalizes phone numbers (`normalizeWhatsappDigits`) using sender country code fallback (`account.phone_number` or `sock.user.id`).
  - Validates JIDs via `sock.onWhatsApp(jid)` (treats `[]` or `exists === false` as `NOT_ON_WHATSAPP`).
  - Requires a real `sent?.key?.id` from Baileys before marking a message `sent`.
- **Sent message history:** `GET /api/v1/whatsapp/messages` returns outbound messages with `buildOrderBy` qualified tie-breakers and matched SQL bind parameters.

Related: [[Modules/Campaigns & Workers|Campaigns & Workers]], [[Modules/PDF Studio & Delivery|PDF Studio & Delivery]], [[00-Home]].
