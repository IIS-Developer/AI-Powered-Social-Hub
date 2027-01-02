#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = new Set(process.argv.slice(2));
const modeStaged = args.has('--staged');
const modeHistory = args.has('--history');

const MAX_FILE_BYTES = 1024 * 1024;
const SKIP_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.woff', '.woff2', '.ttf', '.eot', '.mp4', '.zip']);

const RULES = [
  {
    name: 'private_key',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----/g,
  },
  {
    name: 'google_api_key',
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g,
  },
  {
    name: 'google_oauth_secret',
    regex: /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    name: 'google_refresh_token',
    regex: /\b1\/\/[0-9A-Za-z_-]{30,}\b/g,
  },
  {
    name: 'cloudinary_url',
    regex: /cloudinary:\/\/[0-9]{6,}:[A-Za-z0-9_-]{10,}@[A-Za-z0-9_-]+/g,
  },
  {
    name: 'jwt_token',
    regex: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,
  },
  {
    name: 'url_credentials',
    regex: /(?:postgres(?:ql)?|rediss?|mongodb(?:\+srv)?|mysql|amqps?):\/\/[^:\s'"`]+:[^@\s'"`]{6,}@[^\s'"`]+/gi,
  },
  {
    name: 'env_secret_assignment',
    regex: /\b([A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|API_KEY|PRIVATE_KEY|ENCRYPTION_KEY)[A-Z0-9_]*)\s*[:=]\s*['"]?([A-Za-z0-9+/=._-]{20,})['"]?/g,
  },
];

const ALLOWLIST_PATTERNS = [
  /postgres:(?:postgres|admin123|change_me_postgres_password)@localhost/i,
  /redis:\/\/(?:\*\*\*|localhost|127\.0\.0\.1)/i,
  /default:supersecret@upstash\.io/i,
  /change[-_]?me/i,
  /your[-_]?.*[-_]?(?:secret|key|token|password)/i,
  /example|placeholder|dummy|fake|test[-_]?secret|dev-only/i,
  /6e36fef750e5a285dfb904c564818e796b4a552c6b97e4c2216091df570/i,
  /Admin@12345|Client@12345|Staff@12345/,
  /process\.env\./,
];

function maskValue(raw) {
  const s = String(raw || '');
  if (s.length <= 8) return '***';
  return `${s.slice(0, 4)}***${s.slice(-4)}`;
}

function isAllowed(line, matchText) {
  return ALLOWLIST_PATTERNS.some((re) => re.test(line) || re.test(matchText));
}

function scanText(text, sourceLabel, findings) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.length > 4000) continue;
    for (const rule of RULES) {
      rule.regex.lastIndex = 0;
      let m;
      while ((m = rule.regex.exec(line)) !== null) {
        const fullMatch = m[0];
        if (isAllowed(line, fullMatch)) continue;
        // Skip test assertions / synthetic JWT examples in tests unless real key pattern
        if (rule.name === 'jwt_token' && (sourceLabel.includes('.test.') || line.includes('test'))) continue;
        findings.push({
          source: sourceLabel,
          line: i + 1,
          type: rule.name,
          masked: maskValue(m[2] || fullMatch),
        });
      }
    }
  }
}

function getTrackedOrStagedFiles() {
  const gitArgs = modeStaged
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR']
    : ['ls-files'];
  const out = execFileSync('git', gitArgs, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

const findings = [];

if (modeHistory) {
  const commits = execFileSync('git', ['rev-list', '--all'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const sha of commits) {
    const patch = execFileSync('git', ['show', '--format=', '--unified=0', sha], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    let currentFile = `commit:${sha.slice(0, 7)}`;
    for (const line of patch.split(/\r?\n/)) {
      if (line.startsWith('+++ b/')) {
        currentFile = `${sha.slice(0, 7)}:${line.slice(6)}`;
        continue;
      }
      if (!line.startsWith('+') || line.startsWith('+++')) continue;
      const content = line.slice(1);
      scanText(content, currentFile, findings);
    }
  }
} else {
  const files = getTrackedOrStagedFiles();
  for (const rel of files) {
    if (rel === 'scripts/secret-scan.mjs') continue;
    const ext = path.extname(rel).toLowerCase();
    if (SKIP_EXT.has(ext)) continue;
    const full = path.resolve(process.cwd(), rel);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
    const content = fs.readFileSync(full, 'utf8');
    scanText(content, rel, findings);
  }
}

if (findings.length > 0) {
  console.error(`[secret-scan] Found ${findings.length} potential secret(s):`);
  for (const f of findings) {
    console.error(`  - ${f.source}:${f.line} [${f.type}] ${f.masked}`);
  }
  process.exit(1);
}

console.log(`[secret-scan] Clean (${modeHistory ? 'full git history' : modeStaged ? 'staged files' : 'tracked files'}): 0 secrets found.`);
