import http from 'node:http';
import { createApp } from './app.js';
import { pool } from './config/db.js';
import { env } from './config/env.js';
import { closeSocketServer, initSocketServer } from './config/socket.js';
import { closeAllQueues } from './queues/queueFactory.js';
import { markSocketOwnerProcess, whatsappProvider } from './modules/whatsapp/whatsappProvider.adapter.js';
import { recordErrorLog } from './services/errorLog.service.js';

markSocketOwnerProcess();

const app = createApp();
const httpServer = http.createServer(app);
initSocketServer(httpServer);

const server = httpServer.listen(env.port, () => {
  console.log(`[API] AI Powered Social Hub API listening on http://localhost:${env.port}`);
  console.log(`[API] Swagger UI available at http://localhost:${env.port}/api-docs`);
  whatsappProvider.markStaleDisconnectedOnBoot().catch(() => {});
});

let shuttingDown = false;

async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: 'info', scope: 'api_shutdown', signal }));

  const forceTimer = setTimeout(() => {
    process.exit(exitCode || 1);
  }, 10_000);
  if (typeof forceTimer.unref === 'function') forceTimer.unref();

  try {
    await closeSocketServer();
  } catch {}

  await new Promise((resolve) => {
    server.close(() => resolve());
  });

  await closeAllQueues().catch(() => {});
  await pool.end().catch(() => {});
  clearTimeout(forceTimer);
  process.exit(exitCode);
}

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
  shutdown('unhandledRejection', 1);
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
  shutdown('uncaughtException', 1);
});
