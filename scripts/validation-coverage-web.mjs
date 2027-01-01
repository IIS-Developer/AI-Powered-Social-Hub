import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const WEB_SRC = path.join(ROOT, 'apps/web/src');

function listFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

export function collectWebCoverage() {
  const files = [
    ...listFiles(path.join(WEB_SRC, 'app')),
    ...listFiles(path.join(WEB_SRC, 'components')),
  ];

  let totalFormItems = 0;
  let sharedFormItems = 0;
  let handwrittenFormItems = 0;
  let unvalidatedFormItems = 0;
  let documentedExceptions = 0;
  let searchOrFilterControls = 0;
  let urlParamReads = 0;

  const perFile = [];

  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const src = fs.readFileSync(file, 'utf8');

    // Match <AppForm.Item ...> or <Form.Item ...> opening tags with name= (skipping '=>' arrow functions)
    const itemMatches = [...src.matchAll(/<(?:App)?Form\.Item\b((?:=>|[^>]|\n)*?)>/g)];
    let fTotal = 0;
    let fShared = 0;
    let fHand = 0;
    let fNone = 0;
    let fExceptions = 0;

    for (const m of itemMatches) {
      const attrs = m[1] || '';
      if (!/\bname\s*=/.test(attrs)) continue;
      fTotal += 1;
      totalFormItems += 1;

      if (/\bnoValidation\b/.test(attrs) || /noValidation\s*:/.test(attrs)) {
        fExceptions += 1;
        documentedExceptions += 1;
      } else if (
        /\brule\s*=/.test(attrs) ||
        /\bschema\s*=/.test(attrs) ||
        /rulesFor\s*\(/.test(attrs) ||
        /toAntdRules\s*\(/.test(attrs) ||
        /validatePhoneValue/.test(attrs)
      ) {
        fShared += 1;
        sharedFormItems += 1;
      } else if (/\brules\s*=/.test(attrs)) {
        fHand += 1;
        handwrittenFormItems += 1;
      } else {
        fNone += 1;
        unvalidatedFormItems += 1;
      }
    }

    const searchCount = (src.match(/<(?:SearchInput|FilterBar)\b/g) || []).length;
    const urlCount = (src.match(/\b(?:useSearchParams|useParams)\b|router\.query/g) || []).length;
    searchOrFilterControls += searchCount;
    urlParamReads += urlCount;

    if (fTotal > 0 || searchCount > 0 || urlCount > 0) {
      perFile.push({
        file: rel,
        formItems: fTotal,
        shared: fShared,
        handwritten: fHand,
        none: fNone,
        exceptions: fExceptions,
        searchOrFilterControls: searchCount,
        urlParamReads: urlCount,
      });
    }
  }

  const covered = sharedFormItems + documentedExceptions;
  const coveragePct = totalFormItems ? Math.round((covered / totalFormItems) * 1000) / 10 : 100;

  return {
    totalFormItems,
    sharedFormItems,
    handwrittenFormItems,
    unvalidatedFormItems,
    documentedExceptions,
    coveragePct,
    searchOrFilterControls,
    urlParamReads,
    perFile,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const report = collectWebCoverage();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Web Form.Items: ${report.sharedFormItems} shared, ${report.handwrittenFormItems} handwritten, ${report.unvalidatedFormItems} unvalidated, ${report.documentedExceptions} documented exceptions (total ${report.totalFormItems}, shared/documented coverage ${report.coveragePct}%)`);
    console.log(`Search/Filter controls: ${report.searchOrFilterControls}, URL param reads: ${report.urlParamReads}`);
  }
}
