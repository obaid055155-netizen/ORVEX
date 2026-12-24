import { canPerm, db, nowIso, r2, todayIso, uid, writeAudit } from './db.js';
import {
  canAccessBranchRow,
  isBranchScopedRole,
  isMainBranchUser,
  resolveTargetBranchId,
} from './authPolicy.js';
import type { UserSession } from '../src/shared/types.js';

const ALLOWED_CATEGORIES = new Set(['sale', 'purchase', 'expense', 'inventory', 'archive']);
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_SCAN_BASE64_LEN = 2_800_000; // ~2.1 MB binary JPEG

function scansBranchFilter(u: UserSession): { clause: string; params: unknown[] } {
  if (!isBranchScopedRole(u)) return { clause: '', params: [] };
  if (isMainBranchUser(u)) {
    return {
      clause: ' AND (branch_id = ? OR branch_id IS NULL OR branch_id = ?)',
      params: [u.branchId, 'main'],
    };
  }
  return { clause: ' AND branch_id = ?', params: [u.branchId] };
}

function canAccessScanBranch(rowBranchId: string | null | undefined, u: UserSession): boolean {
  if (canAccessBranchRow(rowBranchId, u)) return true;
  return isMainBranchUser(u) && rowBranchId === 'main';
}

function canAccessScanCategory(category: unknown, createdBy: unknown, u: UserSession): boolean {
  if (u.roleKey === 'owner') return true;
  if (String(createdBy || '') === u.id) return true;
  const cat = String(category || 'archive');
  if (cat === 'sale') return canPerm(u.perms, 'ORV-012', 'view');
  if (cat === 'purchase') return canPerm(u.perms, 'ORV-036', 'view');
  if (cat === 'expense') return canPerm(u.perms, 'ORV-067', 'view');
  if (cat === 'inventory') return canPerm(u.perms, 'ORV-042', 'view') || canPerm(u.perms, 'ORV-046', 'view');
  return (
    canPerm(u.perms, 'ORV-012', 'view') ||
    canPerm(u.perms, 'ORV-036', 'view') ||
    canPerm(u.perms, 'ORV-067', 'view') ||
    canPerm(u.perms, 'ORV-087', 'view')
  );
}

function sanitizeIsoDate(raw: unknown): string {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : todayIso();
}

