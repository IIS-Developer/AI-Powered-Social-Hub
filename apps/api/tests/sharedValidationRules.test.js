import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  allOrNone,
  checkPasswordNotIdentical,
  dateRangeSchema,
  dateSchema,
  dependsOn,
  distinct,
  emailSchema,
  enumOf,
  escapeIlikeWildcards,
  fieldKeySchema,
  filenamePatternSchema,
  filenameSchema,
  futureDateTimeSchema,
  hexColorSchema,
  idListSchema,
  idParamSchema,
  jsonObjectSchema,
  mobileSchema,
  multilineMessageSchema,
  organizationNameSchema,
  paginationSchema,
  passwordSchema,
  percentageSchema,
  personNameSchema,
  placeholderTextSchema,
  positiveIdSchema,
  ratioSchema,
  requireIfPresent,
  rulesFor,
  searchQuerySchema,
  semverSchema,
  slugSchema,
  sortBySchema,
  sortOrderSchema,
  toAntdRules,
  urlSchema,
  cssSizeSchema,
} from '@social-hub/shared';

test('email, mobile, slug, and name validators handle Unicode, whitespace, and boundaries', () => {
  assert.equal(emailSchema.parse('  Admin@Example.COM  '), 'admin@example.com');
  assert.equal(emailSchema.safeParse('not-an-email').success, false);
  assert.equal(emailSchema.safeParse(`${'a'.repeat(250)}@x.com`).success, false);

  assert.equal(mobileSchema.parse('9876543210'), '919876543210');
  assert.equal(mobileSchema.parse('09876543210'), '919876543210');
  assert.equal(mobileSchema.safeParse('12345').success, false);

  // Unicode names (Hindi, Gujarati, accents)
  assert.equal(personNameSchema.parse('  आरव पटेल  '), 'आरव पटेल');
  assert.equal(personNameSchema.parse('કરણ ભાજીવાલા'), 'કરણ ભાજીવાલા');
  assert.equal(personNameSchema.parse('José María'), 'José María');
  assert.equal(personNameSchema.safeParse('<script>alert(1)</script>').success, false);
  assert.equal(personNameSchema.safeParse('bad\u0000name').success, false);
  assert.equal(organizationNameSchema.parse('श्री गणेश ट्रेडर्स'), 'श्री गणेश ट्रेडर्स');

  assert.equal(slugSchema.parse('  My-Shop-1  '), 'my-shop-1');
  assert.equal(slugSchema.safeParse('admin').success, false);
  assert.equal(slugSchema.safeParse('bad--slug').success, false);
});

test('password policy, placeholders, filenames, and search escaping', () => {
  assert.equal(passwordSchema.safeParse('Short1').success, false);
  assert.equal(passwordSchema.safeParse('Str0ngPass9').success, true);
  assert.equal(passwordSchema.safeParse('Str0ngPass9!').success, true);
  assert.equal(passwordSchema.safeParse('password123').success, false);
  assert.equal(passwordSchema.safeParse('12345678').success, false);
  assert.ok(checkPasswordNotIdentical('user@x.com', { email: 'user@x.com' }));

  const tpl = placeholderTextSchema({ knownTags: ['full_name', 'city'] });
  assert.equal(tpl.safeParse('नमस्ते {full_name}, {city}!').success, true);
  assert.equal(tpl.safeParse('Hello {unknown}').success, false);
  assert.equal(tpl.safeParse('Unclosed {full_name').success, false);
  assert.equal(tpl.safeParse('Empty {}').success, false);

  assert.equal(filenameSchema.safeParse('report_2027.pdf').success, true);
  assert.equal(filenameSchema.safeParse('../secret.pdf').success, false);
  assert.equal(filenameSchema.safeParse('CON.pdf').success, false);
  assert.equal(filenamePatternSchema(['full_name']).safeParse('invite_{full_name}.pdf').success, true);
  assert.equal(filenamePatternSchema(['full_name']).safeParse('../{full_name}.pdf').success, false);

  assert.equal(escapeIlikeWildcards('100%_test\\'), '100\\%\\_test\\\\');
  assert.equal(searchQuerySchema.parse('  hello  '), 'hello');
  assert.equal(searchQuerySchema.safeParse('a'.repeat(101)).success, false);
});

