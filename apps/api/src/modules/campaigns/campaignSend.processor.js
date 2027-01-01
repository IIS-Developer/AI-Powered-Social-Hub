import { query, withTransaction } from '../../config/db.js';
import { emitToClient } from '../../config/socket.js';
import { assertClientLimit } from '../../middlewares/limit.middleware.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { recordErrorLog } from '../../services/errorLog.service.js';
import { AppError } from '../../utils/appError.js';
import { fetchBufferFromUrl, isTrustedCloudinaryUrl } from '../../config/cloudinary.js';
import { z } from 'zod';
import { positiveIdSchema } from '@social-hub/shared';
import { validateJobPayload } from '../../middlewares/validate.middleware.js';
import { whatsappProvider, WHATSAPP_ERROR_CODES } from '../whatsapp/whatsappProvider.adapter.js';

const campaignJobSchema = z.object({
  campId: positiveIdSchema,
  tenantId: positiveIdSchema,
  actorType: z.string().min(1).max(32).default('system'),
  actorId: z.coerce.number().int().min(1).nullable().optional(),
});

const PAUSE_ERROR_CODES = new Set([
  WHATSAPP_ERROR_CODES.NOT_CONNECTED,
  WHATSAPP_ERROR_CODES.SESSION_LOGGED_OUT,
  WHATSAPP_ERROR_CODES.NEEDS_RECONNECT,
  WHATSAPP_ERROR_CODES.DAILY_CAP_REACHED,
]);

export async function validateCampaignBeforeEnqueue({ campId, tenantId }) {
  const campRes = await query(
    `SELECT c.*, wa.status AS wa_status, wa.phone_number AS wa_phone_number, wa.daily_cap, wa.client_id AS wa_client_id,
            CASE WHEN wa.last_activity_at IS NOT NULL AND wa.last_activity_at::date < CURRENT_DATE THEN 0 ELSE wa.messages_sent_today END AS messages_sent_today,
            wa.last_activity_at
     FROM campaigns c
     JOIN whatsapp_accounts wa ON wa.id = c.whatsapp_account_id
     WHERE c.id = $1 AND c.client_id = $2`,
    [campId, tenantId]
  );
  if (campRes.rowCount === 0) {
    throw new AppError('Campaign not found.', { statusCode: 404, code: 'CAMPAIGN_NOT_FOUND' });
  }
  const campaign = campRes.rows[0];
  if (campaign.status === 'processing') {
    throw new AppError('Campaign is already processing in the background queue.', {
      statusCode: 409,
      code: 'CAMPAIGN_ALREADY_PROCESSING',
    });
  }
  const waStatus = String(campaign.wa_status || '').toLowerCase();
  if (waStatus !== 'connected' && waStatus !== 'active') {
    throw new AppError(
      'Your WhatsApp number is not linked yet. Connect it on the WhatsApp page before sending campaigns.',
      { statusCode: 409, code: 'WHATSAPP_NOT_CONNECTED' }
    );
  }
  if (process.env.NODE_ENV !== 'test') {
    const liveStatus = await whatsappProvider.getAccountLiveStatus({
      id: campaign.whatsapp_account_id,
      client_id: campaign.wa_client_id,
      status: campaign.wa_status,
    });
    if (liveStatus !== 'active') {
      throw new AppError(
        'Your WhatsApp sender is currently offline. Reconnect it on the WhatsApp page before sending campaigns.',
        { statusCode: 409, code: 'WHATSAPP_NOT_CONNECTED' }
      );
    }
  }

  const pendingRes = await query(
    `SELECT COUNT(*)::int AS cnt
     FROM campaign_recipients cr
     JOIN contacts ct ON ct.id = cr.contact_id
     WHERE cr.campaign_id = $1 AND cr.client_id = $2 AND cr.status IN ('pending', 'failed') AND ct.is_opted_out = FALSE`,
    [campId, tenantId]
  );
  const pendingCount = Number(pendingRes.rows[0]?.cnt || 0);

  await assertClientLimit({ tenantId }, 'monthly_messages', pendingCount);
  return { campaign, pendingCount };
}

