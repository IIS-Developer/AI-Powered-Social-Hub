import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import IORedis from 'ioredis';
import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { query, withTransaction } from '../../config/db.js';
import { env } from '../../config/env.js';
import { emitToClient } from '../../config/socket.js';
import { flushPendingPasswordResetsForClient } from '../auth/passwordReset.service.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { recordErrorLog } from '../../services/errorLog.service.js';
import { extractPhoneFromWaJid, maskPhoneForDisplay, phonesMatch } from '../../utils/phone.js';

const silentLogger = pino({ level: 'silent' });
const globalWa = (globalThis.__socialHubWhatsappState ??= {
  activeSockets: new Map(),
  initializing: new Map(),
  tempOutcomes: new Map(),
});
const activeSockets = globalWa.activeSockets;
const initializingAccounts = globalWa.initializing;
const tempOutcomes = (globalWa.tempOutcomes ??= new Map());
const TEMP_OUTCOME_TTL_MS = 120_000;
const MAX_QR_ATTEMPTS = Number(process.env.WHATSAPP_MAX_QR_ATTEMPTS || 4);
const WA_RPC_REQ_KEY = 'whatsapp:rpc:req';
const WA_RPC_RESP_CHANNEL = 'whatsapp:rpc:resp';
const WA_WORKER_ALIVE_KEY = 'whatsapp:worker:alive';
let socketOwnerProcess = false;

let rpcCmdClient = null;
let rpcSubClient = null;
let rpcSubReady = null;
const pendingRpcRequests = new Map();
let rpcWorkerRunning = false;
let rpcWorkerBlockingClient = null;
let rpcWorkerPubClient = null;
let rpcWorkerHeartbeatTimer = null;

function isRemoteWorkerSocketMode() {
  return (
    env.nodeEnv !== 'test' &&
    !socketOwnerProcess &&
    process.env.WHATSAPP_SOCKET_OWNER === 'worker'
  );
}

async function ensureRpcClients() {
  if (!env.redisUrl) return null;
  const isTls = String(env.redisUrl).startsWith('rediss://');
  const commonOpts = {
    maxRetriesPerRequest: 2,
    enableReadyCheck: false,
    keepAlive: 10_000,
    connectTimeout: 10_000,
    ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
    retryStrategy: (times) => Math.min(times * 500, 5_000),
  };
  if (!rpcCmdClient) {
    rpcCmdClient = new IORedis(env.redisUrl, commonOpts);
    rpcCmdClient.on('error', () => {});
  }
  if (!rpcSubClient) {
    rpcSubClient = new IORedis(env.redisUrl, commonOpts);
    rpcSubClient.on('error', () => {});
    rpcSubClient.on('message', (channel, raw) => {
      if (channel !== WA_RPC_RESP_CHANNEL) return;
      try {
        const msg = JSON.parse(raw);
        const pending = pendingRpcRequests.get(msg.reqId);
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingRpcRequests.delete(msg.reqId);
        if (msg.ok) pending.resolve(msg.data);
        else pending.reject(new Error(msg.error || 'WhatsApp worker RPC failed'));
      } catch {
        // ignore malformed rpc message
      }
    });
    rpcSubReady = rpcSubClient.subscribe(WA_RPC_RESP_CHANNEL).catch(() => {});
  }
  if (rpcSubReady) await rpcSubReady;
  return rpcCmdClient;
}

async function callWhatsappWorkerRpc(action, payload, timeoutMs = 18_000) {
  const client = await ensureRpcClients();
  if (!client) return null;

  const alive = await client.get(WA_WORKER_ALIVE_KEY).catch(() => null);
  if (!alive) return null;

  const reqId = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingRpcRequests.delete(reqId);
      resolve(null);
    }, timeoutMs);

    pendingRpcRequests.set(reqId, {
      timer,
      resolve: (data) => resolve(data),
      reject: () => resolve(null),
    });

    client.rpush(WA_RPC_REQ_KEY, JSON.stringify({ reqId, action, payload })).catch(() => {
      clearTimeout(timer);
      pendingRpcRequests.delete(reqId);
      resolve(null);
    });
  });
}

export async function startWhatsappRedisRpcListener() {
  if (rpcWorkerRunning || env.nodeEnv === 'test' || !env.redisUrl) return;
  rpcWorkerRunning = true;
  const isTls = String(env.redisUrl).startsWith('rediss://');
  const tlsOpt = isTls ? { tls: { rejectUnauthorized: false } } : {};
  rpcWorkerBlockingClient = new IORedis(env.redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    keepAlive: 10_000,
    connectTimeout: 10_000,
    retryStrategy: (times) => Math.min(times * 500, 5_000),
    ...tlsOpt,
  });
  rpcWorkerPubClient = new IORedis(env.redisUrl, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: false,
    keepAlive: 10_000,
    connectTimeout: 10_000,
    retryStrategy: (times) => Math.min(times * 500, 5_000),
    ...tlsOpt,
  });
  rpcWorkerBlockingClient.on('error', () => {});
  rpcWorkerPubClient.on('error', () => {});

  const refreshHeartbeat = () => {
    rpcWorkerPubClient?.set(WA_WORKER_ALIVE_KEY, '1', 'EX', 90).catch(() => {});
  };
  refreshHeartbeat();
  rpcWorkerHeartbeatTimer = setInterval(refreshHeartbeat, 30_000);
  rpcWorkerHeartbeatTimer.unref?.();

  const loop = async () => {
    while (rpcWorkerRunning) {
      try {
        const item = await rpcWorkerBlockingClient.blpop(WA_RPC_REQ_KEY, 30);
        if (!item || !item[1]) continue;
        const { reqId, action, payload } = JSON.parse(item[1]);
        let response;
        try {
          let data = null;
          if (action === 'initConnection') data = await whatsappProvider.initConnection(payload);
          else if (action === 'disconnect') data = await whatsappProvider.disconnect(payload);
          else if (action === 'confirmConnected') data = await whatsappProvider.confirmConnected(payload);
          else if (action === 'getAccountLiveStatus') data = await whatsappProvider.getAccountLiveStatus(payload.account);
          else if (action === 'getRuntimeStatus') data = whatsappProvider.getRuntimeStatus(payload.accountId);
          else if (action === 'sendText') data = await whatsappProvider.sendText(payload);
          else if (action === 'sendDocument') data = await whatsappProvider.sendDocument(payload);
          else if (action === 'sendMedia') data = await whatsappProvider.sendMedia({
            ...payload,
            mediaBuffer: payload.mediaBase64 ? Buffer.from(payload.mediaBase64, 'base64') : null,
          });
          else if (action === 'checkNumbersOnWhatsapp') data = await whatsappProvider.checkNumbersOnWhatsapp(payload);
          response = { reqId, ok: true, data };
        } catch (err) {
          response = { reqId, ok: false, error: err?.message || 'Worker RPC error' };
        }
        await rpcWorkerPubClient.publish(WA_RPC_RESP_CHANNEL, JSON.stringify(response)).catch(() => {});
      } catch (err) {
        if (!rpcWorkerRunning) break;
        const isQuota = String(err?.message || '').includes('max requests limit exceeded');
        await new Promise((r) => setTimeout(r, isQuota ? 60_000 : 2_000));
      }
    }
  };
  loop().catch(() => {});
  console.log('[Workers] WhatsApp Redis RPC listener active.');
}

export async function stopWhatsappRedisRpcListener() {
  rpcWorkerRunning = false;
  if (rpcWorkerHeartbeatTimer) {
    clearInterval(rpcWorkerHeartbeatTimer);
    rpcWorkerHeartbeatTimer = null;
  }
  await rpcWorkerPubClient?.del(WA_WORKER_ALIVE_KEY).catch(() => {});
  await Promise.all([
    rpcWorkerBlockingClient?.quit().catch(() => rpcWorkerBlockingClient?.disconnect()),
    rpcWorkerPubClient?.quit().catch(() => rpcWorkerPubClient?.disconnect()),
  ]);
  rpcWorkerBlockingClient = null;
  rpcWorkerPubClient = null;
}

export function markSocketOwnerProcess() {
  socketOwnerProcess = true;
}

export function getInternalBridgeToken() {
  return crypto.createHmac('sha256', env.jwtAccessSecret).update('internal-wa-bridge').digest('hex');
}

