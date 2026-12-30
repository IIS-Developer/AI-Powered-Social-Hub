import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import swaggerJsdoc from 'swagger-jsdoc';
import { swaggerOptions } from '../src/config/swagger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outPath = path.resolve(__dirname, '../src/config/openapi.generated.json');

const spec = swaggerJsdoc(swaggerOptions);
const pathKeys = Object.keys(spec?.paths || {});
if (pathKeys.length === 0) {
  console.error('[generate-openapi] No @openapi paths were discovered.');
  process.exit(1);
}

fs.writeFileSync(outPath, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
console.log(`[generate-openapi] Wrote ${pathKeys.length} OpenAPI paths to ${outPath}`);