export async function processCampaignSend(rawJob) {
  const { campId, tenantId, actorType = 'system', actorId = null } = validateJobPayload(
    campaignJobSchema,
    rawJob,
    'campaignSend'
  );
  const campRes = await query(
    `SELECT c.*, wa.status AS wa_status, wa.phone_number AS wa_phone_number, wa.daily_cap, wa.client_id AS wa_client_id,
            CASE WHEN wa.last_activity_at IS NOT NULL AND wa.last_activity_at::date < CURRENT_DATE THEN 0 ELSE wa.messages_sent_today END AS messages_sent_today,
            wa.last_activity_at
     FROM campaigns c
     JOIN whatsapp_accounts wa ON wa.id = c.whatsapp_account_id
     WHERE c.id = $1 AND c.client_id = $2`,
    [campId, tenantId]
  );
  if (campRes.rowCount === 0) {
    throw new AppError('Campaign not found.', { statusCode: 404, code: 'CAMPAIGN_NOT_FOUND' });
  }
  const campaign = campRes.rows[0];
  if (campaign.status === 'cancelled') {
    return { campaignId: campId, sentCount: 0, failedCount: 0, status: 'cancelled' };
  }
  if (campaign.last_activity_at && new Date(campaign.last_activity_at).toDateString() !== new Date().toDateString()) {
    await query(
      `UPDATE whatsapp_accounts SET messages_sent_today = 0 WHERE id = $1 AND last_activity_at::date < CURRENT_DATE`,
      [campaign.whatsapp_account_id]
    );
  }

  const pendingRes = await query(
    `SELECT cr.* FROM campaign_recipients cr
     JOIN contacts ct ON ct.id = cr.contact_id
     WHERE cr.campaign_id = $1
       AND cr.client_id = $2
       AND cr.status IN ('pending', 'failed')
       AND ct.is_opted_out = FALSE
       AND NOT EXISTS (
         SELECT 1 FROM messages m
         WHERE m.campaign_recipient_id = cr.id
           AND m.status IN ('sent', 'delivered', 'read')
       )
     ORDER BY cr.id ASC`,
    [campId, tenantId]
  );

  let sentCount = 0;
  let failedCount = 0;
  let stoppedByStatus = null;
  let pauseReason = null;
  const total = pendingRes.rows.length;

  try {
    await assertClientLimit({ tenantId }, 'monthly_messages', pendingRes.rowCount);

    const accountState = {
      id: campaign.whatsapp_account_id,
      // Real owner of the connector: NULL for Super Admin platform accounts,
      // tenant id for workspace accounts. The provider uses this for authDir
      // resolution ('platform' vs 'clients/<id>').
      client_id: campaign.wa_client_id ?? null,
      phone_number: campaign.wa_phone_number,
      status: campaign.wa_status,
      daily_cap: campaign.daily_cap,
      messages_sent_today: campaign.messages_sent_today,
    };

    if (total === 0) {
      await query(
        `UPDATE campaigns
         SET status = 'completed',
             failure_reason = NULL,
             sent_count = (SELECT COUNT(*)::int FROM campaign_recipients WHERE campaign_id = $1 AND status IN ('sent','delivered','read')),
             failed_count = (SELECT COUNT(*)::int FROM campaign_recipients WHERE campaign_id = $1 AND status = 'failed'),
             completed_at = COALESCE(completed_at, NOW()),
             updated_at = NOW()
         WHERE id = $1 AND client_id = $2`,
        [campId, tenantId]
      );
      await emitToClient(tenantId, 'campaign:progress', {
        campaignId: campId,
        sent: 0,
        failed: 0,
        total: 0,
        status: 'completed',
      });
      return { campaignId: campId, sentCount: 0, failedCount: 0, status: 'completed' };
    }

    const liveStatus = await whatsappProvider.getAccountLiveStatus(accountState);
    if (process.env.NODE_ENV !== 'test' && liveStatus !== 'active') {
      const reason = 'WhatsApp sender is disconnected. Reconnect on the WhatsApp page and resume.';
      await query(
        `UPDATE campaigns
         SET status = $1,
             failure_reason = $4,
             sent_count = (SELECT COUNT(*)::int FROM campaign_recipients WHERE campaign_id = $2 AND status IN ('sent','delivered','read')),
             failed_count = (SELECT COUNT(*)::int FROM campaign_recipients WHERE campaign_id = $2 AND status = 'failed'),
             updated_at = NOW()
         WHERE id = $2 AND client_id = $3`,
        ['paused', campId, tenantId, reason]
      );
      await emitToClient(tenantId, 'campaign:progress', {
        campaignId: campId,
        sent: 0,
        failed: 0,
        total,
        status: 'paused',
        failureReason: reason,
      });
      return { campaignId: campId, sentCount: 0, failedCount: 0, status: 'paused' };
    }

    const delayMs = process.env.NODE_ENV === 'test' ? 0 : Number(process.env.CAMPAIGN_SEND_DELAY_MS ?? 250);
    const emitIntervalMs = Number(process.env.CAMPAIGN_PROGRESS_EMIT_MS ?? 250);
    let lastEmitAt = 0;

    let mediaBuffer = null;
    if (campaign.media_type && campaign.media_type !== 'none' && campaign.media_url) {
      if (!isTrustedCloudinaryUrl(campaign.media_url)) {
        throw new AppError('Untrusted media URL.', { statusCode: 400, code: 'UNTRUSTED_MEDIA_URL' });
      }
      mediaBuffer = await fetchBufferFromUrl(campaign.media_url);
    }

    await query(
      `UPDATE campaigns SET status = 'processing', started_at = COALESCE(started_at, NOW()), updated_at = NOW() WHERE id = $1 AND client_id = $2`,
      [campId, tenantId]
    );
    await emitToClient(tenantId, 'campaign:progress', {
      campaignId: campId,
      sent: 0,
      failed: 0,
      total,
      status: 'processing',
    });

    // Pause/cancel is polled every STATUS_POLL_EVERY recipients (~every few
    // seconds at the send-delay pace) instead of one query per message.
    const STATUS_POLL_EVERY = 25;
    for (let i = 0; i < pendingRes.rows.length; i += 1) {
      const r = pendingRes.rows[i];
      if (i % STATUS_POLL_EVERY === 0 || i === pendingRes.rows.length - 1) {
        const statusCheck = await query(`SELECT status FROM campaigns WHERE id = $1 AND client_id = $2`, [campId, tenantId]);
        const curStatus = statusCheck.rows[0]?.status;
        if (curStatus === 'paused' || curStatus === 'cancelled') {
          stoppedByStatus = curStatus;
          break;
        }
      }

      try {
        // Atomic claim: 'processing' is valid under campaign_recipients_status_check
        const claimRes = await query(
          `UPDATE campaign_recipients
           SET status = 'processing', updated_at = NOW()
           WHERE id = $1 AND client_id = $2 AND status IN ('pending', 'failed')
           RETURNING id`,
          [r.id, tenantId]
        );
        if (claimRes.rowCount === 0) {
          continue;
        }

        const result = mediaBuffer
          ? await whatsappProvider.sendMedia({
              account: accountState,
              toMobile: r.mobile_number,
              mediaType: campaign.media_type,
              mediaBuffer,
              mediaMime: campaign.media_mime,
              caption: r.rendered_message,
            })
          : await whatsappProvider.sendText({
              account: accountState,
              toMobile: r.mobile_number,
              text: r.rendered_message,
            });

      if (!result.ok && PAUSE_ERROR_CODES.has(result.errorCode)) {
        // Leave unsent recipient as 'pending' (do not mark failed) and pause campaign
        await query(`UPDATE campaign_recipients SET status = 'pending', updated_at = NOW() WHERE id = $1 AND client_id = $2`, [
          r.id,
          tenantId,
        ]);
        stoppedByStatus = 'paused';
        pauseReason = result.error || 'Campaign paused because WhatsApp is disconnected or reached its daily cap.';
        recordErrorLog({
          errorName: result.errorCode || 'WhatsAppCampaignPaused',
          errorType: 'whatsapp',
          severity: 'warning',
          message: pauseReason,
          sourcePath: `campaigns:${campId}`,
          clientId: tenantId,
          metadata: { campaignId: campId, accountId: campaign.whatsapp_account_id, errorCode: result.errorCode },
        }).catch(() => {});
        break;
      }

      if (result.ok) {
        accountState.messages_sent_today += 1;
        sentCount += 1;
        await withTransaction(async (tx) => {
          await tx.query(`UPDATE campaign_recipients SET status = 'sent', updated_at = NOW() WHERE id = $1 AND client_id = $2`, [
            r.id,
            tenantId,
          ]);
          const msgIns = await tx.query(
            `INSERT INTO messages (client_id, whatsapp_account_id, campaign_id, campaign_recipient_id, contact_id, provider_message_id, direction, content, status, sent_at)
             VALUES ($1, $2, $3, $4, $5, $6, 'outbound', $7, 'sent', NOW()) RETURNING id`,
            [tenantId, campaign.whatsapp_account_id, campId, r.id, r.contact_id, result.providerMessageId, r.rendered_message]
          );
          await tx.query(
            `INSERT INTO message_status_history (client_id, message_id, status, provider_payload) VALUES ($1, $2, 'sent', '{}'::jsonb)`,
            [tenantId, msgIns.rows[0].id]
          );
          await tx.query(
            `UPDATE whatsapp_accounts SET messages_sent_today = messages_sent_today + 1, last_activity_at = NOW() WHERE id = $1`,
            [campaign.whatsapp_account_id]
          );
        });
      } else {
        failedCount += 1;
        const safeErr = result.errorCode === WHATSAPP_ERROR_CODES.NOT_ON_WHATSAPP
          ? `${WHATSAPP_ERROR_CODES.NOT_ON_WHATSAPP}: ${result.error}`
          : String(result.error || 'Message send failed.').slice(0, 300);
        await query(`UPDATE campaign_recipients SET status = 'failed', updated_at = NOW() WHERE id = $1 AND client_id = $2`, [
          r.id,
          tenantId,
        ]);
        await query(
          `INSERT INTO messages (client_id, whatsapp_account_id, campaign_id, campaign_recipient_id, contact_id, direction, content, status, error_message)
           VALUES ($1, $2, $3, $4, $5, 'outbound', $6, 'failed', $7)`,
          [tenantId, campaign.whatsapp_account_id, campId, r.id, r.contact_id, r.rendered_message, safeErr]
        );
        recordErrorLog({
          errorName: result.errorCode || 'WhatsAppSendFailed',
          errorType: 'whatsapp',
          severity: 'error',
          message: safeErr,
          sourcePath: `campaigns:${campId}`,
          clientId: tenantId,
          metadata: { campaignId: campId, accountId: campaign.whatsapp_account_id, errorCode: result.errorCode },
        }).catch(() => {});
      }
    } catch (itemErr) {
      failedCount += 1;
      const safeItemErr = String(itemErr?.message || 'Recipient processing failed.').slice(0, 300);
      await query(`UPDATE campaign_recipients SET status = 'failed', updated_at = NOW() WHERE id = $1 AND client_id = $2`, [
        r.id,
        tenantId,
      ]).catch(() => {});
      await query(
        `INSERT INTO messages (client_id, whatsapp_account_id, campaign_id, campaign_recipient_id, contact_id, direction, content, status, error_message)
         VALUES ($1, $2, $3, $4, $5, 'outbound', $6, 'failed', $7)`,
        [tenantId, campaign.whatsapp_account_id, campId, r.id, r.contact_id, r.rendered_message, safeItemErr]
      ).catch(() => {});
      recordErrorLog({
        errorName: itemErr?.name || 'WhatsAppSendException',
        errorType: 'whatsapp',
        severity: 'error',
        message: safeItemErr,
        stackTrace: itemErr?.stack || null,
        sourcePath: `campaigns:${campId}`,
        clientId: tenantId,
        metadata: { campaignId: campId, accountId: campaign.whatsapp_account_id },
      }).catch(() => {});
    }

    const now = Date.now();
    if (now - lastEmitAt >= emitIntervalMs || i === pendingRes.rows.length - 1) {
      lastEmitAt = now;
      await emitToClient(tenantId, 'campaign:progress', {
        campaignId: campId,
        sent: sentCount,
        failed: failedCount,
        total,
        status: 'processing',
      });
    }

    if (delayMs > 0 && i < pendingRes.rows.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  const totalsRes = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status IN ('sent', 'delivered', 'read'))::int AS total_sent,
       COUNT(*) FILTER (WHERE status = 'failed')::int AS total_failed
     FROM campaign_recipients
     WHERE campaign_id = $1 AND client_id = $2`,
    [campId, tenantId]
  );
  const totalSent = Number(totalsRes.rows[0]?.total_sent ?? sentCount);
  const totalFailed = Number(totalsRes.rows[0]?.total_failed ?? failedCount);
  const finalStatus = stoppedByStatus || (totalFailed > 0 && totalSent === 0 ? 'failed' : 'completed');
  const isTerminalStatus = ['completed', 'failed', 'cancelled'].includes(finalStatus);
  await query(
    `UPDATE campaigns
     SET status = $1,
         failure_reason = $4,
         sent_count = $6,
         failed_count = $7,
         completed_at = CASE WHEN $5::boolean THEN NOW() ELSE completed_at END,
         updated_at = NOW()
     WHERE id = $2 AND client_id = $3`,
    [finalStatus, campId, tenantId, pauseReason, isTerminalStatus, totalSent, totalFailed]
  );

  await emitToClient(tenantId, 'campaign:progress', {
    campaignId: campId,
    sent: sentCount,
    failed: failedCount,
    total,
    status: finalStatus,
    ...(pauseReason ? { failureReason: pauseReason } : {}),
  }).catch(() => {});

  await recordAuditLog({
    clientId: tenantId,
    actorType,
    actorId,
    action: stoppedByStatus === 'paused' ? 'CAMPAIGN_PAUSED' : 'CAMPAIGN_EXECUTED',
    entityType: 'campaign',
    entityId: campId,
    metadata: { sentCount, failedCount, ...(pauseReason ? { failureReason: pauseReason } : {}) },
  }).catch(() => {});

  return { campaignId: campId, sentCount, failedCount, status: finalStatus };
  } catch (fatalErr) {
    const failStatus =
      sentCount > 0 && failedCount === 0
        ? sentCount >= total
          ? 'completed'
          : 'paused'
        : PAUSE_ERROR_CODES.has(fatalErr?.code) || fatalErr?.code === 'LIMIT_REACHED'
          ? 'paused'
          : 'failed';
    const failReason = String(fatalErr?.message || 'Campaign processing failed.').slice(0, 500);
    await query(
      `UPDATE campaign_recipients SET status = 'pending', updated_at = NOW()
       WHERE campaign_id = $1 AND client_id = $2 AND status = 'processing'`,
      [campId, tenantId]
    ).catch(() => {});
    await query(
      `UPDATE campaigns
       SET status = $1,
           failure_reason = $4,
           sent_count = (SELECT COUNT(*)::int FROM campaign_recipients WHERE campaign_id = $2 AND status IN ('sent','delivered','read')),
           failed_count = (SELECT COUNT(*)::int FROM campaign_recipients WHERE campaign_id = $2 AND status = 'failed'),
           updated_at = NOW()
       WHERE id = $2 AND client_id = $3`,
      [failStatus, campId, tenantId, failReason]
    ).catch(() => {});
    await emitToClient(tenantId, 'campaign:progress', {
      campaignId: campId,
      sent: sentCount,
      failed: failedCount,
      total,
      status: failStatus,
      failureReason: failReason,
    }).catch(() => {});
    return { campaignId: campId, sentCount, failedCount, status: failStatus, failureReason: failReason };
  }
}
