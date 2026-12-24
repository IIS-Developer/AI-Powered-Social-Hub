import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const execFileAsync = promisify(execFile);

function hexToRgbColor(hex) {
  const clean = String(hex || '#111827').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return rgb(0.07, 0.09, 0.15);
  }
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

function normalizeKey(str) {
  return String(str ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function hasNonWinAnsi(text) {
  // Printable ASCII + Latin-1 supplement subset safe for StandardFonts.Helvetica
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code > 255 && ![0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026].includes(code)) {
      return true;
    }
  }
  return false;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export async function findBrowserBinary() {
  const candidates = [
    process.env.CHROMIUM_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);

  for (const p of candidates) {
    try {
      await fs.access(p);
      return p;
    } catch {
      // continue
    }
  }
  return null;
}

export function resolveFieldText(mapping, rowData = {}, columnMapping = {}) {
  const mode = mapping.source_mode || 'dynamic_field';
  if (mode === 'manual_entry') {
    return String(mapping.default_manual_value ?? '');
  }

  const mappedCol = columnMapping?.[mapping.field_key];
  if (mappedCol && rowData[mappedCol] !== undefined && rowData[mappedCol] !== '') {
    return String(rowData[mappedCol]);
  }

  if (rowData[mapping.field_key] !== undefined && rowData[mapping.field_key] !== '') {
    return String(rowData[mapping.field_key]);
  }

  const targetNorm = normalizeKey(mapping.field_key);
  const labelNorm = normalizeKey(mapping.display_label);
  for (const [k, v] of Object.entries(rowData)) {
    const kn = normalizeKey(k);
    if ((kn === targetNorm || (labelNorm && kn === labelNorm)) && v !== undefined && v !== '') {
      return String(v);
    }
  }

  if (mode === 'hybrid' && mapping.default_manual_value) {
    return String(mapping.default_manual_value);
  }
  return String(mapping.default_manual_value ?? '');
}

async function renderIndicOverlayPdf(pagesMeta, placedPerPage) {
  const browser = await findBrowserBinary();
  if (!browser) return null;

  const tmpId = crypto.randomUUID();
  const htmlPath = path.join(os.tmpdir(), `socialhub-overlay-${tmpId}.html`);
  const pdfPath = path.join(os.tmpdir(), `socialhub-overlay-${tmpId}.pdf`);

  const pagesHtml = pagesMeta
    .map((pg, idx) => {
      const items = placedPerPage.get(idx + 1) || [];
      return `<div class="page" style="width:${pg.width}pt;height:${pg.height}pt;">
        ${items
          .map(
            ({ mapping, text }) => `
          <div class="box" data-fit="${mapping.fit_to_box !== false ? '1' : '0'}" style="
            left:${Number(mapping.x_ratio) * 100}%;
            top:${Number(mapping.y_ratio) * 100}%;
            width:${Number(mapping.width_ratio) * 100}%;
            height:${Number(mapping.height_ratio) * 100}%;
            font-size:${Number(mapping.font_size || 14)}pt;
            color:${escapeHtml(mapping.font_color || '#111827')};
            text-align:${escapeHtml(mapping.alignment || 'left')};
            justify-content:${mapping.alignment === 'center' ? 'center' : mapping.alignment === 'right' ? 'flex-end' : 'flex-start'};
            white-space:${mapping.word_wrap === false ? 'nowrap' : 'normal'};
          ">${escapeHtml(text)}</div>`
          )
          .join('')}
      </div>`;
    })
    .join('');

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { margin: 0; }
  html, body { margin: 0; padding: 0; background: transparent; }
  .page { position: relative; overflow: hidden; page-break-after: always; background: transparent; font-family: "Nirmala UI", "Noto Sans Gujarati", "Noto Sans Devanagari", sans-serif; }
  .page:last-child { page-break-after: auto; }
  .box { position: absolute; display: flex; align-items: center; padding: 2pt 4pt; box-sizing: border-box; font-weight: 600; line-height: 1.25; }
</style>
</head>
<body>${pagesHtml}
<script>
  document.querySelectorAll('.box[data-fit="1"]').forEach(function(el) {
    var size = parseFloat(getComputedStyle(el).fontSize) || 14;
    while ((el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) && size > 7) {
      size -= 0.5;
      el.style.fontSize = size + 'px';
    }
  });
</script>
</body>
</html>`;

  try {
    await fs.writeFile(htmlPath, html, 'utf8');
    await execFileAsync(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-pdf-header-footer',
        '--print-to-pdf-no-header',
        `--print-to-pdf=${pdfPath}`,
        htmlPath,
      ],
      { timeout: 10000 }
    );
    const bytes = await fs.readFile(pdfPath);
    return bytes;
  } catch {
    return null;
  } finally {
    await fs.unlink(htmlPath).catch(() => {});
    await fs.unlink(pdfPath).catch(() => {});
  }
}

/**
 * Renders personalized values onto an existing multi-page PDF template while preserving all pages.
 */
