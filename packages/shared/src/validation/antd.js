import {
  dateSchema,
  emailSchema,
  fieldKeySchema,
  filenamePatternSchema,
  filenameSchema,
  hexColorSchema,
  integerRangeSchema,
  mobileSchema,
  multilineMessageSchema,
  organizationNameSchema,
  passwordSchema,
  percentageSchema,
  personNameSchema,
  placeholderTextSchema,
  positiveIdSchema,
  ratioSchema,
  searchQuerySchema,
  semverSchema,
  slugSchema,
  textSchema,
  urlSchema,
} from './rules.js';
import { usernameSchema } from './auth.schema.js';

export function toAntdRules(zodSchema, { required = false, requiredMessage = 'This field is required.' } = {}) {
  const rules = [];
  if (required) {
    rules.push({ required: true, whitespace: true, message: requiredMessage });
  }
  rules.push({
    validator(_, value) {
      const empty = value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
      if (empty) {
        return required ? Promise.reject(new Error(requiredMessage)) : Promise.resolve();
      }
      const parsed = zodSchema.safeParse(value);
      if (parsed.success) return Promise.resolve();
      const msg = parsed.error?.issues?.[0]?.message || 'Invalid value.';
      return Promise.reject(new Error(msg));
    },
  });
  return rules;
}

export const SHARED_RULE_REGISTRY = {
  email: { schema: emailSchema, description: 'Valid email address, trimmed & lowercased, max 255 chars.' },
  mobile: { schema: mobileSchema, description: '10 to 15 digit phone number (10-digit Indian normalized to 91XXXXXXXXXX).' },
  personName: { schema: personNameSchema, description: 'Person name, 1 to 120 chars, Unicode supported, no HTML/control chars.' },
  organizationName: { schema: organizationNameSchema, description: 'Organization name, 2 to 150 chars, Unicode supported.' },
  slug: { schema: slugSchema, description: 'Workspace slug, 2 to 64 lowercase alphanumeric/hyphen chars, reserved words blocked.' },
  username: { schema: usernameSchema, description: 'Global username, 3 to 30 lowercase chars, reserved words blocked.' },
  password: { schema: passwordSchema, description: '8 to 72 chars with at least one letter and one digit, common passwords blocked.' },
  url: { schema: urlSchema, description: 'HTTP/HTTPS URL, max 2048 chars.' },
  date: { schema: dateSchema, description: 'Valid calendar date in YYYY-MM-DD format.' },
  semver: { schema: semverSchema, description: 'Semantic version (e.g. 1.4.0).' },
  hexColor: { schema: hexColorSchema, description: 'Hex color (#RGB or #RRGGBB).' },
  fieldKey: { schema: fieldKeySchema, description: 'Dynamic field key: ^[a-z][a-z0-9_]{1,49}$.' },
  filename: { schema: filenameSchema, description: 'Safe filename without slashes, traversal, or reserved OS names.' },
  filenamePattern: { schema: filenamePatternSchema(), description: 'Safe filename pattern with balanced {tag} placeholders.' },
  searchQuery: { schema: searchQuerySchema, description: 'Search string, trimmed, max 100 chars.' },
  multilineMessage: { schema: multilineMessageSchema(), description: 'Message text up to 4096 chars without control characters.' },
  placeholderText: { schema: placeholderTextSchema(), description: 'Template text with balanced {tag} placeholders.' },
  positiveId: { schema: positiveIdSchema, description: 'Positive integer ID >= 1.' },
  percentage: { schema: percentageSchema, description: 'Numeric percentage 0 to 100.' },
  ratio: { schema: ratioSchema, description: 'Normalized coordinate/ratio 0 to 1.' },
  shortText: { schema: textSchema(1, 120, 'Text'), description: 'Single-line text, 1 to 120 chars.' },
  titleText: { schema: textSchema(1, 200, 'Title'), description: 'Title text, 1 to 200 chars.' },
  fontSizePt: { schema: integerRangeSchema(6, 72, 'Font size'), description: 'PDF font size 6 to 72 pt.' },
};

export function rulesFor(ruleKey, opts = {}) {
  const entry = SHARED_RULE_REGISTRY[ruleKey];
  if (!entry) {
    throw new Error(`Unknown shared validation rule key: "${ruleKey}"`);
  }
  return toAntdRules(entry.schema, opts);
}
