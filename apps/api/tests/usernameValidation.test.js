import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeUsername,
  RESERVED_USERNAMES,
  suggestUsernameFromEmail,
  usernameSchema,
  validateUsernameFormat,
} from '@social-hub/shared';

test('normalizeUsername trims and lowercases input', () => {
  assert.equal(normalizeUsername('  Karan.Patel_01  '), 'karan.patel_01');
  assert.equal(normalizeUsername(''), '');
  assert.equal(normalizeUsername(null), '');
});

test('usernameSchema accepts valid usernames and rejects all invalid edge cases', () => {
  const valid = ['abc', 'karan.patel', 'user_1-2', 'a1b2c3', 'a'.repeat(30)];
  for (const v of valid) {
    const res = usernameSchema.safeParse(v);
    assert.equal(res.success, true, `Expected "${v}" to be valid`);
  }

  // Case-insensitive normalization
  assert.equal(usernameSchema.parse('  Karan.Patel  '), 'karan.patel');

  // Length boundaries: 2 and 31 chars
  assert.equal(usernameSchema.safeParse('ab').success, false);
  assert.equal(usernameSchema.safeParse('a'.repeat(31)).success, false);

  // Leading / trailing punctuation
  for (const bad of ['.abc', 'abc.', '_abc', 'abc_', '-abc', 'abc-']) {
    assert.equal(usernameSchema.safeParse(bad).success, false, `Expected "${bad}" to fail`);
  }

  // Consecutive punctuation
  for (const bad of ['a..b', 'a__b', 'a--b', 'a._b', 'a-.b']) {
    assert.equal(usernameSchema.safeParse(bad).success, false, `Expected "${bad}" to fail`);
  }

  // Spaces & unicode
  for (const bad of ['a b', 'karan patel', 'user@name', 'kärän', '🚀user']) {
    assert.equal(usernameSchema.safeParse(bad).success, false, `Expected "${bad}" to fail`);
  }

  // Reserved words in any case
  for (const r of RESERVED_USERNAMES) {
    assert.equal(usernameSchema.safeParse(r).success, false, `Expected reserved "${r}" to fail`);
    assert.equal(usernameSchema.safeParse(r.toUpperCase()).success, false, `Expected reserved "${r.toUpperCase()}" to fail`);
  }
});

test('suggestUsernameFromEmail produces valid usernames for hard edge cases', () => {
  const cases = [
    ['a@x.com', 'a00'],
    ['____@x.com', 'user'],
    ['Admin@x.com', 'admin1'],
    ['SUPERADMIN@x.com', 'superadmin1'],
    [`${'verylonglocalpart'.repeat(4)}@x.com`, 'verylonglocalpartverylonglocal'],
    ['kärän+test@x.com', 'k.r.n.test'],
    ['..foo__bar--baz..@x.com', 'foo.bar.baz'],
  ];

  for (const [email, expected] of cases) {
    const out = suggestUsernameFromEmail(email);
    assert.equal(out, expected, `For ${email}`);
    assert.equal(validateUsernameFormat(out), null, `Suggested "${out}" for ${email} must be valid`);
  }
});
