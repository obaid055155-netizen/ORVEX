/**
 * Local device screen-lock PIN helper.
 * Uses Web Crypto SHA-256 with a random per-user salt (never stores plaintext PIN).
 * Note: This is a local convenience lock screen, not server-side authentication.
 */

export interface StoredLocalPinV2 {
  enabled: boolean;
  version: 2;
  salt: string;
  hash: string;
  length: number;
}

interface LegacyStoredLocalPin {
  enabled?: boolean;
  pin?: string;
}

function storageKey(userId: string): string {
  return `orvex_lock_cfg_${userId}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPinWithSalt(pin: string, saltHex: string): Promise<string> {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('المتصفح الحالي لا يدعم التشفير الآمن لحفظ رمز القفل.');
  }
  const encoder = new TextEncoder();
  const data = encoder.encode(`orvex-pin-v2:${saltHex}:${pin}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function randomSaltHex(byteLen = 16): string {
  const bytes = new Uint8Array(byteLen);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
  }
  throw new Error('المتصفح الحالي لا يدعم توليد قيمة عشوائية آمنة لرمز القفل.');
}

export function readLocalPinMeta(userId: string): {
  enabled: boolean;
  configured: boolean;
  length: number;
  isLegacyPlaintext: boolean;
} {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return { enabled: false, configured: false, length: 0, isLegacyPlaintext: false };
    const parsed = JSON.parse(raw) as Partial<StoredLocalPinV2 & LegacyStoredLocalPin>;
    if (parsed.version === 2 && typeof parsed.hash === 'string' && typeof parsed.salt === 'string' && parsed.hash && parsed.salt) {
      return {
        enabled: Boolean(parsed.enabled),
        configured: true,
        length: Math.max(4, Number(parsed.length || 4)),
        isLegacyPlaintext: false,
      };
    }
    if (typeof parsed.pin === 'string' && parsed.pin.trim().length >= 4) {
      return {
        enabled: Boolean(parsed.enabled),
        configured: true,
        length: parsed.pin.trim().length,
        isLegacyPlaintext: true,
      };
    }
    return { enabled: false, configured: false, length: 0, isLegacyPlaintext: false };
  } catch {
    return { enabled: false, configured: false, length: 0, isLegacyPlaintext: false };
  }
}

export function hasLocalPinEnabled(userId: string): boolean {
  const meta = readLocalPinMeta(userId);
  return meta.enabled && meta.configured;
}

export async function saveLocalPin(userId: string, enabled: boolean, rawPin?: string): Promise<StoredLocalPinV2 | null> {
  const cleanPin = String(rawPin || '').trim();
  const key = storageKey(userId);

  if (!enabled && !cleanPin) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredLocalPinV2 & LegacyStoredLocalPin>;
        if (parsed.version === 2 && parsed.hash && parsed.salt) {
          const updated: StoredLocalPinV2 = {
            enabled: false,
            version: 2,
            salt: String(parsed.salt),
            hash: String(parsed.hash),
            length: Math.max(4, Number(parsed.length || 4)),
          };
          window.localStorage.setItem(key, JSON.stringify(updated));
          return updated;
        }
      }
      window.localStorage.removeItem(key);
      return null;
    } catch {
      window.localStorage.removeItem(key);
      return null;
    }
  }

  if (enabled && !cleanPin) {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredLocalPinV2 & LegacyStoredLocalPin>;
      if (parsed.version === 2 && parsed.hash && parsed.salt) {
        const updated: StoredLocalPinV2 = {
          enabled: true,
          version: 2,
          salt: String(parsed.salt),
          hash: String(parsed.hash),
          length: Math.max(4, Number(parsed.length || 4)),
        };
        window.localStorage.setItem(key, JSON.stringify(updated));
        return updated;
      }
      if (typeof parsed.pin === 'string' && parsed.pin.trim().length >= 4) {
        const migratedSalt = randomSaltHex();
        const migratedHash = await hashPinWithSalt(parsed.pin.trim(), migratedSalt);
        const migrated: StoredLocalPinV2 = {
          enabled: true,
          version: 2,
          salt: migratedSalt,
          hash: migratedHash,
          length: parsed.pin.trim().length,
        };
        window.localStorage.setItem(key, JSON.stringify(migrated));
        return migrated;
      }
    }
    throw new Error('يرجى إدخال رمز قفل مكوّن من 4 إلى 8 أرقام.');
  }

  if (!/^\d{4,8}$/.test(cleanPin)) {
    throw new Error('رمز القفل يجب أن يتكوّن من 4 إلى 8 أرقام فقط.');
  }

  const salt = randomSaltHex();
  const hash = await hashPinWithSalt(cleanPin, salt);
  const record: StoredLocalPinV2 = {
    enabled,
    version: 2,
    salt,
    hash,
    length: cleanPin.length,
  };
  window.localStorage.setItem(key, JSON.stringify(record));
  return record;
}

export async function verifyLocalPin(userId: string, candidatePin: string): Promise<boolean> {
  const cleanCandidate = String(candidatePin || '').trim();
  if (!/^\d{4,8}$/.test(cleanCandidate)) return false;

  const key = storageKey(userId);
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return false;
  }
  if (!raw) return false;

  let parsed: Partial<StoredLocalPinV2 & LegacyStoredLocalPin>;
  try {
    parsed = JSON.parse(raw) as Partial<StoredLocalPinV2 & LegacyStoredLocalPin>;
  } catch {
    return false;
  }

  if (parsed.version === 2 && typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
    const candidateHash = await hashPinWithSalt(cleanCandidate, parsed.salt);
    return constantTimeEqualHex(candidateHash, parsed.hash);
  }

  // Seamless one-time migration from legacy plaintext PIN storage
  if (typeof parsed.pin === 'string' && parsed.pin.trim().length >= 4) {
    const matches = cleanCandidate === parsed.pin.trim();
    if (matches) {
      try {
        await saveLocalPin(userId, Boolean(parsed.enabled), cleanCandidate);
      } catch {
        // Ignore migration error if crypto API is unavailable; match still returned accurately
      }
    }
    return matches;
  }

  return false;
}
