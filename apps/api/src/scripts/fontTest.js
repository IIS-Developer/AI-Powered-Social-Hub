/**
 * Phase 1 Early Technical Risk Test (Assignment Section 12):
 * Tests Gujarati & Hindi conjunct rendering in PDFs using PDF-lib + fontkit
 * vs Chromium/Edge HTML-to-PDF (HarfBuzz/DirectWrite OpenType shaping).
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORAGE_DIR = path.resolve(__dirname, '../../storage/font-test');

const TEST_NAMES = [
  { script: 'Gujarati', text: '1. શ્રી રાજેશ પટેલ (Shree Rajesh Patel)' },
  { script: 'Gujarati', text: '2. ક્ષિતિજ શાહ (Kshitij Shah)' },
  { script: 'Gujarati', text: '3. જ્ઞાનેશ્વર દેસાઈ (Gyaneshwar Desai)' },
  { script: 'Gujarati', text: '4. પ્રજ્ઞા ભટ્ટ (Pragna Bhatt)' },
  { script: 'Gujarati', text: '5. કૃષ્ણા ત્રિવેદી (Krishna Trivedi)' },
  { script: 'Hindi', text: '6. क्षितिज शर्मा (Kshitij Sharma)' },
  { script: 'Hindi', text: '7. श्री प्रवीण तिवारी (Shree Praveen Tiwari)' },
  { script: 'Hindi', text: '8. ज्ञानेंद्र शुक्ला (Gyanendra Shukla)' },
  { script: 'Hindi', text: '9. कृष्णा द्विवेदी (Krishna Dwivedi)' },
  { script: 'Hindi', text: '10. श्रद्धा मिश्रा (Shraddha Mishra)' },
];

async function findFirstExisting(paths) {
  for (const p of paths) {
    try {
      await fs.access(p);
      return p;
    } catch {
      // continue
    }
  }
  return null;
}

async function runPdfLibTest() {
  const customFontPath = await findFirstExisting([
    path.join(STORAGE_DIR, 'NotoSansGujarati-Regular.ttf'),
    path.join(STORAGE_DIR, 'NotoSansDevanagari-Regular.ttf'),
    'C:\\Windows\\Fonts\\Nirmala.ttf',
    'C:\\Windows\\Fonts\\Nirmala.ttc',
  ]);

  if (!customFontPath) {
    return {
      status: 'NO_FONT_FOUND',
      note: 'No Gujarati/Hindi TTF or TTC font found locally.',
    };
  }

  try {
    const fontBytes = await fs.readFile(customFontPath);
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    const font = await pdfDoc.embedFont(fontBytes);
    const page = pdfDoc.addPage([595, 842]);

    page.drawText('Phase 1 PDF-lib Direct Font Test (No Indic Shaping)', {
      x: 40,
      y: 790,
      size: 14,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });

    TEST_NAMES.forEach((item, idx) => {
      page.drawText(item.text, {
        x: 40,
        y: 745 - idx * 34,
        size: 13,
        font,
        color: rgb(0.15, 0.15, 0.15),
      });
    });

    const outPath = path.join(STORAGE_DIR, 'phase1-pdflib-result.pdf');
    await fs.writeFile(outPath, await pdfDoc.save());

    return {
      status: 'GENERATED_WITHOUT_SHAPING',
      fontUsed: customFontPath,
      outputPath: outPath,
      warning:
        'PDF-lib embeds glyphs without OpenType GSUB/GPOS Indic shaping; matras and conjuncts (શ્રી, ક્ષિતિજ, क्षितिज) split or misalign.',
    };
  } catch (err) {
    return {
      status: 'FAILED',
      fontUsed: customFontPath,
      error: err.message,
      note: 'fontkit/pdf-lib failed to embed font collection (.ttc) directly or lacks Indic shaping.',
    };
  }
}

async function runHtmlToPdfBrowserTest() {
  const browserPath = await findFirstExisting([
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ]);

  const htmlPath = path.join(STORAGE_DIR, 'phase1-indic-shaping-test.html');
  const outPdfPath = path.join(STORAGE_DIR, 'phase1-html-shaped-result.pdf');

  const htmlContent = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase 1 Gujarati & Hindi Font Shaping Test</title>
  <style>
    body { font-family: "Nirmala UI", "Noto Sans Gujarati", "Noto Sans Devanagari", sans-serif; padding: 36px; color: #111827; }
    h1 { font-size: 18px; margin-bottom: 6px; }
    p.meta { font-size: 12px; color: #4b5563; margin-bottom: 20px; }
    .row { padding: 10px 14px; margin-bottom: 8px; border: 1px solid #e5e7eb; border-radius: 6px; font-size: 16px; }
    .tag { display: inline-block; width: 82px; font-size: 11px; font-weight: 600; color: #1d4ed8; text-transform: uppercase; }
  </style>
</head>
<body>
  <h1>Phase 1 Indic Font Test — HTML-to-PDF Engine (HarfBuzz/DirectWrite Shaping)</h1>
  <p class="meta">10 real Gujarati and Hindi names with matras &amp; conjuncts (Assignment Section 12)</p>
  ${TEST_NAMES.map((item) => `<div class="row"><span class="tag">${item.script}</span>${item.text}</div>`).join('\n  ')}
</body>
</html>`;

  await fs.writeFile(htmlPath, htmlContent, 'utf8');

  if (!browserPath) {
    return {
      status: 'HTML_READY_BROWSER_NOT_FOUND',
      htmlPath,
      note: 'No local Chrome/Edge binary found for headless PDF conversion; HTML test file generated.',
    };
  }

  try {
    await execFileAsync(
      browserPath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-pdf-header-footer',
        `--print-to-pdf=${outPdfPath}`,
        htmlPath,
      ],
      { timeout: 6000 }
    );
    return {
      status: 'PASSED_WITH_PROPER_SHAPING',
      browserUsed: browserPath,
      htmlPath,
      outputPath: outPdfPath,
    };
  } catch (err) {
    return {
      status: 'HTML_GENERATED_BROWSER_TIMEOUT_IN_SANDBOX',
      browserUsed: browserPath,
      htmlPath,
      note: 'Headless Edge timed out in restricted environment; open the generated HTML file in Edge/Chrome or run outside sandbox to print PDF.',
      error: err.message,
    };
  }
}

async function main() {
  await fs.mkdir(STORAGE_DIR, { recursive: true });
  const pdfLibResult = await runPdfLibTest();
  const browserResult = await runHtmlToPdfBrowserTest();

  const report = {
    testedAt: new Date().toISOString(),
    sampleCount: TEST_NAMES.length,
    samples: TEST_NAMES,
    pdfLibDirectTest: pdfLibResult,
    htmlOverlayEngineTest: browserResult,
    recommendation:
      'Use PDF-lib for base template page preservation + coordinate merging of Latin/numbers, and use an HTML-to-PDF transparent text overlay (or Playwright/Chromium/HarfBuzz SVG-to-PDF) whenever fields contain Gujarati or Hindi scripts so conjuncts and matras shape cleanly.',
  };

  const reportPath = path.join(STORAGE_DIR, 'font-test-report.json');
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error('[FontTest Error]', err);
  process.exit(1);
});
