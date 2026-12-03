import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Password hashing with scrypt (built into Node, no native add-ons).
 * Stored format: scrypt$N$r$p$saltB64$hashB64 so parameters can be raised later.
 */
const N = 2 ** 16;
const R = 8;
const P = 1;
const KEYLEN = 64;
const MAXMEM = 256 * 1024 * 1024;

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** Admins use the default (2^16). Players use 2^15: still strong, half the memory per login under load. */
export const PLAYER_SCRYPT_N = 2 ** 15;

export async function hashPassword(password: string, cost: number = N): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEYLEN, { N: cost, r: R, p: P, maxmem: MAXMEM });
  return ['scrypt', cost, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hashB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: MAXMEM,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Minimum rules for admin passwords. Returns an error message or null. */
export function passwordProblem(password: string): string | null {
  if (password.length < 12) return 'Password must be at least 12 characters';
  if (password.length > 200) return 'Password is too long';
  if (!/[a-z]/i.test(password) || !/[0-9]/.test(password)) return 'Password must contain letters and numbers';
  return null;
}

/** Letters and digits that can't be mistaken for each other (no 0/O/o, 1/l/I). */
const READABLE = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

/**
 * Random temporary password that is easy to read off a screen and type, e.g. "Kq7m-x4Pt-9hWz-Rb3n"
 * (4 groups of 4, ≈ 92 bits). Always has letters and digits.
 */
export function generatePassword(): string {
  for (;;) {
    let out = '';
    while (out.length < 16) {
      // Rejection sampling: no bias towards the first characters of the alphabet.
      for (const b of randomBytes(32)) if (b < 216 && out.length < 16) out += READABLE[b % 54];
    }
    const pw = out.match(/.{4}/g)!.join('-');
    if (/[0-9]/.test(pw) && /[a-z]/i.test(pw)) return pw;
  }
}
