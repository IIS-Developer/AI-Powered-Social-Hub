'use client';

/**
 * Shared Ant Design v5 form error & validation helpers.
 * Maps structured API 409/400 errors onto exact <Form.Item> fields and scrolls to the first error.
 */

export const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PHONE_REGEX = /^\+?[0-9\s-]{8,16}$/;

function mapFieldName(rawField, fieldMap = {}) {
  const key = String(rawField || '').trim();
  if (!key) return null;
  if (Object.prototype.hasOwnProperty.call(fieldMap, key)) {
    return fieldMap[key];
  }
  return key;
}

/**
 * Applies API error fields (`err.field`, `err.details`, or `err.response.data.error`)
 * directly onto an Ant Design Form instance.
 *
 * @param {import('antd').FormInstance} form
 * @param {any} err
 * @param {Record<string, string>} [fieldMap]
 * @returns {boolean} true if at least one field error was applied
 */
export function applyFormApiErrors(form, err, fieldMap = {}) {
  if (!form || typeof form.setFields !== 'function' || !err) {
    return false;
  }

  const apiErr = err?.response?.data?.error || err;
  const fieldMessages = new Map();

  const directField = apiErr?.field || apiErr?.details?.field || err?.field;
  const directMessage = apiErr?.message || err?.message;
  if (directField && directMessage) {
    const mapped = mapFieldName(directField, fieldMap);
    if (mapped) {
      fieldMessages.set(mapped, [String(directMessage)]);
    }
  }

  const details = Array.isArray(apiErr?.details)
    ? apiErr.details
    : Array.isArray(err?.details)
      ? err.details
      : [];

  for (const item of details) {
    const rawKey = item?.field || item?.path;
    const msg = item?.message;
    if (!rawKey || !msg) continue;
    const mapped = mapFieldName(rawKey, fieldMap);
    if (!mapped) continue;
    const existing = fieldMessages.get(mapped) || [];
    if (!existing.includes(String(msg))) {
      existing.push(String(msg));
      fieldMessages.set(mapped, existing);
    }
  }

  if (fieldMessages.size === 0) {
    return false;
  }

  const entries = Array.from(fieldMessages.entries()).map(([name, errors]) => ({
    name,
    errors,
  }));
  form.setFields(entries);

  const firstField = entries[0]?.name;
  if (firstField && typeof form.scrollToField === 'function') {
    try {
      form.scrollToField(firstField, { behavior: 'smooth', block: 'center' });
    } catch {
      // ignore if field is not mounted in DOM
    }
  }

  return true;
}

/**
 * Normalizes string fields on an object by trimming leading/trailing whitespace.
 */
export function trimFormValues(values = {}) {
  const out = {};
  for (const [k, v] of Object.entries(values || {})) {
    out[k] = typeof v === 'string' ? v.trim() : v;
  }
  return out;
}
