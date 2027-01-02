import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;
// Precomputed cost-12 hash used for constant-time dummy verification when a user does not exist.
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEe.6R1t9xH3Q5l6P8pW9z3M6T4k3oY8q7G';

export async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
}

export async function verifyPassword(plainPassword, passwordHash) {
  if (!passwordHash || !passwordHash.startsWith('$2')) return false;
  return bcrypt.compare(plainPassword, passwordHash);
}

export async function verifyDummyPassword(plainPassword) {
  return bcrypt.compare(String(plainPassword || ''), DUMMY_BCRYPT_HASH);
}

export function needsPasswordRehash(passwordHash) {
  const m = String(passwordHash || '').match(/^\$2[aby]\$(\d{2})\$/);
  if (!m) return false;
  return Number(m[1]) < SALT_ROUNDS;
}
