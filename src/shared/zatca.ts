/**
 * ZATCA Phase 1 (Fatoorah) TLV QR Code Generator
 * Encodes seller name, VAT number, timestamp, total with VAT, and VAT total into standard TLV Base64 format.
 */

function truncateUtf8Bytes(str: string, maxBytes: number): Uint8Array {
  const enc = new TextEncoder();
  const full = enc.encode(str);
  if (full.length <= maxBytes) return full;
  // Walk backwards cleanly to avoid splitting a multi-byte UTF-8 character
  let end = maxBytes;
  while (end > 0 && (full[end] & 0b1100_0000) === 0b1000_0000) {
    end -= 1;
  }
  return full.slice(0, end);
}

/**
 * Normalizes a document timestamp to valid ISO-8601 date+time string for ZATCA Tag 3.
 * Handles SQLite "YYYY-MM-DD HH:mm:ss", ISO strings, and date-only "YYYY-MM-DD".
 */
export function normalizeZatcaTimestamp(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return new Date().toISOString();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) {
    return s;
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    return `${s.replace(' ', 'T')}Z`;
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) {
    return `${s.replace(' ', 'T')}:00Z`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${s}T00:00:00Z`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return new Date().toISOString();
}

export function generateZatcaTlv(
  sellerName: string,
  vatNumber: string,
  timestamp: string,
  totalWithVat: number | string,
  vatTotal: number | string,
): string {
  const cleanSeller = String(sellerName || '').trim();
  const cleanVat = String(vatNumber || '').trim();
  const cleanTs = normalizeZatcaTimestamp(timestamp);
  const totalNum = Number(totalWithVat || 0);
  const vatNum = Number(vatTotal || 0);

  const fields = [
    { tag: 1, val: cleanSeller },
    { tag: 2, val: cleanVat },
    { tag: 3, val: cleanTs },
    { tag: 4, val: (Number.isFinite(totalNum) ? totalNum : 0).toFixed(2) },
    { tag: 5, val: (Number.isFinite(vatNum) ? vatNum : 0).toFixed(2) },
  ];

  const buffers: Uint8Array[] = [];
  for (const f of fields) {
    const valBytes = truncateUtf8Bytes(f.val, 255);
    const tagBuffer = new Uint8Array([f.tag, valBytes.length]);
    buffers.push(tagBuffer, valBytes);
  }

  const totalLength = buffers.reduce((acc, b) => acc + b.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const b of buffers) {
    result.set(b, offset);
    offset += b.length;
  }

  if (typeof Buffer !== 'undefined') {
    return Buffer.from(result).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < result.byteLength; i++) {
    binary += String.fromCharCode(result[i]);
  }
  return btoa(binary);
}