export async function renderPersonalizedPdf({ templateBytes, mappings, rowData = {}, columnMapping = {} }) {
  const pdfDoc = await PDFDocument.load(templateBytes);
  const pages = pdfDoc.getPages();
  const fonts = {
    Helvetica: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    NotoSans: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    TimesRoman: await pdfDoc.embedFont(StandardFonts.TimesRomanBold),
    Courier: await pdfDoc.embedFont(StandardFonts.CourierBold),
  };

  const renderedValues = {};
  const indicEntriesByPage = new Map();

  for (const mapping of mappings) {
    if (mapping.is_active === false) continue;
    const pageIndex = Math.max(0, Math.min(pages.length - 1, Number(mapping.page_number || 1) - 1));
    const page = pages[pageIndex];
    const { width: pageWidth, height: pageHeight } = page.getSize();

    const text = resolveFieldText(mapping, rowData, columnMapping);
    renderedValues[mapping.field_key || `box_${mapping.id}`] = text;
    if (!text) continue;

    if (hasNonWinAnsi(text)) {
      const pNum = pageIndex + 1;
      if (!indicEntriesByPage.has(pNum)) indicEntriesByPage.set(pNum, []);
      indicEntriesByPage.get(pNum).push({ mapping, text });
      continue;
    }

    const activeFont = fonts[mapping.font_family] || fonts.Helvetica;
    const boxX = Number(mapping.x_ratio) * pageWidth;
    const boxW = Number(mapping.width_ratio) * pageWidth;
    const boxH = Number(mapping.height_ratio) * pageHeight;
    const boxTopY = pageHeight - Number(mapping.y_ratio) * pageHeight;
    const usableW = Math.max(24, boxW - 8);

    const wrapParagraphs = (rawStr, size) => {
      const paragraphs = String(rawStr).split(/\r?\n/);
      if (mapping.word_wrap === false) return paragraphs;
      const out = [];
      for (const para of paragraphs) {
        const words = para.split(/\s+/).filter(Boolean);
        if (words.length === 0) {
          out.push('');
          continue;
        }
        let current = words[0];
        for (let w = 1; w < words.length; w += 1) {
          const candidate = `${current} ${words[w]}`;
          if (activeFont.widthOfTextAtSize(candidate, size) <= usableW) {
            current = candidate;
          } else {
            out.push(current);
            current = words[w];
          }
        }
        out.push(current);
      }
      return out;
    };

    let fontSize = Number(mapping.font_size || 14);
    let wrappedLines = wrapParagraphs(text, fontSize);
    if (mapping.fit_to_box !== false) {
      while (fontSize > 7) {
        const widest = wrappedLines.reduce(
          (maxW, l) => Math.max(maxW, activeFont.widthOfTextAtSize(l, fontSize)),
          0
        );
        const neededH = wrappedLines.length * fontSize * 1.3;
        if (widest <= usableW && neededH <= boxH - 2) break;
        fontSize -= 0.5;
        wrappedLines = wrapParagraphs(text, fontSize);
      }
    }

    const lineGap = fontSize * 1.3;
    const totalBlockH = wrappedLines.length * lineGap;
    const firstLineY = boxTopY - Math.max(fontSize, (boxH - totalBlockH) / 2 + fontSize * 0.85);
    const color = hexToRgbColor(mapping.font_color);

    wrappedLines.forEach((lineText, idx) => {
      if (!lineText) return;
      const lineWidth = activeFont.widthOfTextAtSize(lineText, fontSize);
      let drawX = boxX + 4;
      if (mapping.alignment === 'center') {
        drawX = boxX + Math.max(0, (boxW - lineWidth) / 2);
      } else if (mapping.alignment === 'right') {
        drawX = boxX + Math.max(0, boxW - lineWidth - 4);
      }
      const drawY = Math.max(8, firstLineY - idx * lineGap);
      page.drawText(lineText, {
        x: drawX,
        y: drawY,
        size: fontSize,
        font: activeFont,
        color,
      });
    });
  }

  if (indicEntriesByPage.size > 0) {
    const pagesMeta = pages.map((p) => p.getSize());
    const overlayBytes = await renderIndicOverlayPdf(pagesMeta, indicEntriesByPage);
    if (overlayBytes) {
      const overlayDoc = await PDFDocument.load(overlayBytes);
      const overlayPages = await pdfDoc.embedPdf(overlayDoc);
      for (const [pNum] of indicEntriesByPage.entries()) {
        const idx = pNum - 1;
        if (overlayPages[idx]) {
          pages[idx].drawPage(overlayPages[idx], { x: 0, y: 0 });
        }
      }
    } else {
      // Fallback if headless browser is unavailable in restricted environment
      for (const [pNum, items] of indicEntriesByPage.entries()) {
        const page = pages[pNum - 1];
        const { width: pageWidth, height: pageHeight } = page.getSize();
        for (const { mapping, text } of items) {
          const asciiSafe = text.replace(/[^\x20-\x7E]/g, '?');
          page.drawText(asciiSafe, {
            x: Number(mapping.x_ratio) * pageWidth + 4,
            y: pageHeight - Number(mapping.y_ratio) * pageHeight - Number(mapping.font_size || 14),
            size: Number(mapping.font_size || 14),
            font: fonts.Helvetica,
            color: hexToRgbColor(mapping.font_color),
          });
        }
      }
    }
  }

  const outBytes = await pdfDoc.save();
  return { pdfBytes: Buffer.from(outBytes), renderedValues };
}