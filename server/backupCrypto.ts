import crypto from 'node:crypto';

export const BACKUP_ENVELOPE_FORMAT = 'orvex-encrypted-backup' as const;
export const BACKUP_ENVELOPE_VERSION = 1 as const;
export const BACKUP_SCHEMA_VERSION = 2 as const; // v2 = integer minor currency units
export const SUPPORTED_BACKUP_SCHEMA_VERSIONS: ReadonlySet<number> = new Set([1, 2]);
export const BACKUP_MIN_PASSWORD_LENGTH = 8;
export const BACKUP_MAX_PASSWORD_LENGTH = 256;

const DEFAULT_SCRYPT_N = 32768;
const DEFAULT_SCRYPT_R = 8;
const DEFAULT_SCRYPT_P = 1;
const KEY_LEN_BYTES = 32;
const SALT_LEN_BYTES = 32;
const IV_LEN_BYTES = 12;
const AUTH_TAG_LEN_BYTES = 16;

// Bounded ranges for untrusted uploaded envelopes to prevent CPU/RAM exhaustion.
const MIN_SCRYPT_N = 1024;
const MAX_SCRYPT_N = 131072;
const MAX_SCRYPT_MEM_BYTES = 192 * 1024 * 1024;

export interface EncryptedBackupEnvelope {
  format: typeof BACKUP_ENVELOPE_FORMAT;
  formatVersion: typeof BACKUP_ENVELOPE_VERSION;
  schemaVersion: number;
  version: string;
  moneyUnit: 'minor' | 'major';
  currency: string;
  exportedAt: string;
  cipher: 'aes-256-gcm';
  kdf: {
    name: 'scrypt';
    N: number;
    r: number;
    p: number;
    dkLen: number;
  };
  salt: string;
  iv: string;
  authTag: string;
  integrity: {
    algo: 'sha256';
    plaintextSha256: string;
  };
  ciphertext: string;
}

export class BackupCryptoError extends Error {
  statusCode: number;
  code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'BackupCryptoError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function isEncryptedBackupEnvelope(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val) && (val as Record<string, unknown>).format === BACKUP_ENVELOPE_FORMAT);
}

export function validateBackupPasswordForEncrypt(password: unknown): string {
  if (typeof password !== 'string' || password.length < BACKUP_MIN_PASSWORD_LENGTH) {
    throw new BackupCryptoError(
      'WEAK_PASSWORD',
      `كلمة مرور النسخة الاحتياطية يجب أن تكون ${BACKUP_MIN_PASSWORD_LENGTH} أحرف على الأقل.`,
      400,
    );
  }
  if (password.length > BACKUP_MAX_PASSWORD_LENGTH) {
    throw new BackupCryptoError(
      'INVALID_PASSWORD',
      `كلمة مرور النسخة الاحتياطية طويلة جداً (الحد الأقصى ${BACKUP_MAX_PASSWORD_LENGTH} حرفاً).`,
      400,
    );
  }
  return password;
}

function validateBackupPasswordForDecrypt(password: unknown): string {
  if (typeof password !== 'string' || password.length === 0) {
    throw new BackupCryptoError(
      'PASSWORD_REQUIRED',
      'هذه النسخة الاحتياطية مشفرة. يرجى إدخال كلمة المرور لفك التشفير والاستعادة.',
      400,
    );
  }
  if (password.length > BACKUP_MAX_PASSWORD_LENGTH) {
    throw new BackupCryptoError('INVALID_PASSWORD', 'كلمة المرور غير صالحة.', 400);
  }
  return password;
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function decodeStrictBase64(raw: unknown, fieldName: string): Buffer {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new BackupCryptoError('TRUNCATED_BACKUP', `ملف النسخة الاحتياطية مبتور أو يفتقد الحقل (${fieldName}).`, 400);
  }
  const compact = raw.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    throw new BackupCryptoError('CORRUPTED_BACKUP', `بيانات النسخة الاحتياطية تالفة أو معدّلة (${fieldName}).`, 400);
  }
  return Buffer.from(compact, 'base64');
}

