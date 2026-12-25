import { pool } from '../config/db.js';
import { closeSocketServer } from '../config/socket.js';
import { closeAllQueues, createBullWorker, QUEUE_NAMES } from '../queues/queueFactory.js';
import { recordErrorLog } from '../services/errorLog.service.js';
import { processCampaignSend } from '../modules/campaigns/campaignSend.processor.js';
import { processBulkPdfGeneration } from '../modules/pdf-generation/pdfGenerate.processor.js';
import { processPdfDelivery, processPdfDeliveryRetry } from '../modules/pdf-delivery/pdfDeliver.processor.js';

const workers = [];

function logWorkerEvent(level, queueName, job, err = null) {
  console.error(
    JSON.stringify({
      level,
      scope: 'bullmq_worker',
      queue: queueName,
      jobId: job?.id ? String(job.id) : null,
      attemptsMade: job?.attemptsMade ?? 0,
      clientId: job?.data?.tenantId ?? null,
      errorCode: err?.code || null,
      errorClass: err?.name || null,
    })
  );
  if (level === 'error') {
    recordErrorLog({
      errorName: err?.name || 'WorkerJobError',
      errorType: 'worker',
      severity: 'error',
      message: err?.message || `Worker job failed in ${queueName}`,
      stackTrace: err?.stack || null,
      sourcePath: `worker:${queueName}`,
      clientId: job?.data?.tenantId || job?.data?.clientId || null,
      metadata: { queue: queueName, jobId: job?.id ? String(job.id) : null, attemptsMade: job?.attemptsMade ?? 0 },
    }).catch(() => {});
  }
}

function attachWorkerListeners(worker, queueName) {
  worker.on('failed', (job, err) => {
    logWorkerEvent('error', queueName, job, err);
  });
  worker.on('stalled', (jobId) => {
    logWorkerEvent('warn', queueName, { id: jobId, attemptsMade: 0, data: {} }, { name: 'StalledJobError', code: 'JOB_STALLED' });
  });
}

import {
  markSocketOwnerProcess,
  startWhatsappRedisRpcListener,
  stopWhatsappRedisRpcListener,
  whatsappProvider,
} from '../modules/whatsapp/whatsappProvider.adapter.js';

function startWorkers() {
  const workerOpts = {
    concurrency: 2,
    drainDelay: 30,
    stalledInterval: 300_000,
    lockDuration: 60_000,
    lockRenewTime: 30_000,
  };

  const campaignWorker = createBullWorker(
    QUEUE_NAMES.CAMPAIGN_SEND,
    async (job) => processCampaignSend(job.data),
    workerOpts
  );
  attachWorkerListeners(campaignWorker, QUEUE_NAMES.CAMPAIGN_SEND);

  const pdfGenWorker = createBullWorker(
    QUEUE_NAMES.PDF_GENERATE,
    async (job) => processBulkPdfGeneration(job.data),
    workerOpts
  );
  attachWorkerListeners(pdfGenWorker, QUEUE_NAMES.PDF_GENERATE);

  const pdfDeliverWorker = createBullWorker(
    QUEUE_NAMES.PDF_DELIVER,
    async (job) =>
      job.name?.startsWith('pdf-deliver-retry')
        ? processPdfDeliveryRetry(job.data)
        : processPdfDelivery(job.data),
    workerOpts
  );
  attachWorkerListeners(pdfDeliverWorker, QUEUE_NAMES.PDF_DELIVER);

  workers.push(campaignWorker, pdfGenWorker, pdfDeliverWorker);
  console.log('[Workers] BullMQ workers listening on queues:', Object.values(QUEUE_NAMES).join(', '));

  if (process.env.WHATSAPP_SOCKET_OWNER === 'worker' || process.env.VERCEL === '1') {
    markSocketOwnerProcess();
    whatsappProvider.restoreConnectedSessions().catch((err) => {
      console.error('[Workers] WhatsApp session restore failed:', err?.message || err);
    });
    startWhatsappRedisRpcListener().catch((err) => {
      console.error('[Workers] WhatsApp Redis RPC listener failed:', err?.message || err);
    });
    process.once('SIGTERM', () => {
      stopWhatsappRedisRpcListener().catch(() => {});
    });
    process.once('SIGINT', () => {
      stopWhatsappRedisRpcListener().catch(() => {});
    });
  }
}

let shuttingDown = false;

async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: 'info', scope: 'workers_shutdown', signal }));
  await Promise.all(workers.map((w) => w.close().catch(() => {})));
  await closeAllQueues();
  await closeSocketServer();
  await pool.end().catch(() => {});
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));

process.on('unhandledRejection', (reason) => {
  console.error(
    JSON.stringify({
      level: 'error',
      scope: 'workers_unhandledRejection',
      name: reason?.name || 'Error',
      code: reason?.code || null,
      message: reason?.message || String(reason),
    })
  );
  shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (err) => {
  console.error(
    JSON.stringify({
      level: 'error',
      scope: 'workers_uncaughtException',
      name: err?.name || 'Error',
      code: err?.code || null,
      message: err?.message || String(err),
    })
  );
  shutdown('uncaughtException', 1);
});

startWorkers();
