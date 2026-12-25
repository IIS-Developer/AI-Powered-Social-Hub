import { AppError } from '../utils/appError.js';

export const SUPPORTED_TEMPLATE_LANGUAGES = ['en', 'hi', 'gu'];

const LANG_LABELS = {
  en: 'English',
  hi: 'Hindi (Devanagari script)',
  gu: 'Gujarati (Gujarati script)',
};

/**
 * Masks `{placeholder}` tokens as `[[VAR_0]]`, `[[VAR_1]]`, ... so translation
 * models do not translate or alter variable names.
 */
export function maskPlaceholders(text) {
  const tokens = [];
  const maskedText = String(text || '').replace(/\{[^{}\r\n]+\}/g, (match) => {
    const idx = tokens.length;
    tokens.push(match);
    return `[[VAR_${idx}]]`;
  });
  return { maskedText, tokens };
}

/**
 * Restores `[[VAR_N]]` markers back into their original `{placeholder}` tokens
 * and reports any tokens that were dropped by the translator.
 */
export function restoreAndCheckPlaceholders(translatedText, tokens = []) {
  let restored = String(translatedText || '');
  const missingSet = new Set();

  tokens.forEach((token, idx) => {
    const pattern = new RegExp(`\\[\\[\\s*VAR_${idx}\\s*\\]\\]`, 'gi');
    if (pattern.test(restored)) {
      restored = restored.replace(pattern, token);
    } else if (!restored.includes(token)) {
      missingSet.add(token);
    }
  });

  // Also verify every original token appears in the final text
  for (const token of tokens) {
    if (!restored.includes(token)) {
      missingSet.add(token);
    }
  }

  return {
    text: restored.trim(),
    missingPlaceholders: Array.from(missingSet),
  };
}

async function translateWithGemini({ maskedText, sourceLang, targetLang, apiKey }) {
  const model = (process.env.GEMINI_TRANSLATE_MODEL || 'gemini-2.0-flash').trim();
  const targetLabel = LANG_LABELS[targetLang] || targetLang;
  const sourceLabel = LANG_LABELS[sourceLang] || sourceLang;

  const prompt = [
    `Translate the following WhatsApp message template from ${sourceLabel} to ${targetLabel}.`,
    'Rules:',
    '1. Preserve every placeholder token like [[VAR_0]], [[VAR_1]] verbatim in its natural grammatical position. Do NOT translate, rename, or remove [[VAR_N]] tokens.',
    '2. Preserve line breaks and punctuation style.',
    '3. Return ONLY the translated message text, with no quotes, markdown fences, or explanations.',
    '',
    maskedText,
  ].join('\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2 },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Gemini API HTTP ${res.status}: ${detail.slice(0, 200)}`);
  }

  const data = await res.json();
  const output = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!output || !String(output).trim()) {
    throw new Error('Gemini API returned empty translation.');
  }
  return String(output).trim();
}

async function translateWithGoogle({ maskedText, sourceLang, targetLang, apiKey }) {
  const url = `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      q: maskedText,
      source: sourceLang,
      target: targetLang,
      format: 'text',
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Google Translate HTTP ${res.status}: ${detail.slice(0, 200)}`);
  }

  const data = await res.json();
  const output = data?.data?.translations?.[0]?.translatedText;
  if (!output || !String(output).trim()) {
    throw new Error('Google Translate returned empty translation.');
  }
  return String(output).trim();
}

/**
 * Translates a message template while preserving `{placeholder}` variables.
 * Uses GEMINI_API_KEY primary, GOOGLE_TRANSLATE_API_KEY fallback, or throws 503 TRANSLATION_NOT_CONFIGURED.
 */
export async function translateTemplateText({ text, sourceLang = 'en', targetLang }) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new AppError('Template message cannot be empty.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  if (!SUPPORTED_TEMPLATE_LANGUAGES.includes(targetLang)) {
    throw new AppError('Unsupported target language.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  if (sourceLang === targetLang) {
    return { translatedText: cleanText, missingPlaceholders: [], provider: 'noop' };
  }

  const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const googleKey = String(process.env.GOOGLE_TRANSLATE_API_KEY || '').trim();

  if (!geminiKey && !googleKey) {
    throw new AppError(
      'Automatic translation is not configured on the server. You can still type or paste the translation manually.',
      { statusCode: 503, code: 'TRANSLATION_NOT_CONFIGURED' }
    );
  }

  const { maskedText, tokens } = maskPlaceholders(cleanText);
  let rawTranslated = '';
  let provider = '';

  if (geminiKey) {
    try {
      rawTranslated = await translateWithGemini({ maskedText, sourceLang, targetLang, apiKey: geminiKey });
      provider = 'gemini';
    } catch (err) {
      if (!googleKey) {
        throw new AppError(err.message || 'Translation failed.', {
          statusCode: 502,
          code: 'TRANSLATION_FAILED',
        });
      }
    }
  }

  if (!rawTranslated && googleKey) {
    try {
      rawTranslated = await translateWithGoogle({ maskedText, sourceLang, targetLang, apiKey: googleKey });
      provider = 'google_translate';
    } catch (err) {
      throw new AppError(err.message || 'Translation failed.', {
        statusCode: 502,
        code: 'TRANSLATION_FAILED',
      });
    }
  }

  const { text: restoredText, missingPlaceholders } = restoreAndCheckPlaceholders(rawTranslated, tokens);
  return {
    translatedText: restoredText,
    missingPlaceholders,
    provider,
  };
}
