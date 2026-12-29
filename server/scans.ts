import { canPerm, db, getTenantCurrency, nowIso, todayIso, uid, writeAudit } from './db.js';
import {
  branchFilterSql,
  canAccessBranchRow,
  isBranchScopedRole,
  isFieldRepUser,
  isMainBranchUser,
  resolveTargetBranchId,
} from './authPolicy.js';
import { fromMinor, roundMoneyMajor, toMinor } from './money.js';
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

function normalizeDigitsLocal(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, '');
}

function normalizeInvoiceNo(raw: unknown): string {
  const cleaned = normalizeDigitsLocal(raw).trim().toUpperCase().replace(/\s+/g, '');
  return cleaned.length >= 2 ? cleaned.slice(0, 60) : '';
}

function sanitizeIsoDate(raw: unknown): string {
  const s = normalizeDigitsLocal(raw).trim().replace(/[/.]/g, '-');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : todayIso();
}

function sanitizeOptionalIsoDate(raw: unknown): string {
  const s = normalizeDigitsLocal(raw).trim().replace(/[/.]/g, '-');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

export interface DuplicateCheckInput {
  kind?: string | null;
  invoiceNumber?: string | null;
  date?: string | null;
  total?: number | null;
  partyName?: string | null;
  partyId?: string | null;
  excludeDocId?: string | null;
  excludeScanId?: string | null;
}

export interface DuplicateMatch {
  source: 'doc' | 'scan';
  id: string;
  code: string;
  invoiceNumber: string;
  partyName: string;
  date: string;
  total: number;
  confidence: 'high' | 'medium';
  reason: string;
}

function canViewDocKind(u: UserSession, kind: string): boolean {
  if (u.roleKey === 'owner') return true;
  if (kind === 'sale') return canPerm(u.perms, 'ORV-012', 'view');
  if (kind === 'purchase') return canPerm(u.perms, 'ORV-036', 'view');
  if (kind === 'expense') return canPerm(u.perms, 'ORV-067', 'view');
  if (kind === 'receipt') return canPerm(u.perms, 'ORV-026', 'view') || canPerm(u.perms, 'ORV-012', 'view');
  return false;
}

function normalizePartyName(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function findDuplicateCandidates(u: UserSession, input: DuplicateCheckInput): DuplicateMatch[] {
  const rawKind = String(input.kind || 'archive').trim();
  const invNo = normalizeInvoiceNo(input.invoiceNumber);
  const docDate = sanitizeOptionalIsoDate(input.date);
  const totalNum = Number(input.total ?? 0);
  const hasValidTotal = Number.isFinite(totalNum) && totalNum > 0;
  const partyNameNorm = normalizePartyName(input.partyName);
  const excludeDocId = input.excludeDocId ? String(input.excludeDocId).trim() : '';
  const excludeScanId = input.excludeScanId ? String(input.excludeScanId).trim() : '';

  if (!invNo && !(docDate && hasValidTotal)) {
    return [];
  }

  const matches: DuplicateMatch[] = [];
  const seenKeys = new Set<string>();
  const pushMatch = (m: DuplicateMatch) => {
    const key = `${m.source}:${m.id}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    matches.push(m);
  };

  // 1) Check posted/non-void documents in `docs` respecting tenant, branch, rep scope, and RBAC view permissions
  const allKinds = ['sale', 'purchase', 'expense', 'receipt'];
  const requestedKinds = allKinds.includes(rawKind) ? [rawKind] : allKinds;
  const allowedDocKinds = requestedKinds.filter((k) => canViewDocKind(u, k));

  const baseCurrency = getTenantCurrency(u.tenantId);

  if (allowedDocKinds.length > 0) {
    const bf = branchFilterSql('d.branch_id', u);
    const kindPlaceholders = allowedDocKinds.map(() => '?').join(', ');
    let baseSql = `
      SELECT d.id, d.kind, d.code, d.date, d.supplier_invoice_no, d.party_id, d.currency,
             COALESCE(p.name, '') AS party_name,
             COALESCE(d.total, d.base_total, 0) AS doc_total
      FROM docs d
      LEFT JOIN parties p ON p.id = d.party_id AND p.tenant_id = d.tenant_id
      WHERE d.tenant_id = ?
        AND COALESCE(d.status, 'posted') != 'void'
        AND d.kind IN (${kindPlaceholders})
        ${bf.clause}
    `;
    const baseParams: unknown[] = [u.tenantId, ...allowedDocKinds, ...bf.params];
    if (isFieldRepUser(u)) {
      baseSql += ' AND (d.rep_id = ? OR d.created_by = ?)';
      baseParams.push(u.repId || '', u.id);
    }
    if (excludeDocId) {
      baseSql += ' AND d.id != ?';
      baseParams.push(excludeDocId);
    }

    if (invNo) {
      const invRows = db
        .prepare(
          `${baseSql}
           AND (
             UPPER(REPLACE(TRIM(COALESCE(d.supplier_invoice_no, '')), ' ', '')) = ?
             OR UPPER(REPLACE(TRIM(COALESCE(d.code, '')), ' ', '')) = ?
           )
           ORDER BY d.date DESC
           LIMIT 5`,
        )
        .all(...baseParams, invNo, invNo) as Array<Record<string, unknown>>;

      for (const r of invRows) {
        const storedInv = String(r.supplier_invoice_no || '').trim();
        const storedCode = String(r.code || '').trim();
        const rowParty = String(r.party_name || '').trim();
        const rowCurr = String(r.currency || baseCurrency);
        const matchedRef = storedInv && normalizeInvoiceNo(storedInv) === invNo ? storedInv : storedCode;
        pushMatch({
          source: 'doc',
          id: String(r.id),
          code: storedCode,
          invoiceNumber: storedInv,
          partyName: rowParty,
          date: String(r.date || ''),
          total: fromMinor(Math.round(Number(r.doc_total || 0)), rowCurr),
          confidence: 'high',
          reason: `تطابق رقم الفاتورة (${matchedRef}) مع مستند مسجل`,
        });
      }
    }

    if (docDate && hasValidTotal) {
      const amtRowsRaw = db
        .prepare(
          `${baseSql}
           AND d.date = ?
           ORDER BY d.date DESC
           LIMIT 50`,
        )
        .all(...baseParams, docDate) as Array<Record<string, unknown>>;

      const amtRows = amtRowsRaw
        .filter((r) => {
          const rowCurr = String(r.currency || baseCurrency);
          const rowMajor = fromMinor(Math.round(Number(r.doc_total || 0)), rowCurr);
          return Math.abs(rowMajor - totalNum) <= 0.05;
        })
        .slice(0, 5);

      for (const r of amtRows) {
        const rowParty = String(r.party_name || '').trim();
        const rowCurr = String(r.currency || baseCurrency);
        const sameParty =
          Boolean(partyNameNorm && rowParty && normalizePartyName(rowParty) === partyNameNorm) ||
          Boolean(input.partyId && r.party_id && String(r.party_id) === String(input.partyId));
        pushMatch({
          source: 'doc',
          id: String(r.id),
          code: String(r.code || ''),
          invoiceNumber: String(r.supplier_invoice_no || ''),
          partyName: rowParty,
          date: String(r.date || ''),
          total: fromMinor(Math.round(Number(r.doc_total || 0)), rowCurr),
          confidence: sameParty ? 'high' : 'medium',
          reason: sameParty
            ? 'نفس التاريخ والمبلغ والجهة لمستند مسجل'
            : 'نفس التاريخ والمبلغ لمستند مسجل',
        });
      }
    }
  }

  // 2) Check `scanned_docs` respecting tenant, branch filter, and category/creator permission
  const sbf = scansBranchFilter(u);
  let scanSql = `
    SELECT id, category, created_by, title, doc_code, vendor_or_party, invoice_number, doc_date, total, currency
    FROM scanned_docs
    WHERE tenant_id = ?
      ${sbf.clause}
  `;
  const scanParams: unknown[] = [u.tenantId, ...sbf.params];
  if (excludeScanId) {
    scanSql += ' AND id != ?';
    scanParams.push(excludeScanId);
  }

  if (invNo) {
    const scanInvRows = db
      .prepare(
        `${scanSql}
         AND UPPER(REPLACE(TRIM(COALESCE(invoice_number, '')), ' ', '')) = ?
         ORDER BY created_at DESC
         LIMIT 8`,
      )
      .all(...scanParams, invNo) as Array<Record<string, unknown>>;

    for (const r of scanInvRows) {
      if (!canAccessScanCategory(r.category, r.created_by, u)) continue;
      const storedInv = String(r.invoice_number || '').trim();
      const scanCurr = String(r.currency || baseCurrency);
      pushMatch({
        source: 'scan',
        id: String(r.id),
        code: String(r.doc_code || r.title || 'سكان'),
        invoiceNumber: storedInv,
        partyName: String(r.vendor_or_party || '').trim(),
        date: String(r.doc_date || ''),
        total: fromMinor(Math.round(Number(r.total || 0)), scanCurr),
        confidence: 'high',
        reason: `تطابق رقم الفاتورة (${storedInv}) مع ملف في أرشيف السكان`,
      });
    }
  }

  if (docDate && hasValidTotal) {
    const scanAmtRowsRaw = db
      .prepare(
        `${scanSql}
         AND doc_date = ?
         ORDER BY created_at DESC
         LIMIT 50`,
      )
      .all(...scanParams, docDate) as Array<Record<string, unknown>>;

    const scanAmtRows = scanAmtRowsRaw
      .filter((r) => {
        const scanCurr = String(r.currency || baseCurrency);
        const rowMajor = fromMinor(Math.round(Number(r.total || 0)), scanCurr);
        return Math.abs(rowMajor - totalNum) <= 0.05;
      })
      .slice(0, 8);

    for (const r of scanAmtRows) {
      if (!canAccessScanCategory(r.category, r.created_by, u)) continue;
      const rowParty = String(r.vendor_or_party || '').trim();
      const scanCurr = String(r.currency || baseCurrency);
      const sameParty = Boolean(partyNameNorm && rowParty && normalizePartyName(rowParty) === partyNameNorm);
      pushMatch({
        source: 'scan',
        id: String(r.id),
        code: String(r.doc_code || r.title || 'سكان'),
        invoiceNumber: String(r.invoice_number || '').trim(),
        partyName: rowParty,
        date: String(r.doc_date || ''),
        total: fromMinor(Math.round(Number(r.total || 0)), scanCurr),
        confidence: sameParty ? 'high' : 'medium',
        reason: sameParty
          ? 'نفس التاريخ والمبلغ والجهة لملف في أرشيف السكان'
          : 'نفس التاريخ والمبلغ لملف في أرشيف السكان',
      });
    }
  }

  matches.sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === 'high' ? -1 : 1;
    return b.date.localeCompare(a.date);
  });

  return matches.slice(0, 5);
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

  const baseCurrency = getTenantCurrency(u.tenantId);
  return (rows as Array<Record<string, unknown>>)
    .filter((r) => canAccessScanCategory(r.category, r.created_by, u))
    .map((r) => {
      const scanCurr = String(r.currency || baseCurrency);
      return {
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
        subtotal: fromMinor(Math.round(Number(r.subtotal || 0)), scanCurr),
        taxAmount: fromMinor(Math.round(Number(r.tax_amount || 0)), scanCurr),
        total: fromMinor(Math.round(Number(r.total || 0)), scanCurr),
        currency: scanCurr,
        mimeType: r.mime_type || 'image/jpeg',
        extracted: safeParseJson(r.extracted_json),
        createdAt: r.created_at,
      };
    });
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
  const scanCurr = String(row.currency || getTenantCurrency(u.tenantId));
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
    subtotal: fromMinor(Math.round(Number(row.subtotal || 0)), scanCurr),
    taxAmount: fromMinor(Math.round(Number(row.tax_amount || 0)), scanCurr),
    total: fromMinor(Math.round(Number(row.total || 0)), scanCurr),
    currency: scanCurr,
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
  const currency = String(b.currency || getTenantCurrency(u.tenantId)).trim().slice(0, 10) || 'SAR';
  const subtotal = roundMoneyMajor(Math.max(0, Number(b.subtotal || 0) || 0), currency);
  const taxAmount = roundMoneyMajor(Math.max(0, Number(b.taxAmount || 0) || 0), currency);
  const total = roundMoneyMajor(Math.max(0, Number(b.total || 0) || 0), currency);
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

  // Re-check duplicates right before saving (non-blocking warning, strictly isolated to user's scope)
  const duplicateWarnings = findDuplicateCandidates(u, {
    kind: category,
    invoiceNumber,
    date: docDate,
    total,
    partyName: vendorOrParty,
    excludeDocId: docId,
  });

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
    toMinor(subtotal, currency),
    toMinor(taxAmount, currency),
    toMinor(total, currency),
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
    ...(duplicateWarnings.length > 0 ? { duplicateWarnings } : {}),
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
