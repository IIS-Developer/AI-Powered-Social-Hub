import fs from 'node:fs/promises';
import path from 'node:path';
import { query, withTransaction } from '../../config/db.js';
import { fetchBufferFromUrl } from '../../config/cloudinary.js';
import { env } from '../../config/env.js';
import { emitToClient } from '../../config/socket.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { AppError } from '../../utils/appError.js';
import { digitsOnly } from '../../utils/phone.js';
import {
  WHATSAPP_SENDER_SCOPE_SQL as WHATSAPP_ACCOUNT_SCOPE_SQL,
  canUsePlatformWhatsapp,
} from '../whatsapp/senderScope.js';
import { whatsappProvider, WHATSAPP_ERROR_CODES } from '../whatsapp/whatsappProvider.adapter.js';

const PAUSE_ERROR_CODES = new Set([
  WHATSAPP_ERROR_CODES.NOT_CONNECTED,
  WHATSAPP_ERROR_CODES.SESSION_LOGGED_OUT,
  WHATSAPP_ERROR_CODES.NEEDS_RECONNECT,
  WHATSAPP_ERROR_CODES.DAILY_CAP_REACHED,
]);

async function loadDeliveryPdfBuffer(fileRow) {
  if (fileRow?.storage_provider === 'cloudinary') {
    return fetchBufferFromUrl(fileRow.relative_path);
  }
  if (!fileRow?.relative_path) return null;
  return fs.readFile(path.join(env.storageRoot, fileRow.relative_path));
}

export async function validatePdfDeliveryBeforeEnqueue({ tenantId, jobId, whatsappAccountId, actorRole, documentIds = null }) {
  const selectedIds = Array.isArray(documentIds) && documentIds.length > 0 ? documentIds.map(Number) : null;
  const [accRes, docsRes] = await Promise.all([
    query(
      `SELECT id, client_id, phone_number, status, daily_cap
       FROM whatsapp_accounts WHERE ${WHATSAPP_ACCOUNT_SCOPE_SQL}`,
      [whatsappAccountId, tenantId, canUsePlatformWhatsapp(actorRole)]
    ),
    query(
      `SELECT COUNT(*)::int AS cnt,
              COUNT(*) FILTER (WHERE COALESCE(ct.is_opted_out, FALSE) = TRUE)::int AS opted_out_cnt
       FROM generated_documents gd
       LEFT JOIN contacts ct ON ct.id = gd.contact_id AND ct.client_id = gd.client_id
       WHERE gd.pdf_generation_job_id = $1 AND gd.client_id = $2 AND gd.status = 'generated'
         AND ($3::bigint[] IS NULL OR gd.id = ANY($3::bigint[]))`,
      [jobId, tenantId, selectedIds]
    ),
  ]);

  if (accRes.rowCount === 0) {
    throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
  }
  const liveStatus = await whatsappProvider.getAccountLiveStatus(accRes.rows[0]);
  if (liveStatus !== 'active') {
    throw new AppError('WhatsApp is not connected. Please scan the QR code to link your phone first.', {
      statusCode: 400,
      code: 'WHATSAPP_NOT_CONNECTED',
    });
  }
  const totalCount = Number(docsRes.rows[0]?.cnt || 0);
  const optedOutCount = Number(docsRes.rows[0]?.opted_out_cnt || 0);
  const eligibleCount = Math.max(0, totalCount - optedOutCount);
  if (totalCount === 0) {
    throw new AppError('No generated documents found for this job.', { statusCode: 404, code: 'JOB_EMPTY' });
  }
  if (optedOutCount > 0 && eligibleCount === 0) {
    throw new AppError('All selected contacts have opted out (DND).', {
      statusCode: 400,
      code: 'ALL_RECIPIENTS_OPTED_OUT',
      details: { skippedOptedOut: optedOutCount },
    });
  }

  return { account: accRes.rows[0], totalCount, optedOutCount, eligibleCount };
}

