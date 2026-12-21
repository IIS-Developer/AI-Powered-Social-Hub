---
title: Campaigns & Workers
type: module
status: active
area: Bulk Messaging
api_prefix: /api/v1/campaigns
key_files:
  - apps/api/src/modules/campaigns/campaigns.routes.js
  - apps/api/src/modules/campaigns/campaignSend.processor.js
  - apps/api/src/queues/queueFactory.js
  - apps/api/src/workers/index.js
  - apps/web/src/app/campaigns/page.client.jsx
tags:
  - module
  - campaigns
  - bullmq
---

# Campaigns & Workers

> [!important] Status Invariants
> Campaigns must **never** remain stuck in `processing` and must **never** mark unsent messages as `sent`/`completed`.

## Execution Lifecycle

1. **Validation & Queueing (`campaigns.routes.js`):**
   - `validateCampaignBeforeEnqueue` checks sender status (`connected`), pending recipients, and monthly message limits (`assertClientLimit`).
   - `enqueueJob` dispatches to BullMQ (`campaign-send` queue) when Redis is reachable, or runs in-process asynchronously in dev. If queuing fails, `campaigns.status` reverts to `paused` with `failure_reason`.
2. **Processing (`campaignSend.processor.js`):**
   - Checks `whatsappProvider.getAccountLiveStatus(accountState)` before starting; if disconnected, immediately sets `paused` with `failure_reason` and emits `campaign:progress`.
   - Claims each recipient atomically using `status = 'processing'` (valid under `campaign_recipients_status_check`).
   - On disconnect/cap (`PAUSE_ERROR_CODES`), resets the current recipient to `pending` and pauses the campaign.
   - Outer `try/catch` recovers any unexpected fatal error by resetting `'processing'` recipients to `'pending'` and marking the campaign `paused`/`failed` with `failure_reason`.
3. **Delivery Report:**
   - `GET /api/v1/campaigns/:id/report` joins the latest `messages` row per recipient (`error_message` / `failure_reason`), rendered in the Report modal alongside the campaign-level `failure_reason` banner.

Related: [[Modules/WhatsApp & Baileys|WhatsApp & Baileys]], [[Runbooks/Local Dev & Troubleshooting|Local Dev & Troubleshooting]], [[00-Home]].