async function proxyToSocketOwner(endpoint, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(`http://127.0.0.1:${env.port}/internal/whatsapp/${endpoint}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-wa-token': getInternalBridgeToken(),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const WHATSAPP_ERROR_CODES = Object.freeze({
  NOT_CONNECTED: 'WHATSAPP_NOT_CONNECTED',
  SESSION_LOGGED_OUT: 'WHATSAPP_SESSION_LOGGED_OUT',
  NOT_ON_WHATSAPP: 'NOT_ON_WHATSAPP',
  NEEDS_RECONNECT: 'WHATSAPP_NEEDS_RECONNECT',
  SEND_FAILED: 'WHATSAPP_SEND_FAILED',
  DAILY_CAP_REACHED: 'WHATSAPP_DAILY_CAP_REACHED',
});

function mapBaileysSendError(err) {
  const msg = String(err?.message || '');
  const statusCode = err?.output?.statusCode;
  if (statusCode === 401 || /logged\s*out/i.test(msg)) {
    return {
      errorCode: WHATSAPP_ERROR_CODES.SESSION_LOGGED_OUT,
      error: 'WhatsApp session was logged out from the phone. Please reconnect.',
    };
  }
  if (/bad decrypt|unsupported state|unable to authenticate|decrypt/i.test(msg)) {
    return {
      errorCode: WHATSAPP_ERROR_CODES.NEEDS_RECONNECT,
      error: 'WhatsApp session credentials need to be re-linked. Please reconnect.',
    };
  }
  if (statusCode === 515 || /stream errored|connection (closed|lost)|not connected|socket|timed?\s*out/i.test(msg)) {
    return {
      errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
      error: 'WhatsApp connection was interrupted. Reconnecting...',
    };
  }
  return {
    errorCode: WHATSAPP_ERROR_CODES.SEND_FAILED,
    error: 'WhatsApp message delivery failed. Please try again.',
  };
}

// Maps raw Baileys/socket errors to a clear user-facing message so the UI
// never shows cryptic strings like "Stream Errored" during QR pairing.
function friendlySocketError(raw) {
  const msg = String(raw || '');
  if (/stream errored|connection (closed|lost|failure)|timed?\s*out|econnreset|socket hang up|restart required/i.test(msg)) {
    return 'WhatsApp connection interrupted during pairing. Please scan the QR code again.';
  }
  return msg || 'WhatsApp connection failed. Please try again.';
}

function getEncryptionKey() {
  const raw = process.env.SESSION_ENCRYPTION_KEY || env.jwtAccessSecret;
  return crypto.createHash('sha256').update(String(raw)).digest();
}

export function encryptSessionPayload(payloadObj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const plaintext = JSON.stringify(payloadObj);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encryptedCredentials: Buffer.concat([encrypted, tag]).toString('base64'),
    encryptionIv: iv.toString('hex'),
  };
}

export function decryptSessionPayload(encryptedBase64, ivHex) {
  if (!encryptedBase64 || !ivHex) return null;
  const raw = Buffer.from(encryptedBase64, 'base64');
  const tag = raw.subarray(raw.length - 16);
  const data = raw.subarray(0, raw.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(tag);
  return JSON.parse(decipher.update(data, undefined, 'utf8') + decipher.final('utf8'));
}

function getAuthDir(clientId, accountId) {
  const scopeDir = clientId !== null && clientId !== undefined ? path.join('clients', String(clientId)) : 'platform';
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT) {
    return path.join(os.tmpdir(), '.whatsapp-session', scopeDir, 'whatsapp', `acc-${accountId}`);
  }
  return path.join(env.storageRoot, scopeDir, 'whatsapp', `acc-${accountId}`);
}


function normalizeClientId(clientId) {
  if (clientId === null || clientId === undefined || clientId === '') return null;
  const n = Number(clientId);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function normalizeWhatsappDigits(phone, explicitCountryCode = '') {
  const raw = String(phone || '').trim();
  if (!raw) return '';

  // Reject Excel error values and obvious garbage before any processing.
  if (/^#(N\/A|VALUE!|REF!|DIV\/0!|NULL!|NAME\?|NUM!|ERROR!)$/i.test(raw)) return '';

  // Handle Excel scientific notation: "9.19825E+11" -> "919825000000" (may be wrong digits).
  // Detect and reject: a true E-notation number cannot safely round-trip, so we parse it
  // as a float and work from that integer — but flag if it produces an unlikely digit count.
  let coerced = raw;
  if (/^[0-9.]+e[+\-]?[0-9]+$/i.test(raw)) {
    const parsed = parseFloat(raw);
    if (!isFinite(parsed) || parsed < 0) return '';
    coerced = Math.round(parsed).toString();
  }

  // Strip trailing ".0" that Excel sometimes appends to numeric phone cells.
  coerced = coerced.replace(/\.0+$/, '');

  const hasPlus = coerced.startsWith('+');
  // Strip all non-digit chars (spaces, dashes, parens, dots).
  let digits = coerced.replace(/\D/g, '');
  if (!digits) return '';

  // "00" international exit code -> treat as "+" prefix (e.g. 0091... -> 91...).
  if (!hasPlus && digits.startsWith('00') && digits.length > 4) {
    digits = digits.slice(2);
  }

  const cc = String(explicitCountryCode || process.env.DEFAULT_WHATSAPP_COUNTRY_CODE || '').replace(/\D/g, '');

  // Single leading "0" trunk prefix on an 11-digit number (common in India/UK/EU).
  // e.g. "09825012345" -> strip leading 0 -> "9825012345" (10 digits) -> prepend CC.
  if (!hasPlus && digits.length === 11 && digits.startsWith('0') && cc) {
    digits = digits.slice(1); // now 10 digits
  }

  // Reject values that are too short or unreasonably long (E.164 max = 15 digits after +).
  if (digits.length < 7 || digits.length > 15) return '';

  // If the original had a '+' or the digits are already >10, preserve as-is
  // (caller provided a fully-qualified international number).
  if (hasPlus || digits.length > 10) {
    return digits;
  }

  if (digits.length === 10 && cc) {
    return `${cc}${digits}`;
  }
  return digits;
}

export function toWhatsappJid(phone, explicitCountryCode = '') {
  const digits = normalizeWhatsappDigits(phone, explicitCountryCode);
  return digits ? `${digits}@s.whatsapp.net` : null;
}

function inferSenderCountryCode(account, runtime = null) {
  const sockDigits = String(runtime?.sock?.user?.id || '').split(/[:@]/)[0].replace(/\D/g, '');
  const raw = String(account?.phone_number || account?.wa_phone_number || sockDigits || '').replace(/\D/g, '');
  if (raw.length > 10 && raw.length <= 14) {
    return raw.slice(0, raw.length - 10);
  }
  return '';
}

const jidResolutionCache = new Map();
const JID_CACHE_TTL_MS = 15 * 60_000;

async function sendMessageWithTimeout(sock, jid, content, timeoutMs = 20_000) {
  let timer;
  return Promise.race([
    sock.sendMessage(jid, content),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('WhatsApp connection timed out while sending message.')), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function resolveRecipientJid(runtime, account, toMobile) {
  const fallbackCc = inferSenderCountryCode(account, runtime);
  const digits = normalizeWhatsappDigits(toMobile, fallbackCc);
  if (!digits) {
    return { ok: false, errorCode: WHATSAPP_ERROR_CODES.SEND_FAILED, error: 'Invalid recipient phone number.' };
  }
  const cached = jidResolutionCache.get(digits);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  let jid = `${digits}@s.whatsapp.net`;
  if (runtime?.sock && typeof runtime.sock.onWhatsApp === 'function') {
    try {
      let lookupTimer;
      const results = await Promise.race([
        runtime.sock.onWhatsApp(jid),
        new Promise((resolve) => {
          lookupTimer = setTimeout(() => resolve(null), 4000);
        }),
      ]).finally(() => clearTimeout(lookupTimer));
      if (Array.isArray(results)) {
        const match = results[0] || null;
        if (results.length === 0 || match?.exists === false) {
          const notFound = {
            ok: false,
            errorCode: WHATSAPP_ERROR_CODES.NOT_ON_WHATSAPP,
            error: `Number +${digits} is not registered on WhatsApp (verify country code).`,
          };
          jidResolutionCache.set(digits, { value: notFound, expiresAt: Date.now() + 60_000 });
          return notFound;
        }
        if (match?.jid) {
          jid = match.jid;
        }
      }
    } catch {
      // Proceed with normalized JID if lookup is temporarily unavailable
    }
  }
  const resolved = { ok: true, jid };
  if (jidResolutionCache.size > 2000) jidResolutionCache.clear();
  jidResolutionCache.set(digits, { value: resolved, expiresAt: Date.now() + JID_CACHE_TTL_MS });
  return resolved;
}

async function snapshotAuthDir(authDir) {
  try {
    const entries = await fs.readdir(authDir);
    const files = {};
    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const raw = await fs.readFile(path.join(authDir, name), 'utf8').catch(() => null);
      if (raw !== null) files[name] = raw;
    }
    return Object.keys(files).length > 0 ? files : null;
  } catch {
    return null;
  }
}

async function restoreAuthDirFromDb(clientId, accountId) {
  try {
    const res = await query(
      `SELECT encrypted_credentials, encryption_iv
       FROM whatsapp_sessions
       WHERE whatsapp_account_id = $1 AND client_id IS NOT DISTINCT FROM $2`,
      [Number(accountId), clientId ? Number(clientId) : null]
    );
    const row = res.rows[0];
    if (!row?.encrypted_credentials || !row?.encryption_iv) return false;
    const payload = decryptSessionPayload(row.encrypted_credentials, row.encryption_iv);
    const files = payload?.authFiles;
    if (!files || typeof files !== 'object' || !files['creds.json']) return false;

    const authDir = getAuthDir(clientId, accountId);
    await fs.mkdir(authDir, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      if (typeof content === 'string' && !name.includes('/') && !name.includes('\\')) {
        await fs.writeFile(path.join(authDir, name), content, 'utf8');
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function persistSessionState({ clientId, accountId, secretSnapshot, stateObj }) {
  const { encryptedCredentials, encryptionIv } = encryptSessionPayload({
    adapter: stateObj.mode || 'baileys',
    accountId,
    clientId,
    updatedAt: new Date().toISOString(),
    ...secretSnapshot,
  });

  await query(
    `INSERT INTO whatsapp_sessions (client_id, whatsapp_account_id, encrypted_credentials, encryption_iv, session_state)
     VALUES ($1, $2, $3, $4, $5::jsonb)
     ON CONFLICT (whatsapp_account_id) DO UPDATE SET
       encrypted_credentials = EXCLUDED.encrypted_credentials,
       encryption_iv = EXCLUDED.encryption_iv,
       session_state = EXCLUDED.session_state,
       updated_at = NOW()`,
    [clientId, accountId, encryptedCredentials, encryptionIv, JSON.stringify(stateObj)]
  );
}

const WHATSAPP_SESSION_MAX_MS = 9 * 60 * 60 * 1000;

function scheduleSessionExpiryTimer(runtime, clientId, accountId, connectedAt) {
  if (!runtime) return;
  if (runtime.expiryTimer) {
    clearTimeout(runtime.expiryTimer);
    runtime.expiryTimer = null;
  }
  const elapsed = Math.max(0, Date.now() - Number(connectedAt || Date.now()));
  const remainingMs = WHATSAPP_SESSION_MAX_MS - elapsed;
  if (remainingMs <= 0) {
    whatsappProvider.disconnect({ clientId, accountId }).catch(() => {});
    return;
  }
  runtime.expiryTimer = setTimeout(() => {
    whatsappProvider.disconnect({ clientId, accountId }).catch(() => {});
  }, remainingMs);
  if (typeof runtime.expiryTimer.unref === 'function') {
    runtime.expiryTimer.unref();
  }
}

async function closeRuntimeSocket(accountId, { logout = false } = {}) {
  const runtime = activeSockets.get(Number(accountId));
  if (!runtime) return;
  runtime.manualDisconnect = true;
  if (runtime.reconnectTimer) {
    clearTimeout(runtime.reconnectTimer);
    runtime.reconnectTimer = null;
  }
  if (runtime.expiryTimer) {
    clearTimeout(runtime.expiryTimer);
    runtime.expiryTimer = null;
  }
  if (runtime.sock) {
    try {
      if (logout && runtime.status === 'connected') {
        await Promise.race([
          runtime.sock.logout('Disconnected by tenant admin').catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
      runtime.sock.end(undefined);
    } catch {
      // ignore socket teardown error
    }
  }
  activeSockets.delete(Number(accountId));
}

async function isTestSessionMode(accountId) {
  const res = await query(
    `SELECT session_state->>'mode' AS mode FROM whatsapp_sessions WHERE whatsapp_account_id = $1`,
    [Number(accountId)]
  );
  return res.rows[0]?.mode === 'test_adapter';
}

let cachedBaileysVersion = null;
let cachedBaileysVersionAt = 0;
const BAILEYS_VERSION_TTL_MS = 60 * 60 * 1000;

async function resolveBaileysVersion() {
  if (cachedBaileysVersion && Date.now() - cachedBaileysVersionAt < BAILEYS_VERSION_TTL_MS) {
    return cachedBaileysVersion;
  }
  try {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Version check timeout')), 4000)
    );
    const result = await Promise.race([fetchLatestBaileysVersion(), timeout]);
    if (result?.version) {
      cachedBaileysVersion = result.version;
      cachedBaileysVersionAt = Date.now();
      return result.version;
    }
  } catch {
    // Fallback to Baileys default bundled protocol version if offline/blocked
  }
  return cachedBaileysVersion || undefined;
}

async function ensureLiveSocket(account) {
  const accountId = Number(account.id);
  let runtime = activeSockets.get(accountId);
  if (runtime?.sock && runtime.status === 'connected') {
    return runtime;
  }
  if (runtime && runtime.status === 'connecting') {
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      runtime = activeSockets.get(accountId);
      if (!runtime || runtime.status !== 'connecting') break;
    }
    if (runtime?.sock && runtime.status === 'connected') {
      return runtime;
    }
  }
  // client_id may be NULL for Super Admin platform connectors — getAuthDir()
  // maps that to the 'platform' auth directory, so only skip when the field
  // was never provided at all.
  if (account.client_id !== undefined && account.status === 'connected') {
    const authDir = getAuthDir(account.client_id, accountId);
    let hasCreds = false;
    try {
      await fs.access(path.join(authDir, 'creds.json'));
      hasCreds = true;
    } catch {
      hasCreds = await restoreAuthDirFromDb(account.client_id, accountId);
    }
    if (hasCreds) {
      try {
        await whatsappProvider.initConnection({
          clientId: account.client_id,
          accountId,
          label: account.label || `Account ${accountId}`,
          phoneNumber: account.phone_number,
          method: 'qr',
          clearAuth: false,
        });
        runtime = activeSockets.get(accountId);
        if (runtime && runtime.status === 'connecting') {
          for (let i = 0; i < 48; i += 1) {
            await new Promise((r) => setTimeout(r, 250));
            runtime = activeSockets.get(accountId);
            if (!runtime || runtime.status !== 'connecting') break;
          }
        }
        if (runtime?.sock && runtime.status === 'connected') return runtime;
      } catch {
        // connection restore failed
      }
    }
  }
  return null;
}

function setTempOutcome(accountId, payload) {
  const id = Number(accountId);
  if (!id) return;
  const entry = { ...payload, expiresAt: Date.now() + TEMP_OUTCOME_TTL_MS };
  tempOutcomes.set(id, entry);
  if (tempOutcomes.size > 200) {
    const now = Date.now();
    for (const [k, v] of tempOutcomes.entries()) {
      if (v.expiresAt <= now) tempOutcomes.delete(k);
    }
  }
  if (env.redisUrl && env.nodeEnv !== 'test' && !process.env.NODE_TEST_CONTEXT) {
    ensureRpcClients()
      .then((cli) => cli?.set(`whatsapp:temp_outcome:${id}`, JSON.stringify(entry), 'EX', 120))
      .catch(() => {});
  }
}

async function getTempOutcome(accountId) {
  const id = Number(accountId);
  if (!id) return null;
  const hit = tempOutcomes.get(id);
  if (hit) {
    if (hit.expiresAt > Date.now()) return hit;
    tempOutcomes.delete(id);
  }
  if (env.redisUrl && env.nodeEnv !== 'test' && !process.env.NODE_TEST_CONTEXT) {
    try {
      const cli = await ensureRpcClients();
      const raw = await cli?.get(`whatsapp:temp_outcome:${id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && (!parsed.expiresAt || parsed.expiresAt > Date.now())) {
          tempOutcomes.set(id, parsed);
          return parsed;
        }
      }
    } catch {
      // ignore redis read errors
    }
  }
  return null;
}

