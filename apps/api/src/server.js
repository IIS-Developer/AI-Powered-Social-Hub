import http from 'node:http';
import { createApp } from './app.js';
import { pool } from './config/db.js';
import { env } from './config/env.js';
import { closeSocketServer, initSocketServer } from './config/socket.js';
import { closeAllQueues, createBullWorker, QUEUE_NAMES } from './queues/queueFactory.js';
import { markSocketOwnerProcess, whatsappProvider } from './modules/whatsapp/whatsappProvider.adapter.js';
import { processCampaignSend } from './modules/campaigns/campaignSend.processor.js';
import { processBulkPdfGeneration } from './modules/pdf-generation/pdfGenerate.processor.js';
import { processPdfDelivery, processPdfDeliveryRetry } from './modules/pdf-delivery/pdfDeliver.processor.js';
import { recordErrorLog } from './services/errorLog.service.js';
import { triggerDueScheduledCatchup } from './services/scheduledCatchup.service.js';

if (process.env.WHATSAPP_SOCKET_OWNER !== 'worker') {
  markSocketOwnerProcess();
}

const isVercelRuntime = Boolean(process.env.VERCEL);

const embeddedWorkers = [];
let bootInitialized = false;

function startEmbeddedBullWorkers() {
  if (process.env.NODE_ENV === 'test') return;
  if (process.env.EMBED_WORKERS === 'false') return;
  // On Vercel Fluid Compute, skip continuous BullMQ Redis polling loops (saves Upstash quota & Fluid CPU);
  // immediate jobs run in-process and scheduled jobs run via PostgreSQL scheduledCatchup.
  const shouldEmbed = process.env.EMBED_WORKERS === 'true' || process.env.RENDER === 'true';
  if (!shouldEmbed) return;
  const opts = { concurrency: 1, drainDelay: 30, stalledInterval: 300_000, lockDuration: 60_000, lockRenewTime: 30_000 };
  embeddedWorkers.push(
    createBullWorker(QUEUE_NAMES.CAMPAIGN_SEND, async (job) => processCampaignSend(job.data), opts),
    createBullWorker(QUEUE_NAMES.PDF_GENERATE, async (job) => processBulkPdfGeneration(job.data), opts),
    createBullWorker(
      QUEUE_NAMES.PDF_DELIVER,
      async (job) => (job.name?.startsWith('pdf-deliver-retry') ? processPdfDeliveryRetry(job.data) : processPdfDelivery(job.data)),
      opts
    )
  );
  console.log('[API] Embedded BullMQ workers active:', Object.values(QUEUE_NAMES).join(', '));
}

function initRuntimeOnce() {
  if (bootInitialized) return;
  bootInitialized = true;
  if (!isVercelRuntime && process.env.WHATSAPP_SOCKET_OWNER !== 'worker') {
    whatsappProvider.markStaleDisconnectedOnBoot().catch(() => {});
  }
  startEmbeddedBullWorkers();
  triggerDueScheduledCatchup();
}

const app = createApp();
const httpServer = http.createServer(app);
initSocketServer(httpServer);

let server = null;
if (isVercelRuntime) {
  initRuntimeOnce();
} else {
  server = httpServer.listen(env.port, () => {
    console.log(`[API] AI Powered Social Hub API listening on http://localhost:${env.port}`);
    console.log(`[API] Swagger UI available at http://localhost:${env.port}/api-docs`);
    initRuntimeOnce();
  });
}

let shuttingDown = false;

async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: 'info', scope: 'api_shutdown', signal }));

  const forceTimer = setTimeout(() => {
    if (!isVercelRuntime) {
      process.exit(exitCode || 1);
    }
  }, 10_000);
  if (typeof forceTimer.unref === 'function') forceTimer.unref();

  try {
    await closeSocketServer();
  } catch {}

  if (server) {
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
  }

  await Promise.all(embeddedWorkers.map((w) => w.close().catch(() => {})));
  await closeAllQueues().catch(() => {});
  await pool.end().catch(() => {});
  clearTimeout(forceTimer);
  if (!isVercelRuntime) {
    process.exit(exitCode);
  }
}

export { app, httpServer };
export default httpServer;

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));

process.on('unhandledRejection', (reason) => {
  console.error(
    JSON.stringify({
      level: 'error',
      scope: 'unhandledRejection',
      name: reason?.name || 'Error',
      code: reason?.code || null,
      message: reason?.message || String(reason),
    })
  );
  recordErrorLog({
    errorName: reason?.name || 'UnhandledRejection',
    errorType: 'backend',
    severity: 'critical',
    message: reason?.message || String(reason),
    stackTrace: reason?.stack || null,
  }).catch(() => {});
  if (!isVercelRuntime) {
    shutdown('unhandledRejection', 1);
  }
});

process.on('uncaughtException', (err) => {
  console.error(
    JSON.stringify({
      level: 'error',
      scope: 'uncaughtException',
      name: err?.name || 'Error',
      code: err?.code || null,
      message: err?.message || String(err),
    })
  );
  recordErrorLog({
    errorName: err?.name || 'UncaughtException',
    errorType: 'backend',
    severity: 'critical',
    message: err?.message || 'Uncaught exception',
    stackTrace: err?.stack || null,
  }).catch(() => {});
  if (!isVercelRuntime) {
    shutdown('uncaughtException', 1);
  }
});