function parseCleanImage(mimeRaw: unknown, dataRaw: unknown): { mimeType: string; data: string } {
  const mimeType = String(mimeRaw || 'image/jpeg').trim().toLowerCase();
  if (!ALLOWED_MIMES.has(mimeType)) {
    const err = new Error('صيغة ملف السكان غير مدعومة (JPEG / PNG / WEBP فقط).') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  let data = String(dataRaw || '').trim();
  const prefix = /^data:image\/[a-z0-9.+-]+;base64,/i;
  if (prefix.test(data)) data = data.replace(prefix, '');
  data = data.replace(/\s+/g, '');
  if (!data || data.length > MAX_SCAN_BASE64_LEN || !/^[A-Za-z0-9+/=]+$/.test(data)) {
    const err = new Error('ملف الصورة غير صالح أو حجمه أكبر من الحد المسموح.') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  return { mimeType, data };
}

export function listScannedDocs(u: UserSession, category?: string) {
  const cat = String(category || '').trim();
  const bf = scansBranchFilter(u);
  const rows =
    cat && ALLOWED_CATEGORIES.has(cat)
      ? db
          .prepare(
            `SELECT id, branch_id, created_by, created_by_name, title, category, doc_id, doc_code,
                    vendor_or_party, invoice_number, doc_date, subtotal, tax_amount, total, currency,
                    mime_type, extracted_json, created_at
             FROM scanned_docs
             WHERE tenant_id = ? AND category = ? ${bf.clause}
             ORDER BY created_at DESC
             LIMIT 100`,
          )
          .all(u.tenantId, cat, ...bf.params)
      : db
          .prepare(
            `SELECT id, branch_id, created_by, created_by_name, title, category, doc_id, doc_code,
                    vendor_or_party, invoice_number, doc_date, subtotal, tax_amount, total, currency,
                    mime_type, extracted_json, created_at
             FROM scanned_docs
             WHERE tenant_id = ? ${bf.clause}
             ORDER BY created_at DESC
             LIMIT 100`,
          )
          .all(u.tenantId, ...bf.params);

  return (rows as Array<Record<string, unknown>>)
    .filter((r) => canAccessScanCategory(r.category, r.created_by, u))
    .map((r) => ({
      id: r.id,
      branchId: r.branch_id,
      createdBy: r.created_by,
      createdByName: r.created_by_name,
      title: r.title,
      category: r.category,
      docId: r.doc_id || null,
      docCode: r.doc_code || null,
      vendorOrParty: r.vendor_or_party || '',
      invoiceNumber: r.invoice_number || '',
      docDate: r.doc_date,
      subtotal: Number(r.subtotal || 0),
      taxAmount: Number(r.tax_amount || 0),
      total: Number(r.total || 0),
      currency: r.currency || 'SAR',
      mimeType: r.mime_type || 'image/jpeg',
      extracted: safeParseJson(r.extracted_json),
      createdAt: r.created_at,
    }));
}

function safeParseJson(raw: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(raw || '{}'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function getScannedDocById(u: UserSession, id: string) {
  const row = db
    .prepare(
      `SELECT id, tenant_id, branch_id, created_by, created_by_name, title, category, doc_id, doc_code,
              vendor_or_party, invoice_number, doc_date, subtotal, tax_amount, total, currency,
              mime_type, file_base64, extracted_json, created_at
       FROM scanned_docs
       WHERE id = ? AND tenant_id = ?`,
    )
    .get(String(id || ''), u.tenantId) as Record<string, unknown> | undefined;
  if (!row) {
    const err = new Error('ملف السكان غير موجود.') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  if (!canAccessScanBranch(row.branch_id as string | null, u) || !canAccessScanCategory(row.category, row.created_by, u)) {
    const err = new Error('لا تملك صلاحية عرض هذا الملف.') as Error & { status?: number };
    err.status = 403;
    throw err;
  }
  return {
    id: row.id,
    branchId: row.branch_id,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    title: row.title,
    category: row.category,
    docId: row.doc_id || null,
    docCode: row.doc_code || null,
    vendorOrParty: row.vendor_or_party || '',
    invoiceNumber: row.invoice_number || '',
    docDate: row.doc_date,
    subtotal: Number(row.subtotal || 0),
    taxAmount: Number(row.tax_amount || 0),
    total: Number(row.total || 0),
    currency: row.currency || 'SAR',
    mimeType: row.mime_type || 'image/jpeg',
    fileBase64: String(row.file_base64 || ''),
    extracted: safeParseJson(row.extracted_json),
    createdAt: row.created_at,
  };
}

export function createScannedDoc(u: UserSession, rawBody: unknown) {
  const b = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
  const { mimeType, data } = parseCleanImage(b.mimeType, b.fileBase64);

  const rawCat = String(b.category || 'archive').trim();
  const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : 'archive';
  const title = String(b.title || 'فاتورة ممسوحة ضوئياً').trim().slice(0, 120);
  const vendorOrParty = String(b.vendorOrParty || '').trim().slice(0, 120);
  const invoiceNumber = String(b.invoiceNumber || '').trim().slice(0, 60);
  const docDate = sanitizeIsoDate(b.docDate);
  const subtotal = r2(Math.max(0, Number(b.subtotal || 0) || 0));
  const taxAmount = r2(Math.max(0, Number(b.taxAmount || 0) || 0));
  const total = r2(Math.max(0, Number(b.total || 0) || 0));
  const currency = String(b.currency || 'SAR').trim().slice(0, 10) || 'SAR';
  const requestedDocId = b.docId ? String(b.docId).trim().slice(0, 80) : null;
  let docId: string | null = null;
  let docCode: string | null = b.docCode ? String(b.docCode).trim().slice(0, 60) : null;
  if (requestedDocId) {
    const linkedDoc = db
      .prepare('SELECT id, code, branch_id FROM docs WHERE id = ? AND tenant_id = ?')
      .get(requestedDocId, u.tenantId) as { id: string; code: string; branch_id: string | null } | undefined;
    if (!linkedDoc || !canAccessBranchRow(linkedDoc.branch_id, u)) {
      const err = new Error('المستند المرتبط غير موجود أو خارج نطاق فرعك.') as Error & { status?: number };
      err.status = 403;
      throw err;
    }
    docId = linkedDoc.id;
    docCode = linkedDoc.code || docCode;
  }
  const extractedJson = JSON.stringify(b.extracted && typeof b.extracted === 'object' ? b.extracted : {}).slice(0, 15_000);

  const id = uid();
  const createdAt = nowIso();
  const branchId = resolveTargetBranchId(u, typeof b.branchId === 'string' ? b.branchId : undefined);

  db.prepare(
    `INSERT INTO scanned_docs (
      id, tenant_id, branch_id, created_by, created_by_name, title, category, doc_id, doc_code,
      vendor_or_party, invoice_number, doc_date, subtotal, tax_amount, total, currency,
      mime_type, file_base64, extracted_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    u.tenantId,
    branchId,
    u.id,
    u.name || '',
    title,
    category,
    docId,
    docCode,
    vendorOrParty,
    invoiceNumber,
    docDate,
    subtotal,
    taxAmount,
    total,
    currency,
    mimeType,
    data,
    extractedJson,
    createdAt,
  );

  writeAudit(u.tenantId, 'add', 'scanned_docs', id, null, { id, title, category, docCode, total, branchId }, u);

  return {
    id,
    branchId,
    createdBy: u.id,
    createdByName: u.name || '',
    title,
    category,
    docId,
    docCode,
    vendorOrParty,
    invoiceNumber,
    docDate,
    subtotal,
    taxAmount,
    total,
    currency,
    mimeType,
    createdAt,
  };
}

export function deleteScannedDoc(u: UserSession, id: string) {
  const row = db
    .prepare('SELECT id, branch_id, created_by, title, category FROM scanned_docs WHERE id = ? AND tenant_id = ?')
    .get(String(id || ''), u.tenantId) as
    | { id: string; branch_id: string | null; created_by: string; title: string; category: string }
    | undefined;
  if (!row) {
    const err = new Error('ملف السكان غير موجود.') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  if (!canAccessScanBranch(row.branch_id, u)) {
    const err = new Error('لا تملك صلاحية حذف ملف خارج فرعك.') as Error & { status?: number };
    err.status = 403;
    throw err;
  }
  if (u.roleKey !== 'owner' && row.created_by !== u.id) {
    const err = new Error('لا تملك صلاحية حذف هذا الملف.') as Error & { status?: number };
    err.status = 403;
    throw err;
  }
  db.prepare('DELETE FROM scanned_docs WHERE id = ? AND tenant_id = ?').run(row.id, u.tenantId);
  writeAudit(u.tenantId, 'delete', 'scanned_docs', row.id, row, null, u);
  return { ok: true, id: row.id };
}
