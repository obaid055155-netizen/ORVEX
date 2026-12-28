import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Generates a cryptographically random RFC 3548 / RFC 4648 Base32 secret for TOTP.
 */
export function generateBase32Secret(length = 20): string {
  const bytes = crypto.randomBytes(length);
  let secret = '';
  for (let i = 0; i < bytes.length; i++) {
    secret += BASE32_ALPHABET[bytes[i] % 32];
  }
  return secret;
}

function base32ToBuffer(base32: string): Buffer {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (let i = 0; i < clean.length; i++) {
    const val = BASE32_ALPHABET.indexOf(clean[i]);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.substring(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

/**
 * Generates an RFC 6238 TOTP 6-digit code.
 */
export function generateTotp(secret: string, timeStep = 30, offsetSteps = 0): string {
  const key = base32ToBuffer(secret);
  if (key.length === 0) return '';
  const epoch = Math.floor(Date.now() / 1000);
  const time = Math.floor(epoch / timeStep) + offsetSteps;
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(time));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, '0');
}

/**
 * Validates a 6-digit TOTP code with +/- 1 step drift tolerance (90s window).
 */
export function verifyTotp(secret: string, code: string): boolean {
  if (!secret || typeof secret !== 'string') return false;
  if (!code || typeof code !== 'string') return false;
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) return false;

  for (const offset of [0, -1, 1]) {
    const expected = generateTotp(secret, 30, offset);
    if (!expected) continue;
    try {
      if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(cleanCode))) {
        return true;
      }
    } catch {
      // Buffer length mismatch
    }
  }
  return false;
}

/**
 * Builds an otpauth:// URI suitable for authenticator apps.
 */
export function buildOtpAuthUri(email: string, secret: string, issuer = 'ORVEX'): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`;
  const encIssuer = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encIssuer}&algorithm=SHA1&digits=6&period=30`;
}
