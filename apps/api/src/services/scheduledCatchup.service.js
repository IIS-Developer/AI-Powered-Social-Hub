import { query } from '../config/db.js';
import { enqueueJob, QUEUE_NAMES } from '../queues/queueFactory.js';
import { processCampaignSend } from '../modules/campaigns/campaignSend.processor.js';
import { processPdfDelivery } from '../modules/pdf-delivery/pdfDeliver.processor.js';

const COOLDOWN_MS = 10_000;
let lastCheckedAt = 0;
let inFlight = null;

/**
 * Atomically claims and enqueues any scheduled campaigns or PDF deliveries whose
 * `scheduled_at <= NOW()`. Throttled with a 30s cooldown so frequent requests
 * never spam PostgreSQL or Fluid Active CPU.
 */
export async function runDueScheduledCatchup({ maxBatch = 10, force = false } = {}) {
  if (process.env.NODE_ENV === 'test') return { campaigns: 0, pdfBatches: 0 };

  const now = Date.now();
  if (inFlight) return inFlight;
  if (!force && now - lastCheckedAt < COOLDOWN_MS) return { campaigns: 0, pdfBatches: 0 };

  lastCheckedAt = now;
  inFlight = (async () => {
    let campaignsStarted = 0;
    let pdfBatchesStarted = 0;

    try {
      const dueCampaigns = await query(
        `UPDATE campaigns
         SET status = 'processing',
             started_at = COALESCE(started_at, NOW()),
             updated_at = NOW()
         WHERE id IN (
           SELECT id FROM campaigns
           WHERE status = 'scheduled'
             AND scheduled_at IS NOT NULL
             AND scheduled_at <= NOW()
           ORDER BY scheduled_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         RETURNING id, client_id`,
        [maxBatch]
      );

      for (const row of dueCampaigns.rows || []) {
        const jobPayload = { campId: Number(row.id), tenantId: Number(row.client_id) };
        if (process.env.VERCEL) {
          await processCampaignSend(jobPayload).catch(async (err) => {
            console.error(`[ScheduledCatchup] campaign ${row.id} failed:`, err?.message || err);
            await query(
              `UPDATE campaigns SET status = 'paused', failure_reason = $3, updated_at = NOW() WHERE id = $1 AND client_id = $2 AND status = 'processing'`,
              [Number(row.id), Number(row.client_id), String(err?.message || 'Scheduled send failed.').slice(0, 500)]
            ).catch(() => {});
          });
        } else {
          await enqueueJob({
            queueName: QUEUE_NAMES.CAMPAIGN_SEND,
            jobName: `campaign-catchup-${row.id}`,
            payload: jobPayload,
            fallbackRunner: processCampaignSend,
          }).catch(() => {});
        }
        campaignsStarted += 1;
      }
    } catch {
      // ignore if table/migration unavailable
    }

    try {
      const dueDeliveries = await query(
        `WITH claimed AS (
           UPDATE document_delivery dd
           SET status = 'pending', updated_at = NOW()
           WHERE dd.id IN (
             SELECT id FROM document_delivery
             WHERE status = 'scheduled'
               AND scheduled_at IS NOT NULL
               AND scheduled_at <= NOW()
             ORDER BY scheduled_at ASC
             LIMIT $1
             FOR UPDATE SKIP LOCKED
           )
           RETURNING dd.id, dd.client_id, dd.generated_document_id, dd.whatsapp_account_id
         )
         SELECT c.client_id, c.whatsapp_account_id, gd.pdf_generation_job_id AS job_id,
                ARRAY_AGG(c.generated_document_id) AS document_ids
         FROM claimed c
         JOIN generated_documents gd ON gd.id = c.generated_document_id
         GROUP BY c.client_id, c.whatsapp_account_id, gd.pdf_generation_job_id`,
        [maxBatch * 25]
      );

      for (const batch of dueDeliveries.rows || []) {
        const pdfPayload = {
          tenantId: Number(batch.client_id),
          jobId: Number(batch.job_id),
          whatsappAccountId: Number(batch.whatsapp_account_id),
          documentIds: Array.isArray(batch.document_ids) ? batch.document_ids.map(Number) : null,
        };
        if (process.env.VERCEL) {
          await processPdfDelivery(pdfPayload).catch(() => {});
        } else {
          await enqueueJob({
            queueName: QUEUE_NAMES.PDF_DELIVER,
            jobName: `pdf-catchup-${batch.job_id}-${Date.now()}`,
            payload: pdfPayload,
            fallbackRunner: processPdfDelivery,
          }).catch(() => {});
        }
        pdfBatchesStarted += 1;
      }
    } catch {
      // ignore
    }

    return { campaigns: campaignsStarted, pdfBatches: pdfBatchesStarted };
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}

export function triggerDueScheduledCatchup() {
  void runDueScheduledCatchup().catch(() => {});
}