async function replaceAuthDir(srcDir, destDir) {
  if (!srcDir || !destDir || path.resolve(srcDir) === path.resolve(destDir)) return;
  await fs.rm(destDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
  await fs.mkdir(path.dirname(destDir), { recursive: true }).catch(() => {});
  try {
    await fs.rename(srcDir, destDir);
  } catch {
    await fs.mkdir(destDir, { recursive: true });
    await fs.cp(srcDir, destDir, { recursive: true, force: true });
    await fs.rm(srcDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
  }
}

async function cleanupTempAccount({ clientId, tempAccountId, tempAuthDir }) {
  const tempId = Number(tempAccountId);
  await fs.rm(tempAuthDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
  await query(`DELETE FROM whatsapp_sessions WHERE whatsapp_account_id = $1`, [tempId]).catch(() => {});
  const refCheck = await query(
    `SELECT
       (SELECT COUNT(*)::int FROM messages WHERE whatsapp_account_id = $1) AS msg_cnt,
       (SELECT COUNT(*)::int FROM campaigns WHERE whatsapp_account_id = $1) AS camp_cnt,
       (SELECT COUNT(*)::int FROM document_delivery WHERE whatsapp_account_id = $1) AS del_cnt`,
    [tempId]
  ).catch(() => ({ rows: [{ msg_cnt: 0, camp_cnt: 0, del_cnt: 0 }] }));
  const counts = refCheck.rows?.[0] || {};
  if ((counts.msg_cnt || 0) === 0 && (counts.camp_cnt || 0) === 0 && (counts.del_cnt || 0) === 0) {
    await query(`DELETE FROM whatsapp_account_users WHERE whatsapp_account_id = $1`, [tempId]).catch(() => {});
    await query(
      `DELETE FROM whatsapp_accounts WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
      [tempId, clientId]
    ).catch(() => {});
  } else {
    await query(
      `UPDATE whatsapp_accounts SET is_active = FALSE, status = 'disconnected', updated_at = NOW() WHERE id = $1`,
      [tempId]
    ).catch(() => {});
  }
}

export async function handleOpenWhatsappConnection({
  sock,
  state,
  runtime,
  sessionRef,
  clientId,
  tempAccountId,
  label,
  resolveAuthDir = getAuthDir,
}) {
  const cId = normalizeClientId(clientId);
  const accId = Number(tempAccountId);
  const rawId = sock?.user?.id || state?.creds?.me?.id || '';
  const extracted = extractPhoneFromWaJid(rawId);
  const linkedPhone = extracted ? normalizeWhatsappDigits(extracted) : runtime.phoneNumber || null;

  // Explicit reconnect flow: enforce strict phone match on existing slot
  if (runtime.expectedPhoneNumber && linkedPhone && !phonesMatch(runtime.expectedPhoneNumber, linkedPhone)) {
    const mismatchMsg = `Different WhatsApp account detected. This slot is linked to ${maskPhoneForDisplay(runtime.expectedPhoneNumber)}. Please scan using the original phone or create a new WhatsApp account slot.`;
    runtime.manualDisconnect = true;
    runtime.status = 'disconnected';
    runtime.lastError = mismatchMsg;
    activeSockets.delete(sessionRef.accountId);
    await sock?.logout?.().catch(() => {});
    await sock?.end?.(undefined).catch(() => {});
    await fs.rm(sessionRef.authDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    await query(
      `UPDATE whatsapp_accounts SET status = 'disconnected', updated_at = NOW() WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
      [sessionRef.accountId, cId]
    ).catch(() => {});
    emitToClient(cId, 'whatsapp:status', {
      accountId: sessionRef.accountId,
      status: 'mismatch',
      expectedPhone: maskPhoneForDisplay(runtime.expectedPhoneNumber),
      scannedPhone: maskPhoneForDisplay(linkedPhone),
      error: mismatchMsg,
    }).catch(() => {});
    return { outcome: 'mismatch', accountId: sessionRef.accountId };
  }

  // New-slot QR scan: check if scanned phone matches an existing account in the same owner scope
  if (!runtime.expectedPhoneNumber && linkedPhone) {
    const matchResult = await withTransaction(async (tx) => {
      const candidates = await tx.query(
        `SELECT id, label, phone_number, status
         FROM whatsapp_accounts
         WHERE client_id IS NOT DISTINCT FROM $1
           AND is_active = TRUE
           AND id <> $2
           AND phone_number IS NOT NULL
         ORDER BY id ASC
         FOR UPDATE`,
        [cId, accId]
      );
      const matched = candidates.rows.find((row) => phonesMatch(row.phone_number, linkedPhone));
      if (!matched) return { kind: 'new' };

      const existingRt = activeSockets.get(Number(matched.id));
      const isLiveConnected = matched.status === 'connected' || existingRt?.status === 'connected';
      if (isLiveConnected) {
        return { kind: 'already_connected', existing: matched };
      }

      if (runtime.initiatedByRole === 'client_staff' && cId && runtime.initiatedByUserId) {
        const assigned = await tx.query(
          `SELECT 1 FROM whatsapp_account_users
           WHERE client_id = $1 AND whatsapp_account_id = $2 AND user_id = $3 LIMIT 1`,
          [cId, matched.id, Number(runtime.initiatedByUserId)]
        );
        if (assigned.rowCount === 0) {
          return { kind: 'not_assigned', existing: matched };
        }
      }

      const preservedLabel = String(matched.label || '').trim() || label;
      await tx.query(
        `UPDATE whatsapp_accounts
         SET status = 'connected',
             provider = 'baileys',
             phone_number = $1,
             label = $2,
             last_activity_at = NOW(),
             updated_at = NOW()
         WHERE id = $3 AND client_id IS NOT DISTINCT FROM $4`,
        [linkedPhone, preservedLabel, matched.id, cId]
      );

      return { kind: 'relink', existing: matched, preservedLabel };
    });

    if (matchResult.kind === 'already_connected') {
      const existing = matchResult.existing;
      const masked = maskPhoneForDisplay(linkedPhone);
      const msg = `This WhatsApp number (${masked}) is already active on "${existing.label}".`;
      runtime.manualDisconnect = true;
      runtime.status = 'disconnected';
      runtime.lastError = msg;
      activeSockets.delete(accId);
      await sock?.logout?.().catch(() => {});
      await sock?.end?.(undefined).catch(() => {});
      await cleanupTempAccount({ clientId: cId, tempAccountId: accId, tempAuthDir: sessionRef.authDir });
      const outcomePayload = {
        status: 'already_connected',
        code: 'PHONE_ALREADY_CONNECTED',
        existingAccountId: Number(existing.id),
        label: existing.label,
        phoneNumber: masked,
        error: msg,
      };
      setTempOutcome(accId, outcomePayload);
      emitToClient(cId, 'whatsapp:status', { accountId: accId, ...outcomePayload }).catch(() => {});
      return { outcome: 'already_connected', accountId: Number(existing.id), tempAccountId: accId };
    }

    if (matchResult.kind === 'not_assigned') {
      const msg = 'This WhatsApp number belongs to an offline account you are not assigned to. Ask your Client Admin for access.';
      runtime.manualDisconnect = true;
      runtime.status = 'disconnected';
      runtime.lastError = msg;
      activeSockets.delete(accId);
      await sock?.logout?.().catch(() => {});
      await sock?.end?.(undefined).catch(() => {});
      await cleanupTempAccount({ clientId: cId, tempAccountId: accId, tempAuthDir: sessionRef.authDir });
      const outcomePayload = {
        status: 'not_assigned',
        code: 'WHATSAPP_NOT_ASSIGNED',
        error: msg,
      };
      setTempOutcome(accId, outcomePayload);
      emitToClient(cId, 'whatsapp:status', { accountId: accId, ...outcomePayload }).catch(() => {});
      return { outcome: 'not_assigned', tempAccountId: accId };
    }

    if (matchResult.kind === 'relink') {
      const existingId = Number(matchResult.existing.id);
      const existingLabel = matchResult.preservedLabel;
      const tempAuthDir = sessionRef.authDir;
      const existingAuthDir = resolveAuthDir(cId, existingId);

      await replaceAuthDir(tempAuthDir, existingAuthDir);

      activeSockets.delete(accId);
      runtime.accountId = existingId;
      runtime.label = existingLabel;
      runtime.connectedAt = Date.now();
      runtime.phoneNumber = linkedPhone;
      runtime.pushName = sock?.user?.name || state?.creds?.me?.name || existingLabel;
      runtime.qrPayload = null;
      runtime.qrDataUrl = null;
      runtime.pairingCode = null;
      runtime.lastError = null;
      runtime.status = 'connected';
      activeSockets.set(existingId, runtime);

      sessionRef.accountId = existingId;
      sessionRef.authDir = existingAuthDir;
      sessionRef.label = existingLabel;
      if (cId) {
        flushPendingPasswordResetsForClient(cId, {
          id: existingId,
          client_id: cId,
          status: 'connected',
          is_active: true,
          daily_cap: 1000,
          messages_sent_today: 0,
        }).catch(() => {});
      }
      sessionRef.relinked = true;

      scheduleSessionExpiryTimer(runtime, cId, existingId, runtime.connectedAt);

      const authFiles = await snapshotAuthDir(existingAuthDir);
      await persistSessionState({
        clientId: cId,
        accountId: existingId,
        secretSnapshot: { registered: true, me: sock?.user || state?.creds?.me || null, authFiles },
        stateObj: {
          mode: 'baileys',
          method: runtime.method,
          label: existingLabel,
          phoneNumber: runtime.phoneNumber,
          pushName: runtime.pushName,
          connectedAt: runtime.connectedAt,
        },
      }).catch(() => {});

      await cleanupTempAccount({ clientId: cId, tempAccountId: accId, tempAuthDir });

      await recordAuditLog({
        clientId: cId,
        actorType: 'system',
        actorId: null,
        action: 'WHATSAPP_ACCOUNT_RELINKED',
        entityType: 'whatsapp_account',
        entityId: existingId,
        metadata: {
          existingAccountId: existingId,
          removedTempAccountId: accId,
          phoneMasked: maskPhoneForDisplay(linkedPhone),
        },
      }).catch(() => {});

      const relinkPayload = {
        status: 'relinked',
        relinked: true,
        accountId: existingId,
        relinkedToAccountId: existingId,
        relinkedFromTempId: accId,
        label: existingLabel,
        phoneNumber: runtime.phoneNumber,
      };
      setTempOutcome(accId, relinkPayload);
      emitToClient(cId, 'whatsapp:status', {
        ...relinkPayload,
        status: 'connected',
      }).catch(() => {});

      return { outcome: 'relinked', accountId: existingId, relinkedFromTempId: accId };
    }
  }

  // Case D: Brand-new number or explicit reconnect match
  const targetId = Number(sessionRef.accountId);
  runtime.connectedAt = runtime.connectedAt || Date.now();
  scheduleSessionExpiryTimer(runtime, cId, targetId, runtime.connectedAt);
  runtime.phoneNumber = linkedPhone || runtime.phoneNumber;
  runtime.pushName = sock?.user?.name || state?.creds?.me?.name || sessionRef.label;
  runtime.qrPayload = null;
  runtime.qrDataUrl = null;
  runtime.pairingCode = null;
  runtime.lastError = null;

  const authFiles = await snapshotAuthDir(sessionRef.authDir);
  await persistSessionState({
    clientId: cId,
    accountId: targetId,
    secretSnapshot: { registered: true, me: sock?.user || state?.creds?.me || null, authFiles },
    stateObj: {
      mode: 'baileys',
      method: runtime.method,
      label: sessionRef.label,
      phoneNumber: runtime.phoneNumber,
      pushName: runtime.pushName,
      connectedAt: runtime.connectedAt,
    },
  }).catch(() => {});

  await query(
    `UPDATE whatsapp_accounts
     SET status = 'connected',
         provider = 'baileys',
         phone_number = COALESCE($1, phone_number),
         last_activity_at = NOW(),
         updated_at = NOW()
     WHERE id = $2 AND client_id IS NOT DISTINCT FROM $3`,
    [runtime.phoneNumber, targetId, cId]
  ).catch(() => {});

  runtime.status = 'connected';
  emitToClient(cId, 'whatsapp:status', {
    accountId: targetId,
    status: 'connected',
    phoneNumber: runtime.phoneNumber || null,
  }).catch(() => {});
  if (cId) {
    flushPendingPasswordResetsForClient(cId, {
      id: targetId,
      client_id: cId,
      status: 'connected',
      is_active: true,
      daily_cap: 1000,
      messages_sent_today: 0,
    }).catch(() => {});
  }

  await recordAuditLog({
    clientId: cId,
    actorType: 'system',
    actorId: null,
    action: 'WHATSAPP_ACTIVE',
    entityType: 'whatsapp_account',
    entityId: targetId,
    metadata: { label: sessionRef.label, phoneNumber: runtime.phoneNumber },
  }).catch(() => {});

  return { outcome: 'connected', accountId: targetId };
}

/**
 * Real Baileys (@whiskeysockets/baileys) WhatsApp Web Multi-Device provider.
 * Stores isolated multi-file Signal keys per tenant/account and backs up encrypted state in PostgreSQL.
 */
export const whatsappProvider = {
  getTempOutcome(accountId) {
    return getTempOutcome(accountId);
  },

  getRuntimeStatus(accountId) {
    const rt = activeSockets.get(Number(accountId));
    if (!rt) return null;
    return {
      accountId: rt.accountId,
      status: rt.status,
      method: rt.method,
      qrPayload: rt.qrPayload || null,
      qrDataUrl: rt.qrDataUrl || null,
      pairingCode: rt.pairingCode || null,
      phoneNumber: rt.phoneNumber || null,
      pushName: rt.pushName || null,
      lastError: rt.lastError || null,
    };
  },

  async getAccountLiveStatus(row) {
    if (isRemoteWorkerSocketMode()) {
      const bridged = await callWhatsappWorkerRpc('getAccountLiveStatus', { account: row }, 2_500);
      if (bridged) return bridged;
    } else if (!socketOwnerProcess && env.nodeEnv !== 'test') {
      const bridged = await proxyToSocketOwner('live-status', { account: row });
      if (bridged?.liveStatus) return bridged.liveStatus;
    }
    const rt = activeSockets.get(Number(row.id));
    if (rt?.sock && rt.status === 'connected') return 'active';
    if (rt?.status === 'connecting') return 'connecting';
    if (rt?.status === 'qr_ready') return 'qr_ready';
    if (process.env.VERCEL) {
      if (row.status === 'connected') {
        try {
          const sessRes = await query(
            `SELECT session_state->>'connectedAt' AS connected_at FROM whatsapp_sessions WHERE whatsapp_account_id = $1`,
            [Number(row.id)]
          );
          const connectedAt = sessRes.rows[0]?.connected_at ? Number(sessRes.rows[0].connected_at) : null;
          if (connectedAt && Date.now() - connectedAt >= WHATSAPP_SESSION_MAX_MS) {
            await query(
              `UPDATE whatsapp_accounts SET status = 'disconnected', updated_at = NOW() WHERE id = $1 AND status = 'connected'`,
              [Number(row.id)]
            ).catch(() => {});
            return 'disconnected';
          }
        } catch {
          // ignore lookup failure and trust row.status
        }
        return 'active';
      }
      if (row.status === 'qr_ready' || row.status === 'connecting') {
        return row.status;
      }
    }
    if (env.nodeEnv === 'test' && row.status === 'connected' && (await isTestSessionMode(row.id))) {
      return 'active';
    }
    return 'disconnected';
  },

  async initConnection({
    clientId,
    accountId,
    label,
    phoneNumber,
    method = 'qr',
    clearAuth = false,
    retryCount = 0,
    initiatedByUserId = null,
    initiatedByRole = null,
  }) {
    const accId = Number(accountId);
    const cId = normalizeClientId(clientId);

    if (isRemoteWorkerSocketMode()) {
      const bridged = await callWhatsappWorkerRpc('initConnection', {
        clientId: cId,
        accountId: accId,
        label,
        phoneNumber,
        method,
        clearAuth,
        retryCount,
      });
      if (bridged) return bridged;
      return {
        status: 'disconnected',
        method,
        qrPayload: null,
        qrDataUrl: null,
        pairingCode: null,
        phoneNumber: phoneNumber || null,
        lastError: 'WhatsApp worker daemon is offline or unreachable. Ensure the worker daemon is running.',
      };
    }

    if (env.nodeEnv === 'test') {
      const qrPayload = `baileys-test://client-${cId}/acc-${accId}/${crypto.randomUUID()}`;
      await persistSessionState({
        clientId: cId,
        accountId: accId,
        secretSnapshot: { label },
        stateObj: { mode: 'baileys', method, qrPayload, label, phoneNumber: phoneNumber || null },
      });
      return { status: 'qr_ready', method, pairingCode: null, qrPayload, qrDataUrl: null };
    }

    const existingInit = initializingAccounts.get(accId);
    if (existingInit && !clearAuth) {
      await Promise.race([
        existingInit,
        new Promise((resolve) => setTimeout(resolve, 8000)),
      ]).catch(() => {});
      const existingRt = this.getRuntimeStatus(accId);
      if (existingRt && (existingRt.qrDataUrl || existingRt.status === 'connected' || existingRt.lastError)) {
        return existingRt;
      }
    }

    let resolveInitLock;
    const initLockPromise = new Promise((resolve) => {
      resolveInitLock = resolve;
    });
    initializingAccounts.set(accId, initLockPromise);

    await closeRuntimeSocket(accId);

    const runtime = {
      clientId: cId,
      accountId: accId,
      label,
      method,
      status: 'connecting',
      qrCount: 0,
      qrPayload: null,
      qrDataUrl: null,
      pairingCode: null,
      phoneNumber: phoneNumber || null,
      expectedPhoneNumber: phoneNumber ? String(phoneNumber).replace(/\D/g, '') : null,
      initiatedByUserId: initiatedByUserId ? Number(initiatedByUserId) : null,
      initiatedByRole: initiatedByRole || null,
      openHandled: false,
      pushName: null,
      lastError: null,
      manualDisconnect: false,
      pairingRequested: false,
      reconnectTimer: null,
      sock: null,
    };
    activeSockets.set(accId, runtime);

    const authDir = getAuthDir(cId, accId);
    const sessionRef = {
      accountId: accId,
      authDir,
      label,
      relinked: false,
    };
    if (clearAuth) {
      await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
    } else {
      const hasLocalCreds = await fs
        .access(path.join(authDir, 'creds.json'))
        .then(() => true)
        .catch(() => false);
      if (!hasLocalCreds) {
        await restoreAuthDirFromDb(cId, accId);
      }
    }
    await fs.mkdir(authDir, { recursive: true });

    let state;
    let saveCreds;
    try {
      ({ state, saveCreds } = await useMultiFileAuthState(authDir));
    } catch {
      activeSockets.delete(accId);
      await query(
        `UPDATE whatsapp_accounts SET status = 'needs_reconnect', updated_at = NOW() WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
        [accId, cId]
      ).catch(() => {});
      emitToClient(cId, 'whatsapp:status', {
        accountId: accId,
        status: 'needs_reconnect',
        errorCode: WHATSAPP_ERROR_CODES.NEEDS_RECONNECT,
        phoneNumber: phoneNumber || null,
      }).catch(() => {});
      return {
        status: 'needs_reconnect',
        errorCode: WHATSAPP_ERROR_CODES.NEEDS_RECONNECT,
        method,
        qrPayload: null,
        qrDataUrl: null,
        pairingCode: null,
        phoneNumber: phoneNumber || null,
        lastError: 'WhatsApp credentials could not be read. Please reconnect.',
      };
    }
    const version = await resolveBaileysVersion();

    const sockConfig = {
      logger: silentLogger,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, silentLogger),
      },
      browser: Browsers.windows('Chrome'),
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      syncFullHistory: false,
    };
    if (version) {
      sockConfig.version = version;
    }

    const sock = makeWASocket(sockConfig);
    runtime.sock = sock;

    let settled = false;
    let resolveReady;
    const readyPromise = new Promise((resolve) => {
      resolveReady = resolve;
    });
    const finishReady = () => {
      if (initializingAccounts.get(accId) === initLockPromise) {
        initializingAccounts.delete(accId);
      }
      resolveInitLock?.();
      if (!settled) {
        settled = true;
        resolveReady({
          status: runtime.status,
          method: runtime.method,
          qrPayload: runtime.qrPayload,
          qrDataUrl: runtime.qrDataUrl,
          pairingCode: runtime.pairingCode,
          phoneNumber: runtime.phoneNumber,
          lastError: runtime.lastError,
        });
      }
    };
    const initTimer = setTimeout(finishReady, process.env.VERCEL ? 6000 : 12000);

    sock.ev.on('creds.update', async () => {
      try {
        if (sessionRef.relinked) {
          await fs.mkdir(sessionRef.authDir, { recursive: true });
          await fs.writeFile(
            path.join(sessionRef.authDir, 'creds.json'),
            JSON.stringify(state.creds, BufferJSON.replacer, 2)
          );
        } else {
          await saveCreds();
        }
        const authFiles = await snapshotAuthDir(sessionRef.authDir);
        await persistSessionState({
          clientId: cId,
          accountId: sessionRef.accountId,
          secretSnapshot: { registered: Boolean(state.creds?.registered), me: state.creds?.me || null, authFiles },
          stateObj: {
            mode: 'baileys',
            method: runtime.method,
            label: sessionRef.label,
            phoneNumber: runtime.phoneNumber,
            pairingCode: runtime.pairingCode,
            qrPayload: runtime.qrPayload,
            qrDataUrl: runtime.qrDataUrl,
          },
        });
      } catch (err) {
        runtime.lastError = err.message;
      }
    });

    sock.ev.on('connection.update', async (update) => {
      try {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          runtime.qrCount += 1;
          if (runtime.qrCount > MAX_QR_ATTEMPTS) {
            runtime.status = 'qr_expired';
            runtime.qrPayload = null;
            runtime.qrDataUrl = null;
            await query(
              `UPDATE whatsapp_accounts SET status = 'qr_expired', updated_at = NOW() WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
              [accId, cId]
            ).catch(() => {});
            emitToClient(cId, 'whatsapp:status', {
              accountId: accId,
              status: 'qr_expired',
              phoneNumber: runtime.phoneNumber || null,
            }).catch(() => {});
            clearTimeout(initTimer);
            finishReady();
            const existingInit = initializingAccounts.get(accId);
    if (existingInit && !clearAuth) {
      await Promise.race([
        existingInit,
        new Promise((resolve) => setTimeout(resolve, 8000)),
      ]).catch(() => {});
      const existingRt = this.getRuntimeStatus(accId);
      if (existingRt && (existingRt.qrDataUrl || existingRt.status === 'connected' || existingRt.lastError)) {
        return existingRt;
      }
    }

    let resolveInitLock;
    const initLockPromise = new Promise((resolve) => {
      resolveInitLock = resolve;
    });
    initializingAccounts.set(accId, initLockPromise);

    await closeRuntimeSocket(accId);
            return;
          }

          runtime.qrPayload = qr;
          runtime.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
          runtime.status = 'qr_ready';

          await query(
            `UPDATE whatsapp_accounts SET status = 'qr_ready', provider = 'baileys', updated_at = NOW() WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
            [accId, cId]
          ).catch(() => {});
          emitToClient(cId, 'whatsapp:status', {
            accountId: accId,
            status: 'qr_ready',
            phoneNumber: runtime.phoneNumber || null,
          }).catch(() => {});

          await persistSessionState({
            clientId: cId,
            accountId: accId,
            secretSnapshot: { hasQr: true },
            stateObj: {
              mode: 'baileys',
              method: runtime.method,
              label,
              phoneNumber: runtime.phoneNumber,
              pairingCode: runtime.pairingCode,
              qrPayload: runtime.qrPayload,
              qrDataUrl: runtime.qrDataUrl,
            },
          }).catch(() => {});

          clearTimeout(initTimer);
          finishReady();
        }

        if (connection === 'open') {
          if (runtime.openHandled) return;
          runtime.openHandled = true;
          retryCount = 0;
          await handleOpenWhatsappConnection({
            sock,
            state,
            runtime,
            sessionRef,
            clientId: cId,
            tempAccountId: accId,
            label: sessionRef.label,
          });
          clearTimeout(initTimer);
          finishReady();
          return;
        }

        if (connection === 'close') {
          const err = lastDisconnect?.error;
          const statusCode = err?.output?.statusCode;
          const isNormalRestartRequired =
            (statusCode === 515 || statusCode === DisconnectReason.restartRequired) && retryCount < 5;
          runtime.lastError = isNormalRestartRequired ? null : friendlySocketError(err?.message);

          if (runtime.manualDisconnect) {
            runtime.status = 'disconnected';
            clearTimeout(initTimer);
            finishReady();
            return;
          }

          if (err && !isNormalRestartRequired) {
            recordErrorLog({
              errorName: err?.name || 'WhatsAppSocketClose',
              errorType: 'whatsapp',
              severity: statusCode === DisconnectReason.loggedOut ? 'warning' : 'error',
              message: runtime.lastError || err?.message || 'WhatsApp socket closed unexpectedly',
              stackTrace: err?.stack || null,
              sourcePath: `whatsapp:${accId}`,
              httpStatus: statusCode || null,
              clientId: cId || null,
              metadata: { accountId: accId, statusCode: statusCode || null, label },
            }).catch(() => {});
          }

          if (statusCode === DisconnectReason.loggedOut) {
            runtime.status = 'disconnected';
            activeSockets.delete(accId);
            await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
            await query(
              `UPDATE whatsapp_accounts SET status = 'disconnected', updated_at = NOW() WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
              [accId, cId]
            ).catch(() => {});
            emitToClient(cId, 'whatsapp:status', {
              accountId: accId,
              status: 'disconnected',
              phoneNumber: runtime.phoneNumber || null,
            }).catch(() => {});
            clearTimeout(initTimer);
            finishReady();
            return;
          }

          const expiredNineHours =
            Boolean(runtime.connectedAt) && Date.now() - Number(runtime.connectedAt) >= WHATSAPP_SESSION_MAX_MS;
          const shouldAutoReconnect = !expiredNineHours && retryCount < 15;
          if (shouldAutoReconnect) {
            runtime.status = 'connecting';
            clearTimeout(initTimer);
            const delayMs =
              statusCode === 515 || statusCode === DisconnectReason.restartRequired
                ? 500 + retryCount * 500
                : Math.min(30000, 1000 * 2 ** Math.min(retryCount, 5)) + Math.floor(Math.random() * 400);
            runtime.reconnectTimer = setTimeout(() => {
              whatsappProvider
                .initConnection({
                  clientId: cId,
                  accountId: accId,
                  label,
                  phoneNumber: runtime.phoneNumber,
                  method: runtime.method,
                  clearAuth: false,
                  retryCount: retryCount + 1,
                })
                .then((retryRes) => {
                  if (!settled) {
                    settled = true;
                    resolveReady(retryRes);
                  }
                })
                .catch(() => {
                  finishReady();
                });
            }, delayMs);
          } else {
            runtime.status = 'disconnected';
            clearTimeout(initTimer);
            finishReady();
          }
        }
      } catch (handlerErr) {
        runtime.lastError = friendlySocketError(handlerErr.message);
        clearTimeout(initTimer);
        finishReady();
      }
    });

    sock.ev.on('messages.update', async (updates) => {
      try {
        for (const item of updates || []) {
          const msgId = item?.key?.id;
          const ack = item?.update?.status;
          if (!msgId || (ack !== 3 && ack !== 4)) continue;
          const nextStatus = ack === 4 ? 'read' : 'delivered';
          await query(
            `UPDATE messages
             SET status = $1,
                 delivered_at = CASE WHEN $1 = 'delivered' AND delivered_at IS NULL THEN NOW() ELSE delivered_at END,
                 read_at = CASE WHEN $1 = 'read' AND read_at IS NULL THEN NOW() ELSE read_at END,
                 updated_at = NOW()
             WHERE provider_message_id = $2`,
            [nextStatus, msgId]
          ).catch(() => {});
        }
      } catch {
        // never crash on receipt update
      }
    });

    await persistSessionState({
      clientId: cId,
      accountId: accId,
      secretSnapshot: { initialized: true },
      stateObj: { mode: 'baileys', method, label, phoneNumber: phoneNumber || null },
    });

    return readyPromise;
  },

  async confirmConnected({ clientId, accountId, phoneNumber }) {
    const accId = Number(accountId);
    const cId = normalizeClientId(clientId);
    if (isRemoteWorkerSocketMode()) {
      const bridged = await callWhatsappWorkerRpc('confirmConnected', {
        clientId: cId,
        accountId: accId,
        phoneNumber,
      });
      if (bridged) return bridged;
    }
    const existingInit = initializingAccounts.get(accId);
    if (existingInit && !clearAuth) {
      await Promise.race([
        existingInit,
        new Promise((resolve) => setTimeout(resolve, 8000)),
      ]).catch(() => {});
      const existingRt = this.getRuntimeStatus(accId);
      if (existingRt && (existingRt.qrDataUrl || existingRt.status === 'connected' || existingRt.lastError)) {
        return existingRt;
      }
    }

    let resolveInitLock;
    const initLockPromise = new Promise((resolve) => {
      resolveInitLock = resolve;
    });
    initializingAccounts.set(accId, initLockPromise);

    await closeRuntimeSocket(accId);

    await persistSessionState({
      clientId: cId,
      accountId: accId,
      secretSnapshot: { adapter: 'test_adapter', verifiedAt: new Date().toISOString() },
      stateObj: { mode: 'test_adapter', phoneNumber: phoneNumber || '9000000099' },
    });

    await query(
      `UPDATE whatsapp_accounts
       SET status = 'connected', phone_number = COALESCE($1, phone_number), last_activity_at = NOW(), updated_at = NOW()
       WHERE id = $2 AND client_id IS NOT DISTINCT FROM $3`,
      [phoneNumber || null, accId, cId]
    );
    return { status: 'connected', mode: 'test_adapter' };
  },

  async disconnect({ clientId, accountId }) {
    const accId = Number(accountId);
    const cId = normalizeClientId(clientId);
    if (isRemoteWorkerSocketMode()) {
      const bridged = await callWhatsappWorkerRpc('disconnect', {
        clientId: cId,
        accountId: accId,
      });
      if (bridged) return bridged;
    }
    // Capture the stored identity BEFORE closing so the UI/log keeps showing
    // who owns this slot — label & phone_number are intentionally preserved.
    const identityRes = await query(
      `SELECT label, phone_number FROM whatsapp_accounts WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
      [accId, cId]
    ).catch(() => ({ rows: [] }));
    const keptLabel = identityRes.rows[0]?.label || null;
    const keptPhone = identityRes.rows[0]?.phone_number || null;
    await closeRuntimeSocket(accId, { logout: true });
    await fs.rm(getAuthDir(cId, accId), { recursive: true, force: true }).catch(() => {});
    await query(
      `UPDATE whatsapp_accounts SET status = 'disconnected', updated_at = NOW() WHERE id = $1 AND client_id IS NOT DISTINCT FROM $2`,
      [accId, cId]
    );
    emitToClient(cId, 'whatsapp:status', {
      accountId: accId,
      status: 'disconnected',
      phoneNumber: keptPhone,
      label: keptLabel,
    }).catch(() => {});
    return { status: 'disconnected', label: keptLabel, phoneNumber: keptPhone };
  },

  async markStaleDisconnectedOnBoot() {
    if (env.nodeEnv === 'test') return;
    try {
      await query(
        `UPDATE whatsapp_accounts
         SET status = 'disconnected', updated_at = NOW()
         WHERE status IN ('connected', 'connecting', 'qr_ready') AND provider = 'baileys'`
      );
    } catch (err) {
      console.error('[WhatsApp Boot Cleanup Warning]', err.message);
    }
  },

  async disconnectAllForClient(clientId) {
    const normalized = clientId ? Number(clientId) : null;
    try {
      const res = await query(
        `SELECT id FROM whatsapp_accounts
         WHERE client_id IS NOT DISTINCT FROM $1 AND provider = 'baileys' AND status IN ('connected', 'connecting', 'qr_ready')`,
        [normalized]
      );
      for (const row of res.rows) {
        await whatsappProvider.disconnect({ clientId: normalized, accountId: Number(row.id) }).catch(() => {});
      }
    } catch (err) {
      console.error('[WhatsApp Logout Cleanup Warning]', err.message);
    }
  },

  async restoreConnectedSessions() {
    if (env.nodeEnv === 'test') return;
    try {
      const res = await query(
        `SELECT wa.id, wa.client_id, wa.label, wa.phone_number,
                ws.session_state->>'mode' AS mode,
                ws.session_state->>'connectedAt' AS connected_at
         FROM whatsapp_accounts wa
         LEFT JOIN whatsapp_sessions ws ON ws.whatsapp_account_id = wa.id
         WHERE wa.is_active = TRUE AND wa.status = 'connected' AND wa.provider = 'baileys'`
      );
      for (const row of res.rows) {
        if (row.mode === 'test_adapter') continue;
        const connectedAt = row.connected_at ? Number(row.connected_at) : null;
        if (connectedAt && Date.now() - connectedAt >= WHATSAPP_SESSION_MAX_MS) {
          await query(
            `UPDATE whatsapp_accounts SET status = 'disconnected', updated_at = NOW() WHERE id = $1 AND status = 'connected'`,
            [row.id]
          ).catch(() => {});
          continue;
        }
        const authDir = getAuthDir(row.client_id, row.id);
        try {
          await fs.access(path.join(authDir, 'creds.json'));
          whatsappProvider
            .initConnection({
              clientId: row.client_id,
              accountId: row.id,
              label: row.label,
              phoneNumber: row.phone_number,
              method: 'qr',
              clearAuth: false,
            })
            .catch(() => {});
        } catch {
          // Account has no saved Baileys keys on this host (e.g. ephemeral container restart) —
          // mark it disconnected so the UI does not falsely show ACTIVE when no socket exists.
          await query(
            `UPDATE whatsapp_accounts SET status = 'disconnected', updated_at = NOW() WHERE id = $1 AND status = 'connected'`,
            [row.id]
          ).catch(() => {});
        }
      }
    } catch {
      // Non-fatal if DB unavailable during startup race
    }
  },

  async sendText({ account, toMobile, text }) {
    if (account.status === 'needs_reconnect') {
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NEEDS_RECONNECT,
        error: 'WhatsApp credentials need to be re-linked. Please reconnect.',
      };
    }
    if (account.status !== 'connected') {
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp account is not connected.',
      };
    }
    if (account.messages_sent_today >= account.daily_cap) {
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.DAILY_CAP_REACHED,
        error: `Daily cap reached (${account.daily_cap}).`,
      };
    }

    if (isRemoteWorkerSocketMode()) {
      const bridged = await callWhatsappWorkerRpc('sendText', { account, toMobile, text }, 35_000);
      if (bridged && typeof bridged.ok === 'boolean') return bridged;
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp worker daemon is offline or unreachable. Ensure the worker daemon is running.',
      };
    }

    if (!socketOwnerProcess && env.nodeEnv !== 'test') {
      const bridged = await proxyToSocketOwner('send-text', { account, toMobile, text });
      if (bridged && typeof bridged.ok === 'boolean') return bridged;
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp API server socket is offline. Please ensure the API server is running and connected.',
      };
    }

    const runtime = await ensureLiveSocket(account);
    if (runtime?.sock && runtime.status === 'connected') {
      const target = await resolveRecipientJid(runtime, account, toMobile);
      if (!target.ok) {
        return {
          ok: false,
          status: 'failed',
          errorCode: target.errorCode || WHATSAPP_ERROR_CODES.SEND_FAILED,
          error: target.error,
        };
      }
      const sendOnce = async (rt, targetJid) => {
        const sent = await sendMessageWithTimeout(rt.sock, targetJid, { text });
        if (!sent?.key?.id) {
          return {
            ok: false,
            status: 'failed',
            errorCode: WHATSAPP_ERROR_CODES.SEND_FAILED,
            error: 'WhatsApp did not return a message confirmation ID.',
          };
        }
        return {
          ok: true,
          status: 'sent',
          providerMessageId: sent.key.id,
          toMobile,
        };
      };
      try {
        return await sendOnce(runtime, target.jid);
      } catch (err) {
        const mapped = mapBaileysSendError(err);
        if (mapped.errorCode === WHATSAPP_ERROR_CODES.NOT_CONNECTED) {
          await closeRuntimeSocket(account.id).catch(() => {});
          await new Promise((r) => setTimeout(r, 800));
          const freshRt = await ensureLiveSocket(account);
          if (freshRt?.sock && freshRt.status === 'connected') {
            try {
              const freshTarget = await resolveRecipientJid(freshRt, account, toMobile);
              if (freshTarget.ok) {
                return await sendOnce(freshRt, freshTarget.jid);
              }
            } catch (retryErr) {
              const retryMapped = mapBaileysSendError(retryErr);
              return { ok: false, status: 'failed', errorCode: retryMapped.errorCode, error: retryMapped.error };
            }
          }
        }
        return { ok: false, status: 'failed', errorCode: mapped.errorCode, error: mapped.error };
      }
    }

    if (process.env.NODE_ENV !== 'production' && account.id && (await isTestSessionMode(account.id))) {
      const jid = toWhatsappJid(toMobile, inferSenderCountryCode(account));
      if (!jid) {
        return { ok: false, status: 'failed', errorCode: WHATSAPP_ERROR_CODES.SEND_FAILED, error: 'Invalid recipient phone number.' };
      }
      return {
        ok: true,
        status: 'sent',
        providerMessageId: `test_${crypto.randomUUID()}`,
        toMobile,
        mode: 'test_adapter',
      };
    }

    return {
      ok: false,
      status: 'failed',
      errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
      error: 'WhatsApp session is offline. Click Reconnect to scan QR or pair.',
    };
  },

  async sendDocument({ account, toMobile, filename, relativePath, pdfBuffer = null }) {
    if (account.status === 'needs_reconnect') {
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NEEDS_RECONNECT,
        error: 'WhatsApp credentials need to be re-linked. Please reconnect.',
      };
    }
    if (account.status !== 'connected') {
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp account is not connected.',
      };
    }

    if (isRemoteWorkerSocketMode()) {
      const bridged = await callWhatsappWorkerRpc(
        'sendDocument',
        {
          account,
          toMobile,
          filename,
          relativePath,
          ...(pdfBuffer ? { pdfBase64: Buffer.from(pdfBuffer).toString('base64') } : {}),
        },
        35_000
      );
      if (bridged && typeof bridged.ok === 'boolean') return bridged;
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp worker daemon is offline or unreachable. Ensure the worker daemon is running.',
      };
    }

    if (!socketOwnerProcess && env.nodeEnv !== 'test') {
      const bridged = await proxyToSocketOwner('send-document', {
        account,
        toMobile,
        filename,
        relativePath,
        ...(pdfBuffer ? { pdfBase64: Buffer.from(pdfBuffer).toString('base64') } : {}),
      });
      if (bridged && typeof bridged.ok === 'boolean') return bridged;
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp API server socket is offline. Please ensure the API server is running and connected.',
      };
    }

    const runtime = await ensureLiveSocket(account);
    if (runtime?.sock && runtime.status === 'connected') {
      const target = await resolveRecipientJid(runtime, account, toMobile);
      if (!target.ok) {
        return {
          ok: false,
          status: 'failed',
          errorCode: target.errorCode || WHATSAPP_ERROR_CODES.SEND_FAILED,
          error: target.error,
        };
      }
      try {
        if (!pdfBuffer && !relativePath) {
          return { ok: false, status: 'failed', errorCode: WHATSAPP_ERROR_CODES.SEND_FAILED, error: 'PDF file is missing from storage.' };
        }
        const pdfBytes = pdfBuffer
          ? Buffer.from(pdfBuffer)
          : await fs.readFile(path.join(env.storageRoot, relativePath));
        const sendDocOnce = async (rt, targetJid) => {
          const sent = await sendMessageWithTimeout(rt.sock, targetJid, {
            document: pdfBytes,
            mimetype: 'application/pdf',
            fileName: filename,
            caption: filename,
          });
          if (!sent?.key?.id) {
            return {
              ok: false,
              status: 'failed',
              errorCode: WHATSAPP_ERROR_CODES.SEND_FAILED,
              error: 'WhatsApp did not confirm document delivery (missing message ID).',
            };
          }
          return {
            ok: true,
            status: 'sent',
            providerMessageId: sent.key.id,
            toMobile,
            filename,
          };
        };
        try {
          return await sendDocOnce(runtime, target.jid);
        } catch (sendErr) {
          const mapped = mapBaileysSendError(sendErr);
          if (mapped.errorCode === WHATSAPP_ERROR_CODES.NOT_CONNECTED) {
            await closeRuntimeSocket(account.id).catch(() => {});
            await new Promise((r) => setTimeout(r, 800));
            const freshRt = await ensureLiveSocket(account);
            if (freshRt?.sock && freshRt.status === 'connected') {
              try {
                const freshTarget = await resolveRecipientJid(freshRt, account, toMobile);
                if (freshTarget.ok) {
                  return await sendDocOnce(freshRt, freshTarget.jid);
                }
              } catch (retryErr) {
                const retryMapped = mapBaileysSendError(retryErr);
                return { ok: false, status: 'failed', errorCode: retryMapped.errorCode, error: retryMapped.error };
              }
            }
          }
          return { ok: false, status: 'failed', errorCode: mapped.errorCode, error: mapped.error };
        }
      } catch (err) {
        const mapped = mapBaileysSendError(err);
        return { ok: false, status: 'failed', errorCode: mapped.errorCode, error: mapped.error };
      }
    }

    if (process.env.NODE_ENV !== 'production' && account.id && (await isTestSessionMode(account.id))) {
      const jid = toWhatsappJid(toMobile, inferSenderCountryCode(account));
      if (!jid) {
        return { ok: false, status: 'failed', errorCode: WHATSAPP_ERROR_CODES.SEND_FAILED, error: 'Invalid recipient phone number.' };
      }
      return {
        ok: true,
        status: 'sent',
        providerMessageId: `testdoc_${crypto.randomUUID()}`,
        toMobile,
        filename,
        mode: 'test_adapter',
      };
    }

    return {
      ok: false,
      status: 'failed',
      errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
      error: 'WhatsApp session is offline. Click Reconnect to scan QR or pair.',
    };
  },

  /**
   * Batch-check whether normalized phone numbers are registered on WhatsApp.
   * Uses Baileys sock.onWhatsApp in batches of 25 with 350ms delay between batches.
   * Never throws on offline/timeout; returns { ok, results: Record<string, boolean>, reason }.
   */
  async checkNumbersOnWhatsapp({ account, numbers = [] } = {}) {
    const unique = Array.from(new Set((Array.isArray(numbers) ? numbers : []).filter(Boolean))).slice(0, 500);
    if (unique.length === 0) {
      return { ok: true, results: {}, reason: null };
    }

    if (isRemoteWorkerSocketMode()) {
      try {
        return await callWhatsappWorkerRpc('checkNumbersOnWhatsapp', { account, numbers: unique }, 25_000);
      } catch (err) {
        return {
          ok: false,
          results: {},
          reason: err?.message || 'WhatsApp worker bridge unavailable',
        };
      }
    }

    const runtime = account?.id ? activeSockets.get(Number(account.id)) : null;
    if (!runtime?.sock || runtime.status !== 'connected' || typeof runtime.sock.onWhatsApp !== 'function') {
      return {
        ok: false,
        results: {},
        reason: 'WhatsApp sender is offline; numbers marked unchecked.',
      };
    }

    const results = {};
    const BATCH_SIZE = 25;
    for (let i = 0; i < unique.length; i += BATCH_SIZE) {
      const batch = unique.slice(i, i + BATCH_SIZE);
      try {
        const jids = batch.map((num) => `${String(num).replace(/\D/g, '')}@s.whatsapp.net`);
        const resp = await runtime.sock.onWhatsApp(...jids);
        const onSet = new Set();
        if (Array.isArray(resp)) {
          for (const entry of resp) {
            if (entry?.exists && entry?.jid) {
              const digits = String(entry.jid).split('@')[0].replace(/\D/g, '');
              if (digits) onSet.add(digits);
            }
          }
        }
        for (const num of batch) {
          const digits = String(num).replace(/\D/g, '');
          results[num] = onSet.has(digits);
        }
      } catch {
        // Leave batch unchecked on transient error
      }
      if (i + BATCH_SIZE < unique.length) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
    return { ok: true, results, reason: null };
  },

  async sendMedia({ account, toMobile, mediaType, mediaBuffer, mediaMime, caption = '' }) {
    if (account?.status === 'needs_reconnect') {
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NEEDS_RECONNECT,
        error: 'WhatsApp credentials need to be re-linked. Please reconnect.',
      };
    }
    if (account?.status && account.status !== 'connected') {
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp account is not connected.',
      };
    }
    if (account?.daily_cap && account.messages_sent_today >= account.daily_cap) {
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.DAILY_CAP_REACHED,
        error: `Daily cap reached (${account.daily_cap}).`,
      };
    }

    if (isRemoteWorkerSocketMode()) {
      const rpcRes = await callWhatsappWorkerRpc(
        'sendMedia',
        {
          account,
          toMobile,
          mediaType,
          mediaBase64: mediaBuffer ? Buffer.from(mediaBuffer).toString('base64') : null,
          mediaMime,
          caption,
        },
        35_000
      );
      if (rpcRes && typeof rpcRes.ok === 'boolean') {
        if (!rpcRes.ok) {
          return {
            ok: false,
            status: 'failed',
            errorCode: rpcRes.errorCode || WHATSAPP_ERROR_CODES.SEND_FAILED,
            error: rpcRes.error || 'Failed to send media on WhatsApp.',
          };
        }
        return rpcRes;
      }
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp worker daemon is offline or unreachable. Ensure the worker daemon is running.',
      };
    }

    if (!socketOwnerProcess && env.nodeEnv !== 'test') {
      const bridged = await proxyToSocketOwner('send-media', {
        account,
        toMobile,
        mediaType,
        mediaBase64: mediaBuffer ? Buffer.from(mediaBuffer).toString('base64') : null,
        mediaMime,
        caption,
      });
      if (bridged && typeof bridged.ok === 'boolean') return bridged;
      return {
        ok: false,
        status: 'failed',
        errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
        error: 'WhatsApp API server socket is offline. Please ensure the API server is running and connected.',
      };
    }

    const runtime = await ensureLiveSocket(account);
    if (runtime?.sock && runtime.status === 'connected') {
      const target = await resolveRecipientJid(runtime, account, toMobile);
      if (!target.ok) {
        return {
          ok: false,
          status: 'failed',
          errorCode: target.errorCode || WHATSAPP_ERROR_CODES.SEND_FAILED,
          error: target.error,
        };
      }
      try {
        const bytes = Buffer.from(mediaBuffer);
        if (mediaType === 'image') {
          const sent = await sendMessageWithTimeout(runtime.sock, target.jid, {
            image: bytes,
            mimetype: mediaMime || 'image/jpeg',
            caption: caption || undefined,
          });
          return { ok: Boolean(sent?.key?.id), status: 'sent', providerMessageId: sent?.key?.id || null, toMobile };
        }
        if (mediaType === 'video') {
          const sent = await sendMessageWithTimeout(runtime.sock, target.jid, {
            video: bytes,
            mimetype: mediaMime || 'video/mp4',
            caption: caption || undefined,
          });
          return { ok: Boolean(sent?.key?.id), status: 'sent', providerMessageId: sent?.key?.id || null, toMobile };
        }
        if (mediaType === 'audio') {
          const sent = await sendMessageWithTimeout(runtime.sock, target.jid, {
            audio: bytes,
            mimetype: mediaMime || 'audio/mpeg',
            ptt: false,
          });
          if (caption && String(caption).trim()) {
            await sendMessageWithTimeout(runtime.sock, target.jid, { text: String(caption).trim() }).catch(() => {});
          }
          return { ok: Boolean(sent?.key?.id), status: 'sent', providerMessageId: sent?.key?.id || null, toMobile };
        }
        return { ok: false, status: 'failed', errorCode: WHATSAPP_ERROR_CODES.SEND_FAILED, error: 'Unsupported media type.' };
      } catch (err) {
        const mapped = mapBaileysSendError(err);
        return { ok: false, status: 'failed', errorCode: mapped.errorCode, error: mapped.error };
      }
    }

    if (process.env.NODE_ENV !== 'production' && account?.id && (await isTestSessionMode(account.id))) {
      return { ok: true, status: 'sent', providerMessageId: `testmedia_${crypto.randomUUID()}`, toMobile, mode: 'test_adapter' };
    }

    return {
      ok: false,
      status: 'failed',
      errorCode: WHATSAPP_ERROR_CODES.NOT_CONNECTED,
      error: 'WhatsApp session is offline. Click Reconnect to scan QR or pair.',
    };
  },
};