test('numeric, date, url, semver, hex, css, json, pagination, and id validators', () => {
  assert.equal(percentageSchema.safeParse(100).success, true);
  assert.equal(percentageSchema.safeParse(101).success, false);
  assert.equal(ratioSchema.safeParse(0.5).success, true);
  assert.equal(ratioSchema.safeParse(1.1).success, false);
  assert.equal(positiveIdSchema.parse('42'), 42);
  assert.equal(positiveIdSchema.safeParse(0).success, false);
  assert.equal(idParamSchema.safeParse({ id: 'abc' }).success, false);
  assert.equal(idListSchema(3).safeParse([1, 2, 3, 4]).success, false);

  assert.equal(enumOf(['a', 'b']).safeParse('a').success, true);
  assert.equal(enumOf(['a', 'b']).safeParse('c').success, false);
  assert.equal(urlSchema.safeParse('https://example.com/a.png').success, true);
  assert.equal(urlSchema.safeParse('javascript:alert(1)').success, false);

  assert.equal(dateSchema.safeParse('2027-02-29').success, false);
  assert.equal(dateSchema.safeParse('2028-02-29').success, true);
  assert.equal(dateRangeSchema.safeParse({ startDate: '2027-01-10', endDate: '2027-01-05' }).success, false);
  const futureIso = new Date(Date.now() + 3600_000).toISOString();
  assert.equal(futureDateTimeSchema().safeParse(futureIso).success, true);
  assert.equal(futureDateTimeSchema().safeParse('2020-01-01T00:00:00Z').success, false);

  assert.equal(semverSchema.safeParse('1.5.0').success, true);
  assert.equal(semverSchema.safeParse('v1.5').success, false);
  assert.equal(hexColorSchema.safeParse('#4B34B0').success, true);
  assert.equal(hexColorSchema.safeParse('red').success, false);
  assert.equal(cssSizeSchema.safeParse('14px').success, true);
  assert.equal(fieldKeySchema.safeParse('ward_number').success, true);
  assert.equal(fieldKeySchema.safeParse('1invalid').success, false);

  assert.equal(paginationSchema.parse({ page: '2', pageSize: '50' }).pageSize, 50);
  assert.equal(paginationSchema.safeParse({ page: 0, pageSize: 101 }).success, false);
  assert.equal(sortBySchema(['name', 'created_at'], 'created_at').parse('DROP TABLE'), 'created_at');
  assert.equal(sortOrderSchema.parse('ASC'), 'asc');

  assert.equal(jsonObjectSchema({ maxDepth: 2 }).safeParse({ a: { b: { c: 1 } } }).success, false);
});

test('cross-field helpers and toAntdRules work end-to-end', async () => {
  const schema = z
    .object({
      a: z.string().optional(),
      b: z.string().optional(),
      c: z.string().optional(),
      flag: z.boolean().optional(),
    })
    .superRefine((d, ctx) => {
      allOrNone(d, ['a', 'b'], ctx, 'Provide both a and b');
      requireIfPresent(d, 'a', ['c'], ctx, 'c required with a');
      distinct(d, 'a', 'b', ctx, 'a and b must differ');
      dependsOn(d, 'c', (x) => Boolean(x.flag), ctx, 'c required when flag is true');
    });

  assert.equal(schema.safeParse({ a: 'x' }).success, false);
  assert.equal(schema.safeParse({ a: 'x', b: 'x', c: 'y' }).success, false);
  assert.equal(schema.safeParse({ flag: true }).success, false);
  assert.equal(schema.safeParse({ a: 'x', b: 'y', c: 'z', flag: true }).success, true);

  const antdRules = rulesFor('email', { required: true });
  assert.equal(antdRules.length, 2);
  await assert.rejects(() => antdRules[1].validator({}, 'bad-email'));
  await assert.doesNotReject(() => antdRules[1].validator({}, 'ok@example.com'));
  const customRules = toAntdRules(semverSchema, { required: false });
  await assert.doesNotReject(() => customRules[0].validator({}, ''));
});
