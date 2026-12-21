import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { isLikelyDummyPhone, parseImportFlags } from '../src/modules/contacts/contacts.routes.js';
import { renderTemplateBody } from '../src/modules/campaigns/campaigns.routes.js';
import { renderPersonalizedPdf } from '../src/modules/pdf-generation/pdfRenderer.service.js';
import { normalizeWhatsappDigits } from '../src/modules/whatsapp/whatsappProvider.adapter.js';

test('Phone normalization and dummy number detection handle 10-digit and repeating patterns', () => {
  assert.equal(normalizeWhatsappDigits('9876543214', '91'), '919876543214');
  assert.equal(normalizeWhatsappDigits('+91 98765-43214', '91'), '919876543214');
  assert.equal(isLikelyDummyPhone('918787878787'), true);
  assert.equal(isLikelyDummyPhone('9999999999'), true);
  assert.equal(isLikelyDummyPhone('919876543214'), false);
});

test('Excel import flags default missing or unrecognized values to consented & not opted out', () => {
  assert.deepEqual(parseImportFlags({}), { isOptedOut: false, consentGiven: true });
  assert.deepEqual(parseImportFlags({ opted_out: 'maybe', consent: 'unknown' }), {
    isOptedOut: false,
    consentGiven: true,
  });
  assert.deepEqual(parseImportFlags({ is_opted_out: 'YES', consent_given: 'false' }), {
    isOptedOut: true,
    consentGiven: false,
  });
});

test('Campaign template rendering resolves core + custom_data keys and clears missing placeholders', () => {
  const out = renderTemplateBody(
    'Hi {full_name} ({email}), Ward: {Ward Number}, Booth: {booth_number}, Missing: {unknown_key}',
    {
      full_name: 'Karan Mehta',
      email: 'kiran.demo@example.com',
      custom_data: { ward_number: 'Ward 12', booth_number: 'Booth 05' },
    }
  );
  assert.equal(out, 'Hi Karan Mehta (kiran.demo@example.com), Ward: Ward 12, Booth: Booth 05, Missing: ');
});

test('PDF rendering wraps long values and fits short values without throwing or clipping', async () => {
  const srcDoc = await PDFDocument.create();
  srcDoc.addPage([595, 842]);
  const templateBytes = Buffer.from(await srcDoc.save());

  const { pdfBytes, renderedValues } = await renderPersonalizedPdf({
    templateBytes,
    mappings: [
      {
        id: 1,
        field_key: 'ward_number',
        display_label: 'Ward',
        source_mode: 'dynamic_field',
        page_number: 1,
        x_ratio: 0.1,
        y_ratio: 0.2,
        width_ratio: 0.25,
        height_ratio: 0.08,
        font_size: 16,
        alignment: 'center',
        word_wrap: true,
        fit_to_box: true,
      },
      {
        id: 2,
        field_key: 'voting_location',
        display_label: 'Voting Location',
        source_mode: 'dynamic_field',
        page_number: 1,
        x_ratio: 0.1,
        y_ratio: 0.35,
        width_ratio: 0.3,
        height_ratio: 0.1,
        font_size: 16,
        alignment: 'left',
        word_wrap: true,
        fit_to_box: true,
      },
    ],
    rowData: {
      ward_number: '12',
      voting_location: 'Municipal Library Hall, West Gate',
    },
  });

  assert.ok(pdfBytes.length > 0);
  assert.equal(renderedValues.ward_number, '12');
  assert.equal(renderedValues.voting_location, 'Municipal Library Hall, West Gate');
});
