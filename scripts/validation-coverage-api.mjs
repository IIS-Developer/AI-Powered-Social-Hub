import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function walkExpressStack(stack, prefix = '', out = []) {
  for (const layer of stack || []) {
    if (layer.route) {
      const routePath = (prefix + (layer.route.path === '/' ? '' : layer.route.path)) || '/';
      const methods = Object.keys(layer.route.methods || {})
        .filter((m) => layer.route.methods[m])
        .map((m) => m.toUpperCase());
      const handlers = (layer.route.stack || []).map((s) => s.handle);
      const validationMeta = handlers.map((h) => h?.__validationMeta).find(Boolean) || null;
      const fileMeta = handlers.map((h) => h?.__fileValidationMeta).find(Boolean) || null;
      for (const method of methods) {
        out.push({
          method,
          path: routePath,
          validationMeta,
          fileMeta,
        });
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      const match = layer.regexp?.source
        ?.replace('\\/?(?=\\/|$)', '')
        ?.replace(/\\\//g, '/')
        ?.replace(/^\^/, '')
        ?.replace(/\$$/, '')
        ?.replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, ':param');
      const seg = match && match !== '/' ? match : '';
      walkExpressStack(layer.handle.stack, prefix + seg, out);
    }
  }
  return out;
}

function scanNonHttpInputs() {
  const socketFile = path.join(ROOT, 'apps/api/src/config/socket.js');
  const socketSrc = fs.existsSync(socketFile) ? fs.readFileSync(socketFile, 'utf8') : '';
  const socketEvents = [...socketSrc.matchAll(/socket\.on\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => ({
    event: m[1],
    validated: /safeParse|validateSocketPayload/.test(socketSrc),
  }));

  const processorFiles = [
    'apps/api/src/modules/campaigns/campaignSend.processor.js',
    'apps/api/src/modules/pdf-generation/pdfGenerate.processor.js',
    'apps/api/src/modules/pdf-delivery/pdfDeliver.processor.js',
  ];
  const processors = processorFiles.map((rel) => {
    const src = fs.existsSync(path.join(ROOT, rel)) ? fs.readFileSync(path.join(ROOT, rel), 'utf8') : '';
    return {
      file: rel,
      validated: /safeParse|validateJobPayload/.test(src),
    };
  });

  const envFile = path.join(ROOT, 'apps/api/src/config/env.js');
  const envSrc = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  const envValidated = /envSchema|validateEnv|safeParse/.test(envSrc);

  const appFile = path.join(ROOT, 'apps/api/src/app.js');
  const appSrc = fs.existsSync(appFile) ? fs.readFileSync(appFile, 'utf8') : '';
  const internalBridgeValidated = /internalWhatsappSchema|validate\(/.test(appSrc);

  return { socketEvents, processors, envValidated, internalBridgeValidated };
}

export async function collectApiCoverage() {
  process.env.NODE_ENV = process.env.NODE_ENV || 'test';
  const { createApp } = await import('../apps/api/src/app.js');
  const app = createApp();
  const rawRoutes = walkExpressStack(app._router?.stack || app.router?.stack || []);

  // Deduplicate by method + path
  const seen = new Set();
  const routes = [];
  for (const r of rawRoutes) {
    if (r.path === '/' || r.path.startsWith('/api-docs')) continue;
    const key = `${r.method} ${r.path}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const hasParams = r.path.includes(':');
    const meta = r.validationMeta;
    const declared = Boolean(meta);
    const noInput = Boolean(meta?.noInput);
    const paramsOk = !hasParams || noInput || Boolean(meta?.params);
    const queryOk = noInput || Boolean(meta?.query);
    const bodyOk = ['GET', 'HEAD', 'DELETE'].includes(r.method) || noInput || Boolean(meta?.body) || Boolean(r.fileMeta);
    const covered = declared && paramsOk && (noInput || Boolean(meta?.body || meta?.query || meta?.params || meta?.headers || r.fileMeta));

    routes.push({
      method: r.method,
      path: r.path,
      declared,
      noInput,
      hasParams,
      paramsOk,
      queryOk,
      bodyOk,
      hasFiles: Boolean(r.fileMeta),
      covered,
    });
  }

  const nonHttp = scanNonHttpInputs();
  const totalRoutes = routes.length;
  const coveredRoutes = routes.filter((r) => r.covered).length;

  return {
    totalRoutes,
    coveredRoutes,
    routeCoveragePct: totalRoutes ? Math.round((coveredRoutes / totalRoutes) * 1000) / 10 : 0,
    routes,
    nonHttp,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const report = await collectApiCoverage();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`API Routes: ${report.coveredRoutes}/${report.totalRoutes} (${report.routeCoveragePct}%) covered by validate() middleware`);
    console.log(`Socket events validated: ${report.nonHttp.socketEvents.filter((s) => s.validated).length}/${report.nonHttp.socketEvents.length}`);
    console.log(`BullMQ processors validated: ${report.nonHttp.processors.filter((p) => p.validated).length}/${report.nonHttp.processors.length}`);
    console.log(`Env validated at boot: ${report.nonHttp.envValidated}`);
    console.log(`Internal bridge validated: ${report.nonHttp.internalBridgeValidated}`);
  }
}