export async function processPdfDelivery({
  tenantId,
  actorType = 'system',
  actorId = null,
  actorRole = null,
  jobId,
  whatsappAccountId,
  documentIds = null,
  maxCount = null,
}) {
  const [accRes, docsRes] = await Promise.all([
    query(
      `SELECT id, client_id, phone_number, status, daily_cap,
              CASE WHEN last_activity_at IS NOT NULL AND last_activity_at::date < CURRENT_DATE THEN 0 ELSE messages_sent_today END AS messages_sent_today,
              last_activity_at
       FROM whatsapp_accounts WHERE ${WHATSAPP_ACCOUNT_SCOPE_SQL}`,
      [whatsappAccountId, tenantId, canUsePlatformWhatsapp(actorRole)]
    ),
    query(
      `SELECT gd.id AS document_id, gd.contact_id, gd.rendered_values,
              fs.original_filename AS filename, fs.relative_path, fs.storage_provider,
              ct.mobile_number AS contact_mobile, ct.full_name AS contact_name, ct.is_opted_out
       FROM generated_documents gd
       JOIN file_storage fs ON fs.id = gd.file_storage_id
       LEFT JOIN contacts ct ON ct.id = gd.contact_id AND ct.client_id = gd.client_id
       WHERE gd.pdf_generation_job_id = $1 AND gd.client_id = $2 AND gd.status = 'generated'`,
      [jobId, tenantId]
    ),
  ]);

  if (accRes.rowCount === 0) {
    throw new AppError('WhatsApp account not found.', { statusCode: 404, code: 'WHATSAPP_NOT_FOUND' });
  }
  if (docsRes.rowCount === 0) {
    throw new AppError('No generated documents found for this job.', { statusCode: 404, code: 'JOB_EMPTY' });
  }

  const accountState = { ...accRes.rows[0] };
  if (accountState.last_activity_at && new Date(accountState.last_activity_at).toDateString() !== new Date().toDateString()) {
    await query(
      `UPDATE whatsapp_accounts SET messages_sent_today = 0 WHERE id = $1 AND last_activity_at::date < CURRENT_DATE`,
      [accountState.id]
    );
  }

  const selectedSet = Array.isArray(documentIds) && documentIds.length > 0 ? new Set(documentIds.map(Number)) : null;
  const targetDocs = selectedSet
    ? docsRes.rows.filter((d) => selectedSet.has(Number(d.document_id)))
    : docsRes.rows;

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let stoppedReason = null;
  const total = maxCount ? Math.min(targetDocs.length, Number(maxCount)) : targetDocs.length;
  const delayMs = process.env.NODE_ENV === 'test' ? 0 : Number(process.env.PDF_DELIVER_DELAY_MS ?? 150);
  const emitIntervalMs = Number(process.env.PDF_PROGRESS_EMIT_MS ?? 250);
  let lastEmitAt = 0;

  // Register this PDF delivery batch as a WhatsApp Campaign so it appears in Message Campaigns
  let pdfCampaignId = null;
  try {
    const jobMetaRes = await query(
      `SELECT COALESCE(pt.name, 'Template PDF') AS tpl_name
       FROM pdf_generation_jobs j
       LEFT JOIN pdf_templates pt ON pt.id = j.pdf_template_id
       WHERE j.id = $1 AND j.client_id = $2`,
      [jobId, tenantId]
    );
    const tplName = jobMetaRes.rows[0]?.tpl_name || 'Template PDF';
    let tplRes = await query(
      `SELECT id FROM message_templates
       WHERE client_id = $1 AND name = 'Personalized PDF Delivery' AND deleted_at IS NULL
       LIMIT 1`,
      [tenantId]
    );
    if (tplRes.rowCount === 0) {
      tplRes = await query(
        `INSERT INTO message_templates (client_id, name, body, placeholders, is_active, created_by)
         VALUES ($1, 'Personalized PDF Delivery', 'Personalized PDF attachment sent via Template Studio.', '[]'::jsonb, TRUE, $2)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [tenantId, actorId]
      );
      if (tplRes.rowCount === 0) {
        tplRes = await query(
          `SELECT id FROM message_templates WHERE (client_id = $1 OR is_premade = TRUE) AND deleted_at IS NULL LIMIT 1`,
          [tenantId]
        );
      }
    }
    const tplId = tplRes.rows[0]?.id;
    if (tplId) {
      const campIns = await query(
        `INSERT INTO campaigns (client_id, whatsapp_account_id, message_template_id, name, status, total_recipients, started_at, created_by)
         VALUES ($1, $2, $3, $4, 'processing', $5, NOW(), $6)
         RETURNING id`,
        [tenantId, accountState.id, tplId, `PDF Delivery: ${tplName} (Job #${jobId})`.slice(0, 200), total, actorId]
      );
      pdfCampaignId = campIns.rows[0]?.id ? Number(campIns.rows[0].id) : null;
    }
  } catch {
    pdfCampaignId = null;
  }

  if (pdfCampaignId) {
    const finalCampStatus = stoppedReason
      ? 'paused'
      : sent === 0 && failed > 0
        ? 'failed'
        : 'completed';
    await query(
      `UPDATE campaigns
       SET status = $2,
           sent_count = $3,
           failed_count = $4,
           failure_reason = $5,
           completed_at = CASE WHEN $6::boolean THEN NOW() ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $1`,
      [pdfCampaignId, finalCampStatus, sent, failed, stoppedReason || null, finalCampStatus === 'completed']
    ).catch(() => {});
    await emitToClient(tenantId, 'campaign:completed', {
      campaignId: pdfCampaignId,
      status: finalCampStatus,
      sentCount: sent,
      failedCount: failed,
    }).catch(() => {});
  }

  await emitToClient(tenantId, 'pdf:delivery:progress', {
    jobId,
    sent: 0,
    failed: 0,
    skipped: 0,
    total,
    status: 'processing',
  });

  for (let i = 0; i < targetDocs.length; i += 1) {
    const doc = targetDocs[i];
    if (maxCount && sent >= maxCount) {
      break;
    }

    const rv = doc.rendered_values || {};
    const rawMobile =
      doc.contact_mobile ||
      rv._recipient_mobile ||
      rv.mobile_number ||
      rv.mobile ||
      rv.phone ||
      rv.phone_number ||
      rv.whatsapp ||
      rv.whatsapp_number ||
      rv.contact_number ||
      '';
    const mobile = digitsOnly(rawMobile);

    if (!mobile || doc.is_opted_out) {
      skipped += 1;
      const nowSkip = Date.now();
      if (nowSkip - lastEmitAt >= emitIntervalMs || i === targetDocs.length - 1) {
        lastEmitAt = nowSkip;
        if (pdfCampaignId) {
    const finalCampStatus = stoppedReason
      ? 'paused'
      : sent === 0 && failed > 0
        ? 'failed'
        : 'completed';
    await query(
      `UPDATE campaigns
       SET status = $2,
           sent_count = $3,
           failed_count = $4,
           failure_reason = $5,
           completed_at = CASE WHEN $6::boolean THEN NOW() ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $1`,
      [pdfCampaignId, finalCampStatus, sent, failed, stoppedReason || null, finalCampStatus === 'completed']
    ).catch(() => {});
    await emitToClient(tenantId, 'campaign:completed', {
      campaignId: pdfCampaignId,
      status: finalCampStatus,
      sentCount: sent,
      failedCount: failed,
    }).catch(() => {});
  }

  await emitToClient(tenantId, 'pdf:delivery:progress', {
          jobId,
          sent,
          failed,
          skipped,
          total,
          status: 'processing',
        });
      }
      continue;
    }

    try {
      let resolvedContactId = doc.contact_id ? Number(doc.contact_id) : null;
      if (!resolvedContactId) {
        const fallbackName = String(
          rv.full_name || rv.guest_name || rv.voter_name || rv.name || doc.filename || mobile
        )
          .trim()
          .slice(0, 120);
        const existingContact = await query(
          `SELECT id, is_opted_out, deleted_at FROM contacts
           WHERE client_id = $1 AND (mobile_number = $2 OR RIGHT(REGEXP_REPLACE(mobile_number, '\\D', '', 'g'), 10) = RIGHT($2, 10))
           LIMIT 1`,
          [tenantId, mobile]
        );
        if (existingContact.rowCount > 0) {
          if (existingContact.rows[0].is_opted_out) {
            skipped += 1;
            continue;
          }
          resolvedContactId = Number(existingContact.rows[0].id);
          if (existingContact.rows[0].deleted_at) {
            await query(
              `UPDATE contacts SET deleted_at = NULL, is_active = TRUE, updated_at = NOW() WHERE id = $1 AND client_id = $2`,
              [resolvedContactId, tenantId]
            );
          }
        } else {
          const createdContact = await query(
            `INSERT INTO contacts (client_id, mobile_number, full_name, custom_data, consent_given, consent_at, created_by)
             VALUES ($1, $2, $3, $4::jsonb, TRUE, NOW(), $5)
             RETURNING id`,
            [tenantId, mobile, fallbackName, JSON.stringify(rv), actorId]
          );
          resolvedContactId = Number(createdContact.rows[0].id);
        }
        await query(
          `UPDATE generated_documents SET contact_id = $1 WHERE id = $2 AND client_id = $3 AND contact_id IS NULL`,
          [resolvedContactId, doc.document_id, tenantId]
        );
      }

      const dupCheck = await query(
        `SELECT id, status FROM document_delivery WHERE client_id = $1 AND generated_document_id = $2 AND contact_id = $3`,
        [tenantId, doc.document_id, resolvedContactId]
      );
      if (dupCheck.rowCount > 0 && dupCheck.rows[0].status === 'sent') {
        skipped += 1;
        continue;
      }

      let pdfBuffer = null;
      let sendRes;
      try {
        pdfBuffer = await loadDeliveryPdfBuffer(doc);
        sendRes = await whatsappProvider.sendDocument({
          account: accountState,
          toMobile: mobile,
          filename: doc.filename,
          relativePath: doc.relative_path,
          pdfBuffer,
        });
      } catch (fetchErr) {
        sendRes = {
          ok: false,
          status: 'failed',
          error: fetchErr?.message || 'Could not load PDF file from storage.',
        };
      } finally {
        pdfBuffer = null;
      }

      const deliveryStatus = sendRes.ok ? 'sent' : 'failed';
      const sentTimestamp = sendRes.ok ? new Date() : null;

      await withTransaction(async (tx) => {
        const msgIns = await tx.query(
          `INSERT INTO messages (client_id, whatsapp_account_id, campaign_id, contact_id, provider_message_id, direction, content, status, error_message, sent_at)
           VALUES ($1, $2, $3, $4, $5, 'outbound', $6, $7, $8, $9)
           RETURNING id`,
          [
            tenantId,
            accountState.id,
            pdfCampaignId,
            resolvedContactId,
            sendRes.providerMessageId || null,
            `PDF Document: ${doc.filename}`,
            deliveryStatus,
            sendRes.error || null,
            sentTimestamp,
          ]
        );

        if (pdfCampaignId) {
          await tx.query(
            `INSERT INTO campaign_recipients (client_id, campaign_id, contact_id, mobile_number, rendered_message, status, sent_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (client_id, campaign_id, contact_id)
             DO UPDATE SET status = EXCLUDED.status, sent_at = EXCLUDED.sent_at, updated_at = NOW()`,
            [tenantId, pdfCampaignId, resolvedContactId, mobile, `PDF Document: ${doc.filename}`, deliveryStatus, sentTimestamp]
          );
        }

        await tx.query(
          `INSERT INTO document_delivery (client_id, generated_document_id, contact_id, whatsapp_account_id, recipient_mobile, message_id, status, attempts, error_message, sent_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9)
           ON CONFLICT (client_id, generated_document_id, contact_id)
           DO UPDATE SET status = EXCLUDED.status,
                         attempts = document_delivery.attempts + 1,
                         message_id = EXCLUDED.message_id,
                         error_message = EXCLUDED.error_message,
                         sent_at = EXCLUDED.sent_at,
                         updated_at = NOW()`,
          [
            tenantId,
            doc.document_id,
            resolvedContactId,
            accountState.id,
            mobile,
            msgIns.rows[0].id,
            deliveryStatus,
            sendRes.error || null,
            sentTimestamp,
          ]
        );

        if (sendRes.ok) {
          await tx.query(
            `UPDATE whatsapp_accounts SET messages_sent_today = messages_sent_today + 1, last_activity_at = NOW() WHERE id = $1`,
            [accountState.id]
          );
        }
      });

      if (sendRes.ok) {
        accountState.messages_sent_today += 1;
        sent += 1;
      } else {
        failed += 1;
        if (PAUSE_ERROR_CODES.has(sendRes.errorCode)) {
          stoppedReason = sendRes.error || 'WhatsApp sender disconnected or daily cap reached.';
          break;
        }
      }
    } catch (docErr) {
      failed += 1;
      console.error(`[PdfDeliver] document ${doc.document_id} failed:`, docErr?.message || docErr);
      // Best-effort: record the failure so retry/report can see it.
      // document_delivery.contact_id/recipient_mobile are NOT NULL, so only
      // insert when the doc already has a linked contact and we have a mobile.
      if (doc.contact_id && mobile) try {
        await query(
          `INSERT INTO document_delivery (client_id, generated_document_id, contact_id, whatsapp_account_id, recipient_mobile, status, attempts, error_message)
           VALUES ($1, $2, $3, $4, $5, 'failed', 1, $6)
           ON CONFLICT (client_id, generated_document_id, contact_id)
           DO UPDATE SET status = 'failed',
                         attempts = document_delivery.attempts + 1,
                         error_message = EXCLUDED.error_message,
                         updated_at = NOW()`,
          [
            tenantId,
            doc.document_id,
            Number(doc.contact_id),
            accountState.id,
            mobile,
            String(docErr?.message || docErr).slice(0, 500),
          ]
        );
      } catch {
        // ignore secondary failure — original error already logged
      }
    }

    const now = Date.now();
    if (now - lastEmitAt >= emitIntervalMs || i === targetDocs.length - 1) {
      lastEmitAt = now;
      if (pdfCampaignId) {
    const finalCampStatus = stoppedReason
      ? 'paused'
      : sent === 0 && failed > 0
        ? 'failed'
        : 'completed';
    await query(
      `UPDATE campaigns
       SET status = $2,
           sent_count = $3,
           failed_count = $4,
           failure_reason = $5,
           completed_at = CASE WHEN $6::boolean THEN NOW() ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $1`,
      [pdfCampaignId, finalCampStatus, sent, failed, stoppedReason || null, finalCampStatus === 'completed']
    ).catch(() => {});
    await emitToClient(tenantId, 'campaign:completed', {
      campaignId: pdfCampaignId,
      status: finalCampStatus,
      sentCount: sent,
      failedCount: failed,
    }).catch(() => {});
  }

  await emitToClient(tenantId, 'pdf:delivery:progress', {
        jobId,
        sent,
        failed,
        skipped,
        total,
        status: 'processing',
      });
    }

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  if (pdfCampaignId) {
    const finalCampStatus = stoppedReason
      ? 'paused'
      : sent === 0 && failed > 0
        ? 'failed'
        : 'completed';
    await query(
      `UPDATE campaigns
       SET status = $2,
           sent_count = $3,
           failed_count = $4,
           failure_reason = $5,
           completed_at = CASE WHEN $6::boolean THEN NOW() ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $1`,
      [pdfCampaignId, finalCampStatus, sent, failed, stoppedReason || null, finalCampStatus === 'completed']
    ).catch(() => {});
    await emitToClient(tenantId, 'campaign:completed', {
      campaignId: pdfCampaignId,
      status: finalCampStatus,
      sentCount: sent,
      failedCount: failed,
    }).catch(() => {});
  }

  await emitToClient(tenantId, 'pdf:delivery:progress', {
    jobId,
    sent,
    failed,
    skipped,
    total,
    status: stoppedReason ? 'paused' : 'completed',
    ...(stoppedReason ? { failureReason: stoppedReason } : {}),
  });

  await recordAuditLog({
    clientId: tenantId,
    actorType,
    actorId,
    action: 'PDF_DELIVERY_SENT',
    entityType: 'pdf_generation_job',
    entityId: jobId,
    metadata: { sent, failed, skipped },
  });

  return { jobId, sent, failed, skipped };
}

/**
 * Retries only FAILED document_delivery rows for a generation job.
 * Runs in the background worker (or in-process fallback) — never in-request.
 */
export async function processPdfDeliveryRetry({ tenantId, actorType = 'system', actorId = null, jobId }) {
  const failedRows = await query(
    `SELECT dd.id AS delivery_id, dd.generated_document_id, dd.contact_id, dd.whatsapp_account_id, dd.recipient_mobile,
            fs.original_filename AS filename, fs.relative_path, fs.storage_provider,
            wa.status AS wa_status, wa.daily_cap, wa.client_id AS wa_client_id,
            CASE WHEN wa.last_activity_at IS NOT NULL AND wa.last_activity_at::date < CURRENT_DATE THEN 0 ELSE wa.messages_sent_today END AS messages_sent_today
     FROM document_delivery dd
     JOIN generated_documents gd ON gd.id = dd.generated_document_id
     JOIN file_storage fs ON fs.id = gd.file_storage_id
     JOIN whatsapp_accounts wa ON wa.id = dd.whatsapp_account_id
     WHERE gd.pdf_generation_job_id = $1 AND dd.client_id = $2 AND dd.status = 'failed'`,
    [jobId, tenantId]
  );

  if (failedRows.rowCount === 0) {
    return { jobId, retriedSent: 0 };
  }

  let retriedSent = 0;
  let retryStoppedReason = null;
  const sentByAccount = new Map();
  const delayMs = process.env.NODE_ENV === 'test' ? 0 : Number(process.env.PDF_DELIVER_DELAY_MS ?? 150);
  const total = failedRows.rows.length;

  if (pdfCampaignId) {
    const finalCampStatus = stoppedReason
      ? 'paused'
      : sent === 0 && failed > 0
        ? 'failed'
        : 'completed';
    await query(
      `UPDATE campaigns
       SET status = $2,
           sent_count = $3,
           failed_count = $4,
           failure_reason = $5,
           completed_at = CASE WHEN $6::boolean THEN NOW() ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $1`,
      [pdfCampaignId, finalCampStatus, sent, failed, stoppedReason || null, finalCampStatus === 'completed']
    ).catch(() => {});
    await emitToClient(tenantId, 'campaign:completed', {
      campaignId: pdfCampaignId,
      status: finalCampStatus,
      sentCount: sent,
      failedCount: failed,
    }).catch(() => {});
  }

  await emitToClient(tenantId, 'pdf:delivery:progress', {
    jobId,
    sent: 0,
    failed: 0,
    skipped: 0,
    total,
    status: 'retrying',
  });

  for (let i = 0; i < failedRows.rows.length; i += 1) {
    const row = failedRows.rows[i];
    const currentSent = sentByAccount.has(row.whatsapp_account_id)
      ? sentByAccount.get(row.whatsapp_account_id)
      : row.messages_sent_today;

    let resSend;
    try {
      const pdfBuffer = await loadDeliveryPdfBuffer(row);
      resSend = await whatsappProvider.sendDocument({
        account: {
          id: row.whatsapp_account_id,
          client_id: row.wa_client_id ?? null,
          status: row.wa_status,
          daily_cap: row.daily_cap,
          messages_sent_today: currentSent,
        },
        toMobile: row.recipient_mobile,
        filename: row.filename,
        relativePath: row.relative_path,
        pdfBuffer,
      });
    } catch (fetchErr) {
      resSend = {
        ok: false,
        status: 'failed',
        error: fetchErr?.message || 'Could not load PDF file from storage.',
      };
    }

    if (resSend.ok) {
      retriedSent += 1;
      sentByAccount.set(row.whatsapp_account_id, currentSent + 1);
      await withTransaction(async (tx) => {
        const msgIns = await tx.query(
          `INSERT INTO messages (client_id, whatsapp_account_id, contact_id, provider_message_id, direction, content, status, sent_at)
           VALUES ($1, $2, $3, $4, 'outbound', $5, 'sent', NOW()) RETURNING id`,
          [tenantId, row.whatsapp_account_id, row.contact_id, resSend.providerMessageId || null, `PDF Document: ${row.filename}`]
        );
        await tx.query(
          `UPDATE document_delivery
           SET status = 'sent', attempts = attempts + 1, message_id = $1, error_message = NULL, sent_at = NOW(), updated_at = NOW()
           WHERE id = $2 AND client_id = $3`,
          [msgIns.rows[0].id, row.delivery_id, tenantId]
        );
        await tx.query(
          `UPDATE whatsapp_accounts
           SET messages_sent_today = CASE
                 WHEN last_activity_at IS NOT NULL AND last_activity_at::date < CURRENT_DATE THEN 1
                 ELSE messages_sent_today + 1
               END,
               last_activity_at = NOW()
           WHERE id = $1`,
          [row.whatsapp_account_id]
        );
      });
    } else {
      await query(
        `UPDATE document_delivery SET attempts = attempts + 1, error_message = $1, updated_at = NOW() WHERE id = $2 AND client_id = $3`,
        [resSend.error || 'Retry failed', row.delivery_id, tenantId]
      );
      if (PAUSE_ERROR_CODES.has(resSend.errorCode)) {
        retryStoppedReason = resSend.error || 'WhatsApp sender disconnected or daily cap reached.';
        break;
      }
    }

    if ((i + 1) % 10 === 0 || i === failedRows.rows.length - 1) {
      if (pdfCampaignId) {
    const finalCampStatus = stoppedReason
      ? 'paused'
      : sent === 0 && failed > 0
        ? 'failed'
        : 'completed';
    await query(
      `UPDATE campaigns
       SET status = $2,
           sent_count = $3,
           failed_count = $4,
           failure_reason = $5,
           completed_at = CASE WHEN $6::boolean THEN NOW() ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $1`,
      [pdfCampaignId, finalCampStatus, sent, failed, stoppedReason || null, finalCampStatus === 'completed']
    ).catch(() => {});
    await emitToClient(tenantId, 'campaign:completed', {
      campaignId: pdfCampaignId,
      status: finalCampStatus,
      sentCount: sent,
      failedCount: failed,
    }).catch(() => {});
  }

  await emitToClient(tenantId, 'pdf:delivery:progress', {
        jobId,
        sent: retriedSent,
        failed: total - retriedSent,
        skipped: 0,
        total,
        status: 'retrying',
      });
    }
    if (delayMs > 0 && i < failedRows.rows.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  if (pdfCampaignId) {
    const finalCampStatus = stoppedReason
      ? 'paused'
      : sent === 0 && failed > 0
        ? 'failed'
        : 'completed';
    await query(
      `UPDATE campaigns
       SET status = $2,
           sent_count = $3,
           failed_count = $4,
           failure_reason = $5,
           completed_at = CASE WHEN $6::boolean THEN NOW() ELSE completed_at END,
           updated_at = NOW()
       WHERE id = $1`,
      [pdfCampaignId, finalCampStatus, sent, failed, stoppedReason || null, finalCampStatus === 'completed']
    ).catch(() => {});
    await emitToClient(tenantId, 'campaign:completed', {
      campaignId: pdfCampaignId,
      status: finalCampStatus,
      sentCount: sent,
      failedCount: failed,
    }).catch(() => {});
  }

  await emitToClient(tenantId, 'pdf:delivery:progress', {
    jobId,
    sent: retriedSent,
    failed: total - retriedSent,
    skipped: 0,
    total,
    status: retryStoppedReason ? 'paused' : 'completed',
    ...(retryStoppedReason ? { failureReason: retryStoppedReason } : {}),
  });

  await recordAuditLog({
    clientId: tenantId,
    actorType,
    actorId,
    action: 'PDF_DELIVERY_RETRIED',
    entityType: 'pdf_generation_job',
    entityId: jobId,
    metadata: { retriedSent, total },
  });

  return { jobId, retriedSent };
}