function buildCanonicalAad(header: {
  format: string;
  formatVersion: number;
  schemaVersion: number;
  version: string;
  moneyUnit: string;
  currency: string;
  exportedAt: string;
  cipher: string;
  kdf: { name: string; N: number; r: number; p: number; dkLen: number };
  salt: string;
  iv: string;
  integrity: { algo: string; plaintextSha256: string };
}): Buffer {
  const canonical = JSON.stringify({
    format: header.format,
    formatVersion: header.formatVersion,
    schemaVersion: header.schemaVersion,
    version: header.version,
    moneyUnit: header.moneyUnit,
    currency: header.currency,
    exportedAt: header.exportedAt,
    cipher: header.cipher,
    kdf: {
      name: header.kdf.name,
      N: header.kdf.N,
      r: header.kdf.r,
      p: header.kdf.p,
      dkLen: header.kdf.dkLen,
    },
    salt: header.salt,
    iv: header.iv,
    integrity: {
      algo: header.integrity.algo,
      plaintextSha256: header.integrity.plaintextSha256,
    },
  });
  return Buffer.from(canonical, 'utf8');
}

function deriveKey(
  password: string,
  salt: Buffer,
  params: { N: number; r: number; p: number; dkLen: number },
): Buffer {
  // Explicitly bound maxmem to avoid runaway allocations on crafted parameters.
  return crypto.scryptSync(password, salt, params.dkLen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: MAX_SCRYPT_MEM_BYTES,
  });
}

