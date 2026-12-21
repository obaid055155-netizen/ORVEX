/**
 * ZATCA Phase 1 (Fatoorah) TLV QR Code Generator
 * Encodes seller name, VAT number, timestamp, total with VAT, and VAT total into standard TLV Base64 format.
 */
export function generateZatcaTlv(
  sellerName: string,
  vatNumber: string,
  timestamp: string,
  totalWithVat: number | string,
  vatTotal: number | string,
): string {
  const enc = new TextEncoder();
  const fields = [
    { tag: 1, val: String(sellerName || 'منشأة ORVEX').trim() },
    { tag: 2, val: String(vatNumber || '300000000000003').trim() },
    { tag: 3, val: String(timestamp || new Date().toISOString()).trim() },
    { tag: 4, val: Number(totalWithVat || 0).toFixed(2) },
    { tag: 5, val: Number(vatTotal || 0).toFixed(2) },
  ];

  const buffers: Uint8Array[] = [];
  for (const f of fields) {
    const valBytes = enc.encode(f.val);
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