export function sha256Hex(input: Buffer | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function sha256HexEqual(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  const bufA = Buffer.from(a.toLowerCase(), 'hex');
  const bufB = Buffer.from(b.toLowerCase(), 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function validateBackupSchemaVersion(rawVersion: unknown, required: boolean): number | null {
  if (rawVersion === undefined || rawVersion === null) {
    if (required) {
      throw new BackupCryptoError(
        'MISSING_SCHEMA_VERSION',
        'ملف النسخة الاحتياطية يفتقد رقم إصدار المخطط ولا يمكن التحقق من توافقه.',
        400,
      );
    }
    return null;
  }
  if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || !SUPPORTED_BACKUP_SCHEMA_VERSIONS.has(rawVersion)) {
    throw new BackupCryptoError(
      'UNSUPPORTED_SCHEMA_VERSION',
      `إصدار مخطط النسخة الاحتياطية (${String(rawVersion)}) غير مدعوم في هذا الإصدار من التطبيق.`,
      400,
    );
  }
  return rawVersion;
}

export function encryptBackupPayload(
  payload: Record<string, unknown>,
  rawPassword: unknown,
  meta: {
    version: string;
    moneyUnit: 'minor' | 'major';
    currency: string;
    exportedAt: string;
    schemaVersion?: number;
  },
): EncryptedBackupEnvelope {
  const password = validateBackupPasswordForEncrypt(rawPassword);
  const schemaVersion = meta.schemaVersion ?? BACKUP_SCHEMA_VERSION;
  validateBackupSchemaVersion(schemaVersion, true);

  const kdf = {
    name: 'scrypt' as const,
    N: DEFAULT_SCRYPT_N,
    r: DEFAULT_SCRYPT_R,
    p: DEFAULT_SCRYPT_P,
    dkLen: KEY_LEN_BYTES,
  };
  const saltBuf = crypto.randomBytes(SALT_LEN_BYTES);
  const ivBuf = crypto.randomBytes(IV_LEN_BYTES);
  const salt = saltBuf.toString('base64');
  const iv = ivBuf.toString('base64');

  const key = deriveKey(password, saltBuf, kdf);
  try {
    const plaintextBuf = Buffer.from(
      JSON.stringify({
        ...payload,
        schemaVersion,
        moneyUnit: meta.moneyUnit,
        currency: meta.currency,
        exportedAt: meta.exportedAt,
      }),
      'utf8',
    );
    const plaintextSha256 = sha256Hex(plaintextBuf);
    const integrity = { algo: 'sha256' as const, plaintextSha256 };

    const header = {
      format: BACKUP_ENVELOPE_FORMAT,
      formatVersion: BACKUP_ENVELOPE_VERSION,
      schemaVersion,
      version: meta.version,
      moneyUnit: meta.moneyUnit,
      currency: meta.currency,
      exportedAt: meta.exportedAt,
      cipher: 'aes-256-gcm' as const,
      kdf,
      salt,
      iv,
      integrity,
    };

    const aad = buildCanonicalAad(header);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, ivBuf);
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([cipher.update(plaintextBuf), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      ...header,
      authTag: authTag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
    };
  } finally {
    // Clear derived key material from memory promptly.
    key.fill(0);
  }
}

export function decryptBackupEnvelope(
  envelope: Record<string, unknown>,
  rawPassword: unknown,
): { payload: Record<string, unknown>; schemaVersion: number; exportedAt: string } {
  if (envelope.format !== BACKUP_ENVELOPE_FORMAT) {
    throw new BackupCryptoError('INVALID_FORMAT', 'صيغة ملف النسخة المشفرة غير صالحة.', 400);
  }
  if (envelope.formatVersion !== BACKUP_ENVELOPE_VERSION) {
    throw new BackupCryptoError(
      'UNSUPPORTED_FORMAT_VERSION',
      `إصدار مغلف التشفير (${String(envelope.formatVersion)}) غير مدعوم.`,
      400,
    );
  }
  const schemaVersion = validateBackupSchemaVersion(envelope.schemaVersion, true)!;
  if (envelope.cipher !== 'aes-256-gcm') {
    throw new BackupCryptoError('UNSUPPORTED_CIPHER', 'خوارزمية تشفير النسخة الاحتياطية غير مدعومة.', 400);
  }
  if (typeof envelope.version !== 'string' || !envelope.version.trim()) {
    throw new BackupCryptoError('TRUNCATED_BACKUP', 'ملف النسخة الاحتياطية مبتور أو يفتقد رقم الإصدار.', 400);
  }
  if (envelope.moneyUnit !== 'minor' && envelope.moneyUnit !== 'major') {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'وحدة العملة داخل مغلف النسخة الاحتياطية غير صالحة.', 400);
  }
  if (typeof envelope.currency !== 'string' || !/^[A-Z]{3}$/.test(envelope.currency)) {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'رمز العملة داخل مغلف النسخة الاحتياطية غير صالح.', 400);
  }
  if (typeof envelope.exportedAt !== 'string' || !envelope.exportedAt.trim()) {
    throw new BackupCryptoError('TRUNCATED_BACKUP', 'ملف النسخة الاحتياطية يفتقد تاريخ التصدير.', 400);
  }

  const kdfRaw = envelope.kdf as Record<string, unknown> | undefined;
  if (!kdfRaw || typeof kdfRaw !== 'object' || kdfRaw.name !== 'scrypt') {
    throw new BackupCryptoError('UNSUPPORTED_KDF', 'دالة اشتقاق المفتاح في النسخة الاحتياطية غير مدعومة.', 400);
  }
  const N = Number(kdfRaw.N);
  const r = Number(kdfRaw.r);
  const p = Number(kdfRaw.p);
  const dkLen = Number(kdfRaw.dkLen);
  if (
    !isPowerOfTwo(N) ||
    N < MIN_SCRYPT_N ||
    N > MAX_SCRYPT_N ||
    !Number.isInteger(r) ||
    r < 1 ||
    r > 16 ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > 4 ||
    dkLen !== KEY_LEN_BYTES
  ) {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'إعدادات التشفير في النسخة الاحتياطية غير صالحة.', 400);
  }

  const integrityRaw = envelope.integrity as Record<string, unknown> | undefined;
  if (!integrityRaw || integrityRaw.algo !== 'sha256' || typeof integrityRaw.plaintextSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(integrityRaw.plaintextSha256)) {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'بصمة التحقق من سلامة النسخة الاحتياطية مفقودة أو غير صالحة.', 400);
  }

  const saltBuf = decodeStrictBase64(envelope.salt, 'salt');
  const ivBuf = decodeStrictBase64(envelope.iv, 'iv');
  const authTagBuf = decodeStrictBase64(envelope.authTag, 'authTag');
  const ciphertextBuf = decodeStrictBase64(envelope.ciphertext, 'ciphertext');

  if (saltBuf.length < 16 || saltBuf.length > 64) {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'طول قيمة salt غير صالح في النسخة الاحتياطية.', 400);
  }
  if (ivBuf.length !== IV_LEN_BYTES) {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'طول قيمة iv غير صالح أو الملف مبتور.', 400);
  }
  if (authTagBuf.length !== AUTH_TAG_LEN_BYTES) {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'رمز التوثيق (authTag) غير صالح أو الملف مبتور.', 400);
  }
  if (ciphertextBuf.length === 0) {
    throw new BackupCryptoError('TRUNCATED_BACKUP', 'محتوى النسخة المشفرة فارغ أو مبتور.', 400);
  }

  const password = validateBackupPasswordForDecrypt(rawPassword);

  const aad = buildCanonicalAad({
    format: BACKUP_ENVELOPE_FORMAT,
    formatVersion: BACKUP_ENVELOPE_VERSION,
    schemaVersion,
    version: envelope.version,
    moneyUnit: envelope.moneyUnit,
    currency: envelope.currency,
    exportedAt: envelope.exportedAt,
    cipher: 'aes-256-gcm',
    kdf: { name: 'scrypt', N, r, p, dkLen },
    salt: envelope.salt as string,
    iv: envelope.iv as string,
    integrity: { algo: 'sha256', plaintextSha256: integrityRaw.plaintextSha256 },
  });

  const key = deriveKey(password, saltBuf, { N, r, p, dkLen });
  let plaintextBuf: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, ivBuf);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTagBuf);
    plaintextBuf = Buffer.concat([decipher.update(ciphertextBuf), decipher.final()]);
  } catch {
    throw new BackupCryptoError(
      'DECRYPT_FAILED',
      'تعذر فك تشفير النسخة الاحتياطية: كلمة المرور غير صحيحة أو أن الملف تم تعديله أو بتره.',
      401,
    );
  } finally {
    key.fill(0);
  }

  const actualSha = sha256Hex(plaintextBuf);
  if (!sha256HexEqual(actualSha, integrityRaw.plaintextSha256)) {
    throw new BackupCryptoError(
      'INTEGRITY_MISMATCH',
      'فشل التحقق من بصمة سلامة النسخة الاحتياطية (SHA-256).',
      400,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintextBuf.toString('utf8'));
  } catch {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'محتوى النسخة الاحتياطية بعد فك التشفير تالف.', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BackupCryptoError('CORRUPTED_BACKUP', 'بنية بيانات النسخة الاحتياطية غير صالحة.', 400);
  }

  const payload = parsed as Record<string, unknown>;
  const innerSchema = validateBackupSchemaVersion(payload.schemaVersion, schemaVersion >= 2);
  if (innerSchema !== null && innerSchema !== schemaVersion) {
    throw new BackupCryptoError('SCHEMA_MISMATCH', 'تعارض في إصدار مخطط النسخة الاحتياطية بين الترويسة والمحتوى.', 400);
  }
  if (payload.currency !== undefined && String(payload.currency).toUpperCase() !== envelope.currency) {
    throw new BackupCryptoError('INTEGRITY_MISMATCH', 'تعارض في عملة النسخة الاحتياطية بين الترويسة والمحتوى.', 400);
  }
  if (payload.moneyUnit !== undefined && payload.moneyUnit !== envelope.moneyUnit) {
    throw new BackupCryptoError('INTEGRITY_MISMATCH', 'تعارض في وحدة المبالغ داخل النسخة الاحتياطية.', 400);
  }

  return {
    payload,
    schemaVersion,
    exportedAt: envelope.exportedAt,
  };
}
