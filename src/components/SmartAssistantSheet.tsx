import React, { useCallback, useEffect, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Edit3,
  FileText,
  FolderOpen,
  History,
  Lock,
  MessageCircle,
  Mic,
  MicOff,
  Package,
  Receipt,
  RefreshCw,
  ScanLine,
  Send,
  Sparkles,
  Trash2,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiFetch, ASSISTANT_HISTORY_PREFIX } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { saveBase64ToDevice, saveBlobToDevice } from '../lib/nativeFiles';
import { ConfirmSheet } from './UiPrimitives';

interface AssistantAction {
  label: string;
  screen: string;
  params?: Record<string, string>;
}

interface AssistantSourceLink {
  id: string;
  label: string;
  screen: string;
  params?: Record<string, string>;
  value?: string;
  kind: 'doc' | 'party' | 'report' | 'item';
}

interface DuplicateMatch {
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

interface AssistantDraftExpense {
  type: 'expense';
  title: string;
  amount: number;
  expenseItem: string;
  source: 'cash' | 'bank' | 'custody' | 'rep_paid' | 'personal';
  date: string;
  memo: string;
  note?: string;
  unclearFields?: string[];
  duplicateMatches?: DuplicateMatch[];
}

interface AssistantDraftReceipt {
  type: 'receipt';
  title: string;
  partyId: string;
  partyName: string;
  amount: number;
  payMethod: 'cash' | 'bank';
  date: string;
  memo: string;
  note?: string;
  unclearFields?: string[];
  duplicateMatches?: DuplicateMatch[];
}

interface AssistantDraftSaleLine {
  itemId: string;
  itemName: string;
  qty: number;
  price: number;
  unitName: string;
  unitFactor: number;
  loc: string;
}

interface AssistantDraftSale {
  type: 'sale';
  title: string;
  partyId: string | null;
  partyName: string;
  payMethod: 'cash' | 'bank' | 'credit';
  date: string;
  memo: string;
  taxMode: 'exclusive' | 'inclusive';
  lines: AssistantDraftSaleLine[];
  estimatedTotal: number;
  note?: string;
  unclearFields?: string[];
  duplicateMatches?: DuplicateMatch[];
  priceLocked?: boolean;
}

interface AssistantDraftPurchaseLine {
  itemId: string | null;
  itemName: string;
  isNewItem: boolean;
  qty: number;
  price: number;
  unitName: string;
  unitFactor: number;
  loc: string;
}

interface AssistantDraftPurchase {
  type: 'purchase';
  title: string;
  partyId: string | null;
  partyName: string;
  invoiceNumber?: string;
  payMethod: 'cash' | 'bank' | 'credit';
  date: string;
  memo: string;
  taxMode: 'exclusive' | 'inclusive';
  lines: AssistantDraftPurchaseLine[];
  subtotal: number;
  taxAmount: number;
  estimatedTotal: number;
  note?: string;
  unclearFields?: string[];
  duplicateMatches?: DuplicateMatch[];
}

interface AssistantDraftScanArchive {
  type: 'scan_archive';
  title: string;
  category: 'archive' | 'sale' | 'purchase' | 'expense' | 'inventory';
  vendorOrParty: string;
  invoiceNumber: string;
  date: string;
  subtotal: number;
  taxAmount: number;
  total: number;
  memo: string;
  itemsSummary: Array<{ name: string; qty: number; price: number }>;
  note?: string;
  unclearFields?: string[];
  duplicateMatches?: DuplicateMatch[];
}

interface AssistantDraftTask {
  type: 'task';
  title: string;
  taskTitle: string;
  date: string;
  note?: string;
  unclearFields?: string[];
}

type AssistantDraft =
  | AssistantDraftExpense
  | AssistantDraftReceipt
  | AssistantDraftSale
  | AssistantDraftPurchase
  | AssistantDraftScanArchive
  | AssistantDraftTask;

type DraftStatus = 'pending' | 'approved' | 'queued_offline' | 'pending_approval' | 'discarded' | 'archived_only';

interface DraftStateItem {
  id: string;
  draft: AssistantDraft;
  status: DraftStatus;
  resultText?: string;
  hasScanAttachment?: boolean;
}

interface AssistantWhatsAppAction {
  label: string;
  customerName: string;
  phone: string;
  text: string;
}

interface AssistantQuotaInfo {
  monthKey: string;
  limit: number;
  used: number;
  remaining: number;
}

interface AssistantAuditLogRow {
  id: string;
  branchId: string | null;
  userId: string;
  userName: string;
  roleKey: string;
  actionType: string;
  status: string;
  httpStatus: number;
  durationMs: number;
  monthKey: string;
  errorCode: string;
  createdAt: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  details?: string;
  hasImage?: boolean;
  actions?: AssistantAction[];
  sources?: AssistantSourceLink[];
  drafts?: DraftStateItem[];
  whatsappActions?: AssistantWhatsAppAction[];
  at: string;
  isError?: boolean;
}

type ScanFilterMode = 'enhanced' | 'bw' | 'original';

interface PendingImage {
  originalDataUrl: string;
  filter: ScanFilterMode;
  mimeType: string;
  base64: string;
  previewUrl: string;
}

interface ScannedDocSummary {
  id: string;
  title: string;
  category: string;
  docCode: string | null;
  vendorOrParty: string;
  invoiceNumber: string;
  docDate: string;
  subtotal: number;
  taxAmount: number;
  total: number;
  currency: string;
  mimeType: string;
  createdByName: string;
  createdAt: string;
}

interface ScannedDocFull extends ScannedDocSummary {
  fileBase64: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

const ASSISTANT_AVATAR_URL = '/assets/assistant-avatar.jpeg';

const QUICK_PROMPTS = [
  'صحة النشاط',
  'رادار الأخطاء',
  'توقع السيولة',
  'ملخص اليوم',
  'الفواتير المتأخرة',
  'جهز تذكير واتساب',
  'مخزون منخفض',
  'حالة الخزينة',
];

const SCAN_QUICK_ACTIONS = [
  { label: 'سوي سكان واحفظها', prompt: 'سوي سكان لهذه الفاتورة واحفظها كملف في أرشيف السكان' },
  { label: 'حطها في المشتريات / البضاعة', prompt: 'اقرأ الفاتورة وحطها في المشتريات وأضف الأصناف للبضاعة' },
  { label: 'حطها في المبيعات', prompt: 'اقرأ الفاتورة وحطها في المبيعات' },
  { label: 'سجلها مصروف', prompt: 'اقرأ الإيصال وسجله كمصروف' },
];

const EXPENSE_SOURCE_LABELS: Record<AssistantDraftExpense['source'], string> = {
  cash: 'نقدي (الصندوق)',
  bank: 'تحويل بنكي',
  custody: 'من العهدة',
  rep_paid: 'دفعه المندوب',
  personal: 'شخصي (توثيق فقط)',
};

const PAY_METHOD_LABELS: Record<AssistantDraftSale['payMethod'], string> = {
  cash: 'نقدي',
  bank: 'تحويل بنكي',
  credit: 'آجل',
};

const SCAN_CATEGORY_LABELS: Record<string, string> = {
  archive: 'أرشيف سكان',
  purchase: 'مشتريات وبضاعة',
  sale: 'مبيعات',
  expense: 'مصروفات',
  inventory: 'مخزون',
};

function renderCleanLines(text: string): React.ReactNode {
  const cleaned = text.replace(/\*\*/g, '').replace(/\r\n/g, '\n');
  const lines = cleaned.split('\n');
  return lines.map((line, i) => (
    <React.Fragment key={i}>
      {line}
      {i < lines.length - 1 && <br />}
    </React.Fragment>
  ));
}

function splitReplyAndDetails(replyText: string, explicitDetails?: string): { main: string; details: string } {
  const cleanMain = String(replyText || '').replace(/\r\n/g, '\n').trim();
  const cleanExplicit = String(explicitDetails || '').replace(/\r\n/g, '\n').trim();
  if (cleanExplicit) return { main: cleanMain, details: cleanExplicit };

  const markerMatch = cleanMain.match(/\n(?:\s*(?:#{1,3}\s*)?(?:\*\*)?التفاصيل(?:\*\*)?\s*:?\s*)\n/);
  if (markerMatch && markerMatch.index !== undefined) {
    const main = cleanMain.slice(0, markerMatch.index).trim();
    const details = cleanMain.slice(markerMatch.index + markerMatch[0].length).trim();
    if (main && details) return { main, details };
  }
  return { main: cleanMain, details: '' };
}

function isSectionHeading(line: string): boolean {
  if (/^#{1,3}\s+\S/.test(line)) return true;
  if (/^[-•*]\s/.test(line) || /^\d+[.)]\s/.test(line)) return false;
  if (line.length <= 52 && /:\s*$/.test(line) && !/\d/.test(line)) return true;
  return false;
}

function parseMetricLine(rawLine: string): { label: string; value: string } | null {
  const stripped = rawLine.replace(/^[-•*]\s+/, '').trim();
  const colonIdx = stripped.indexOf(':');
  if (colonIdx <= 0 || colonIdx >= stripped.length - 1) return null;
  const label = stripped.slice(0, colonIdx).trim();
  const value = stripped.slice(colonIdx + 1).trim();
  if (!label || !value || label.length > 42 || value.length > 42) return null;
  if (!/[0-9٠-٩]/.test(value)) return null;
  return { label, value };
}

function renderStructuredReply(text: string): React.ReactNode {
  const cleaned = String(text || '').replace(/\*\*/g, '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return null;

  const blocks = cleaned
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  return (
    <div className="space-y-3.5">
      {blocks.map((block, bIdx) => {
        const lines = block
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);

        return (
          <div key={bIdx} className="space-y-1.5">
            {lines.map((line, lIdx) => {
              if (isSectionHeading(line)) {
                const headingText = line.replace(/^#{1,3}\s+/, '').replace(/:\s*$/, '').trim();
                return (
                  <div
                    key={lIdx}
                    className={`flex items-center gap-2 text-[14.5px] font-extrabold text-[var(--tx)] pb-1 border-b border-[var(--bd)]/65 ${
                      lIdx > 0 ? 'pt-2.5' : ''
                    }`}
                  >
                    <span className="w-1.5 h-4 rounded-full bg-[var(--pri)] shrink-0" />
                    <span className="leading-snug">{headingText}</span>
                  </div>
                );
              }

              const metric = parseMetricLine(line);
              if (metric) {
                return (
                  <div
                    key={lIdx}
                    className="flex items-baseline justify-between gap-3 py-1 px-2.5 rounded-[10px] bg-[var(--surface-2)]/75 border border-[var(--bd)]/45"
                  >
                    <span className="text-[14px] font-semibold text-[var(--mu)] leading-snug min-w-0 break-words">
                      {metric.label}
                    </span>
                    <span className="text-[14.5px] font-extrabold text-[var(--tx)] tabular-nums shrink-0 text-left">
                      {metric.value}
                    </span>
                  </div>
                );
              }

              if (/^[-•*]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
                const isNumbered = /^\d+[.)]\s+/.test(line);
                const prefix = isNumbered ? line.match(/^\d+[.)]/)?.[0] : '•';
                const body = line.replace(/^(?:[-•*]|\d+[.)])\s+/, '').trim();
                return (
                  <div key={lIdx} className="flex items-start gap-2 pr-0.5 text-[14.5px] leading-[1.65] text-[var(--tx)]">
                    <span className="text-[var(--pri)] font-extrabold shrink-0 mt-[1px]">{prefix}</span>
                    <span className="min-w-0 break-words">{body}</span>
                  </div>
                );
              }

              return (
                <div key={lIdx} className="text-[15px] leading-[1.7] text-[var(--tx)] break-words">
                  {line}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function formatSar(val: number, currency?: string): string {
  const n = Number.isFinite(val) ? val : 0;
  return `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency || 'SAR'}`;
}

function buildSafeWhatsAppUrl(phone: string, text: string): string | null {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

async function applyScanFilter(originalDataUrl: string, filter: ScanFilterMode): Promise<{ mimeType: string; base64: string; previewUrl: string }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('ملف الصورة غير صالح أو تالف.'));
    el.src = originalDataUrl;
  });

  const maxDim = 1400;
  let { width, height } = img;
  if (width > maxDim || height > maxDim) {
    const ratio = Math.min(maxDim / width, maxDim / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) throw new Error('تعذر معالجة الصورة.');

  ctx2d.fillStyle = '#FFFFFF';
  ctx2d.fillRect(0, 0, width, height);
  ctx2d.drawImage(img, 0, 0, width, height);

  if (filter !== 'original') {
    const imageData = ctx2d.getImageData(0, 0, width, height);
    const data = imageData.data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (filter === 'bw') {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        // High-contrast crisp document scan curve
        const enhanced = gray > 175 ? 255 : gray < 105 ? Math.max(0, gray * 0.45) : Math.min(255, (gray - 105) * 3.1 + 47);
        data[i] = enhanced;
        data[i + 1] = enhanced;
        data[i + 2] = enhanced;
      } else {
        // Enhanced color scan: lift paper brightness and increase ink contrast
        const boost = (c: number) => {
          const v = (c - 128) * 1.32 + 148;
          return v > 240 ? 255 : v < 0 ? 0 : v;
        };
        data[i] = boost(r);
        data[i + 1] = boost(g);
        data[i + 2] = boost(b);
      }
    }
    ctx2d.putImageData(imageData, 0, 0);
  }

  const previewUrl = canvas.toDataURL('image/jpeg', 0.82);
  const base64 = previewUrl.replace(/^data:image\/jpeg;base64,/, '');
  if (base64.length > 2_350_000) {
    // Re-encode slightly more compressed for large dense scans
    const tighter = canvas.toDataURL('image/jpeg', 0.65);
    const tighterB64 = tighter.replace(/^data:image\/jpeg;base64,/, '');
    if (tighterB64.length > 2_350_000) {
      throw new Error('حجم الصورة كبير جداً، يرجى التقاط صورة أوضح وأقرب.');
    }
    return { mimeType: 'image/jpeg', base64: tighterB64, previewUrl: tighter };
  }
  return { mimeType: 'image/jpeg', base64, previewUrl };
}

async function readFileAsDataUrl(file: File): Promise<string> {
  const isImage =
    file.type.startsWith('image/') ||
    (!file.type && /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name || ''));
  if (!isImage) {
    throw new Error('يرجى اختيار ملف صورة صالح.');
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
    reader.readAsDataURL(file);
  });
}

async function exportScanAsPdf(scan: ScannedDocFull): Promise<void> {
  const dataUrl = `data:${scan.mimeType};base64,${scan.fileBase64}`;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('تعذر قراءة ملف السكان.'));
    el.src = dataUrl;
  });

  const isLandscape = img.width > img.height * 1.1;
  const pdf = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 6;
  const availW = pageW - margin * 2;
  const availH = pageH - margin * 2;
  const ratio = Math.min(availW / img.width, availH / img.height);
  const drawW = img.width * ratio;
  const drawH = img.height * ratio;
  const x = (pageW - drawW) / 2;
  const y = (pageH - drawH) / 2;
  pdf.addImage(dataUrl, scan.mimeType.includes('png') ? 'PNG' : 'JPEG', x, y, drawW, drawH);
  const safeName = (scan.docCode || scan.invoiceNumber || scan.docDate || 'scan').replace(/[^A-Za-z0-9_-]/g, '_');
  const filename = `ORVEX-SCAN-${safeName}.pdf`;
  const blob = pdf.output('blob');
  await saveBlobToDevice(blob, filename, {
    title: filename.replace(/\.pdf$/i, ''),
    shareAfter: true,
  });
}

function downloadScanAsImage(scan: ScannedDocFull): void {
  const ext = scan.mimeType.includes('png') ? 'png' : 'jpg';
  const safeName = (scan.docCode || scan.invoiceNumber || scan.docDate || 'scan').replace(/[^A-Za-z0-9_-]/g, '_');
  const filename = `ORVEX-SCAN-${safeName}.${ext}`;
  void saveBase64ToDevice(scan.fileBase64, filename, {
    mime: scan.mimeType || (ext === 'png' ? 'image/png' : 'image/jpeg'),
    title: filename,
    shareAfter: true,
  });
}

const UNCLEAR_FIELD_LABELS: Record<string, string> = {
  vendorOrParty: 'المورد / الجهة',
  partyName: 'المورد / العميل',
  invoiceNumber: 'رقم الفاتورة',
  date: 'التاريخ',
  subtotal: 'المجموع الفرعي',
  taxAmount: 'الضريبة',
  total: 'الإجمالي',
  amount: 'المبلغ',
  memo: 'البيان',
  lines: 'الأصناف والأسعار',
  expenseItem: 'بند المصروف',
  title: 'العنوان',
  category: 'القسم',
  payMethod: 'طريقة الدفع',
  source: 'المصدر',
  taxMode: 'نوع الضريبة',
  taskTitle: 'عنوان المهمة',
};

function r2Client(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function checkTotalsMismatchClient(opts: {
  linesSum: number;
  subtotal: number;
  taxAmount: number;
  total: number;
  taxMode?: 'exclusive' | 'inclusive';
}): string | null {
  const tol = 0.05;
  const linesSum = r2Client(opts.linesSum);
  const subtotal = r2Client(opts.subtotal);
  const tax = r2Client(opts.taxAmount);
  const total = r2Client(opts.total);
  const issues: string[] = [];

  if (linesSum > 0 && subtotal > 0) {
    const linesMatchSub = Math.abs(linesSum - subtotal) <= tol;
    const linesMatchTotal = opts.taxMode === 'inclusive' && total > 0 && Math.abs(linesSum - total) <= tol;
    if (!linesMatchSub && !linesMatchTotal) {
      issues.push(`مجموع الأصناف (${linesSum.toFixed(2)}) لا يساوي المجموع الفرعي (${subtotal.toFixed(2)})`);
    }
  }
  if (subtotal > 0 && total > 0) {
    const expected = r2Client(subtotal + tax);
    const matchWithTax = Math.abs(expected - total) <= tol;
    const matchInclusive = opts.taxMode === 'inclusive' && Math.abs(subtotal - total) <= tol;
    if (!matchWithTax && !matchInclusive) {
      issues.push(`الفرعي + الضريبة (${expected.toFixed(2)}) لا يساوي الإجمالي (${total.toFixed(2)})`);
    }
  } else if (linesSum > 0 && total > 0) {
    const expected = r2Client(linesSum + tax);
    if (Math.abs(expected - total) > tol && Math.abs(linesSum - total) > tol) {
      issues.push(`مجموع الأصناف + الضريبة (${expected.toFixed(2)}) لا يساوي الإجمالي (${total.toFixed(2)})`);
    }
  }
  return issues.length ? `تنبيه عدم تطابق: ${issues.join('، ')}.` : null;
}

function dupSignature(list: DuplicateMatch[]): string {
  return list
    .map((m) => `${m.source}:${m.id}:${m.confidence}`)
    .sort()
    .join('|');
}

function buildDuplicateCheckPayload(d: AssistantDraft): Record<string, unknown> | null {
  if (d.type === 'purchase') {
    return {
      kind: 'purchase',
      invoiceNumber: d.invoiceNumber || '',
      date: d.date,
      total: d.estimatedTotal,
      partyName: d.partyName,
      partyId: d.partyId || undefined,
    };
  }
  if (d.type === 'sale') {
    return {
      kind: 'sale',
      date: d.date,
      total: d.estimatedTotal,
      partyName: d.partyName,
      partyId: d.partyId || undefined,
    };
  }
  if (d.type === 'expense') {
    return {
      kind: 'expense',
      date: d.date,
      total: d.amount,
      partyName: d.expenseItem,
    };
  }
  if (d.type === 'receipt') {
    return {
      kind: 'receipt',
      date: d.date,
      total: d.amount,
      partyName: d.partyName,
      partyId: d.partyId || undefined,
    };
  }
  if (d.type === 'scan_archive') {
    return {
      kind: d.category,
      invoiceNumber: d.invoiceNumber || '',
      date: d.date,
      total: d.total,
      partyName: d.vendorOrParty || '',
    };
  }
  return null;
}

function makeClientOpId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fallback below
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function DraftConfirmationCard({
  item,
  ctx,
  attachedScan,
  onUpdate,
  onScanSaved,
}: {
  item: DraftStateItem;
  ctx: AppCtx;
  attachedScan?: { mimeType: string; base64: string };
  onUpdate: (next: DraftStateItem) => void;
  onScanSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<AssistantDraft>(item.draft);
  const [errMsg, setErrMsg] = useState('');
  const [reviewedFields, setReviewedFields] = useState<Set<string>>(() => new Set());
  const [liveDuplicates, setLiveDuplicates] = useState<DuplicateMatch[]>(() =>
    'duplicateMatches' in item.draft && Array.isArray(item.draft.duplicateMatches) ? item.draft.duplicateMatches : [],
  );
  const [dismissedDupSig, setDismissedDupSig] = useState<string>('');
  const [dupConfirmPending, setDupConfirmPending] = useState<'approve' | 'archive' | null>(null);
  const [purchaseTaxEdited, setPurchaseTaxEdited] = useState(false);
  const draftOpIdRef = useRef<string>(makeClientOpId());
  const approveLockRef = useRef(false);
  const currency = ctx.settings?.currency || 'SAR';
  const taxEnabled = Boolean(ctx.settings?.taxEnabled);
  const taxRate = Number(ctx.settings?.taxRate ?? 15) / 100;

  useEffect(() => {
    setDraft(item.draft);
    setReviewedFields(new Set());
    setLiveDuplicates(
      'duplicateMatches' in item.draft && Array.isArray(item.draft.duplicateMatches) ? item.draft.duplicateMatches : [],
    );
    setDismissedDupSig('');
    setDupConfirmPending(null);
    setPurchaseTaxEdited(false);
  }, [item.draft]);

  const isDone = item.status !== 'pending';
  const isSalePriceLocked = draft.type === 'sale' && Boolean(draft.priceLocked);

  const unreviewedUnclear = (draft.unclearFields || []).filter((f) => !reviewedFields.has(f));
  const isUnclear = (field: string) => unreviewedUnclear.includes(field);
  const markReviewed = (field: string) => {
    if (reviewedFields.has(field)) return;
    setReviewedFields((prev) => {
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };

  const inputCls = (field: string, base: string) =>
    `${base} ${
      isUnclear(field)
        ? 'border-[var(--wa)] ring-1 ring-[var(--wa)]/45 bg-[var(--warning-soft)]/35'
        : 'border-[var(--bd)] bg-[var(--card)]'
    }`;

  const currentDupSig = dupSignature(liveDuplicates);
  const showDupWarning = liveDuplicates.length > 0 && dismissedDupSig !== currentDupSig;

  const liveMismatchMsg = (() => {
    if (draft.type === 'purchase') {
      const ls = r2Client(draft.lines.reduce((acc, l) => acc + l.qty * l.price, 0));
      return checkTotalsMismatchClient({
        linesSum: ls,
        subtotal: draft.subtotal,
        taxAmount: draft.taxAmount,
        total: draft.estimatedTotal,
        taxMode: draft.taxMode,
      });
    }
    if (draft.type === 'scan_archive') {
      const ls = r2Client(draft.itemsSummary.reduce((acc, l) => acc + l.qty * l.price, 0));
      return checkTotalsMismatchClient({
        linesSum: ls,
        subtotal: draft.subtotal,
        taxAmount: draft.taxAmount,
        total: draft.total,
      });
    }
    return null;
  })();

  function recalcPurchase(
    nextLines: AssistantDraftPurchaseLine[],
    nextTaxMode: 'exclusive' | 'inclusive',
    manualTax?: number,
  ): Pick<AssistantDraftPurchase, 'lines' | 'subtotal' | 'taxAmount' | 'estimatedTotal'> {
    const lineSum = r2Client(nextLines.reduce((acc, x) => acc + (Number(x.qty) || 0) * (Number(x.price) || 0), 0));
    const useManualTax = manualTax !== undefined || (purchaseTaxEdited && nextTaxMode === 'exclusive');
    const taxAmount =
      manualTax !== undefined
        ? r2Client(Math.max(0, manualTax))
        : useManualTax && draft.type === 'purchase'
          ? r2Client(Math.max(0, draft.taxAmount))
          : taxEnabled && nextTaxMode === 'exclusive'
            ? r2Client(lineSum * taxRate)
            : nextTaxMode === 'inclusive' && taxEnabled && taxRate > 0
              ? r2Client(lineSum - lineSum / (1 + taxRate))
              : 0;
    const subtotal =
      nextTaxMode === 'inclusive' && taxEnabled && taxRate > 0 ? r2Client(Math.max(0, lineSum - taxAmount)) : lineSum;
    const estimatedTotal = nextTaxMode === 'exclusive' ? r2Client(lineSum + taxAmount) : lineSum;
    return { lines: nextLines, subtotal, taxAmount, estimatedTotal };
  }

  function recalcSaleTotal(nextLines: AssistantDraftSaleLine[], taxMode: 'exclusive' | 'inclusive'): number {
    const sub = r2Client(nextLines.reduce((acc, x) => acc + (Number(x.qty) || 0) * (Number(x.price) || 0), 0));
    return taxEnabled && taxMode === 'exclusive' ? r2Client(sub * (1 + taxRate)) : sub;
  }

  async function recheckDuplicatesBeforeSave(action: 'approve' | 'archive', forceProceed: boolean): Promise<boolean> {
    if (forceProceed) return true;
    const payload = buildDuplicateCheckPayload(draft);
    if (!payload) return true;
    try {
      const res = await apiFetch<{ duplicates?: DuplicateMatch[] }>('/api/assistant/check-duplicate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const fresh = Array.isArray(res.duplicates) ? res.duplicates : [];
      setLiveDuplicates(fresh);
      const freshSig = dupSignature(fresh);
      if (fresh.length > 0 && dismissedDupSig !== freshSig) {
        setDupConfirmPending(action);
        return false;
      }
      return true;
    } catch {
      // Offline or transient error: do not hard-block authorized save/offline queue
      return true;
    }
  }

  async function persistAttachedScan(opts: {
    category: 'archive' | 'sale' | 'purchase' | 'expense' | 'inventory';
    title: string;
    vendorOrParty?: string;
    invoiceNumber?: string;
    docDate: string;
    subtotal?: number;
    taxAmount?: number;
    total?: number;
    docId?: string | null;
    docCode?: string | null;
    extracted?: Record<string, unknown>;
  }): Promise<DuplicateMatch[]> {
    if (!attachedScan) return [];
    const res = await apiFetch<{ scan?: { duplicateWarnings?: DuplicateMatch[] } }>('/api/scans', {
      method: 'POST',
      body: JSON.stringify({
        category: opts.category,
        title: opts.title,
        vendorOrParty: opts.vendorOrParty || '',
        invoiceNumber: opts.invoiceNumber || '',
        docDate: opts.docDate,
        subtotal: opts.subtotal || 0,
        taxAmount: opts.taxAmount || 0,
        total: opts.total || 0,
        currency,
        docId: opts.docId || null,
        docCode: opts.docCode || null,
        mimeType: attachedScan.mimeType,
        fileBase64: attachedScan.base64,
        extracted: opts.extracted || {},
      }),
    });
    onScanSaved();
    return Array.isArray(res?.scan?.duplicateWarnings) ? res.scan!.duplicateWarnings! : [];
  }

  async function handleArchiveOnly(forceProceed = false) {
    if (busy || isDone || !attachedScan) return;
    setErrMsg('');
    setBusy(true);
    try {
      const ok = await recheckDuplicatesBeforeSave('archive', forceProceed);
      if (!ok) return;
      setDupConfirmPending(null);
      const meta =
        draft.type === 'scan_archive'
          ? {
              category: draft.category,
              title: draft.title,
              vendorOrParty: draft.vendorOrParty,
              invoiceNumber: draft.invoiceNumber,
              docDate: draft.date,
              subtotal: draft.subtotal,
              taxAmount: draft.taxAmount,
              total: draft.total,
              extracted: { items: draft.itemsSummary, memo: draft.memo },
            }
          : draft.type === 'purchase'
            ? {
                category: 'purchase' as const,
                title: draft.title,
                vendorOrParty: draft.partyName,
                invoiceNumber: draft.invoiceNumber || '',
                docDate: draft.date,
                subtotal: draft.subtotal,
                taxAmount: draft.taxAmount,
                total: draft.estimatedTotal,
                extracted: { items: draft.lines, memo: draft.memo },
              }
            : draft.type === 'expense'
              ? {
                  category: 'expense' as const,
                  title: draft.title,
                  vendorOrParty: draft.expenseItem,
                  docDate: draft.date,
                  total: draft.amount,
                  extracted: { memo: draft.memo },
                }
              : draft.type === 'sale'
                ? {
                    category: 'sale' as const,
                    title: draft.title,
                    vendorOrParty: draft.partyName,
                    docDate: draft.date,
                    total: draft.estimatedTotal,
                    extracted: { items: draft.lines, memo: draft.memo },
                  }
                : {
                    category: 'archive' as const,
                    title: draft.title,
                    docDate: draft.date,
                  };
      const saveWarnings = await persistAttachedScan(meta);
      onUpdate({
        ...item,
        draft,
        status: 'archived_only',
        resultText: saveWarnings.length ? 'حُفظ في الأرشيف (مع تنبيه تكرار)' : 'حُفظ ملف سكان في الأرشيف ✓',
      });
      ctx.notify(
        saveWarnings.length ? 'تم الحفظ في الأرشيف مع رصد تشابه محتمل بفاتورة سابقة' : 'تم حفظ ملف السكان في الأرشيف بنجاح',
        saveWarnings.length ? 'warn' : 'ok',
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر حفظ ملف السكان.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(forceProceed = false) {
    if (busy || isDone || approveLockRef.current) return;
    approveLockRef.current = true;
    setErrMsg('');
    setBusy(true);
    try {
      const ok = await recheckDuplicatesBeforeSave('approve', forceProceed);
      if (!ok) return;
      setDupConfirmPending(null);
      if (draft.type === 'scan_archive') {
        if (!attachedScan) {
          throw new Error('صورة السكان غير متاحة حالياً — أعد إرفاق الصورة لحفظها.');
        }
        const saveWarnings = await persistAttachedScan({
          category: draft.category,
          title: draft.title,
          vendorOrParty: draft.vendorOrParty,
          invoiceNumber: draft.invoiceNumber,
          docDate: draft.date,
          subtotal: draft.subtotal,
          taxAmount: draft.taxAmount,
          total: draft.total,
          extracted: { items: draft.itemsSummary, memo: draft.memo },
        });
        onUpdate({
          ...item,
          draft,
          status: 'approved',
          resultText: saveWarnings.length ? 'تم الحفظ (مع تنبيه تكرار)' : 'تم حفظ ملف السكان ✓',
        });
        ctx.notify(
          saveWarnings.length ? 'تم حفظ ملف السكان مع تنبيه بتشابه فاتورة سابقة' : 'تم حفظ ملف السكان في الأرشيف بنجاح',
          saveWarnings.length ? 'warn' : 'ok',
        );
      } else if (draft.type === 'expense') {
        if (!Number.isFinite(draft.amount) || draft.amount <= 0) {
          throw new Error('يرجى إدخال مبلغ صحيح أكبر من صفر.');
        }
        const res = await ctx.postDoc(
          {
            opId: draftOpIdRef.current,
            kind: 'expense',
            source: draft.source,
            expenseItem: draft.expenseItem.trim() || 'مصروف تشغيلي',
            amount: draft.amount,
            date: draft.date,
            memo: draft.memo,
            repId: ctx.user.repId || undefined,
          },
          `مصروف: ${draft.expenseItem}`,
        );
        const posted = (res.doc && typeof res.doc === 'object' ? res.doc : res) as { id?: unknown; code?: unknown };
        const code = typeof posted.code === 'string' ? posted.code : null;
        const docId = typeof posted.id === 'string' ? posted.id : null;
        if (attachedScan && !res.queuedOffline) {
          await persistAttachedScan({
            category: 'expense',
            title: `إيصال مصروف: ${draft.expenseItem}`,
            vendorOrParty: draft.expenseItem,
            docDate: draft.date,
            total: draft.amount,
            docId,
            docCode: code,
            extracted: { memo: draft.memo },
          }).catch(() => undefined);
        }
        if (res.queuedOffline) {
          onUpdate({ ...item, draft, status: 'queued_offline', resultText: 'حُفظ دون اتصال وسيُرحّل تلقائياً' });
        } else if (res.pendingApproval) {
          onUpdate({ ...item, draft, status: 'pending_approval', resultText: 'أُرسل للاعتماد' });
        } else {
          onUpdate({
            ...item,
            draft,
            status: 'approved',
            resultText: code ? `تم الاعتماد وحفظ السكان (${code})` : 'تم الاعتماد والترحيل',
          });
        }
      } else if (draft.type === 'receipt') {
        if (!Number.isFinite(draft.amount) || draft.amount <= 0) {
          throw new Error('يرجى إدخال مبلغ صحيح أكبر من صفر.');
        }
        const res = await ctx.postDoc(
          {
            opId: draftOpIdRef.current,
            kind: 'receipt',
            partyId: draft.partyId,
            amount: draft.amount,
            payMethod: draft.payMethod,
            date: draft.date,
            memo: draft.memo,
            repId: ctx.user.repId || undefined,
          },
          `سند قبض: ${draft.partyName}`,
        );
        const posted = (res.doc && typeof res.doc === 'object' ? res.doc : res) as { code?: unknown };
        const code = typeof posted.code === 'string' ? posted.code : '';
        if (res.queuedOffline) {
          onUpdate({ ...item, draft, status: 'queued_offline', resultText: 'حُفظ دون اتصال وسيُرحّل تلقائياً' });
        } else {
          onUpdate({ ...item, draft, status: 'approved', resultText: code ? `تم الاعتماد (${code})` : 'تم اعتماد سند القبض' });
        }
      } else if (draft.type === 'purchase') {
        // Auto-create any new items detected from scanned invoice before posting purchase
        const resolvedLines: Array<{
          itemId: string;
          itemName: string;
          qty: number;
          price: number;
          unitName: string;
          unitFactor: number;
          loc: string;
        }> = [];
        for (const l of draft.lines) {
          let targetItemId = l.itemId;
          if (!targetItemId || l.isNewItem) {
            const created = await apiFetch<{ item: { id: string; name: string } }>('/api/inventory/items', {
              method: 'POST',
              body: JSON.stringify({
                name: l.itemName,
                unitName: l.unitName || 'حبة',
                cost: l.price,
                price: l.price > 0 ? Math.round(l.price * 1.2 * 100) / 100 : 0,
              }),
            });
            targetItemId = created.item.id;
          }
          resolvedLines.push({
            itemId: targetItemId,
            itemName: l.itemName,
            qty: l.qty,
            price: l.price,
            unitName: l.unitName,
            unitFactor: l.unitFactor,
            loc: l.loc,
          });
        }

        const res = await ctx.postDoc(
          {
            opId: draftOpIdRef.current,
            kind: 'purchase',
            partyId: draft.partyId,
            payMethod: draft.payMethod,
            date: draft.date,
            supplierInvoiceNo: draft.invoiceNumber?.trim() || undefined,
            memo: [draft.invoiceNumber ? `رقم فاتورة المورد: ${draft.invoiceNumber}` : '', draft.memo].filter(Boolean).join(' — '),
            taxMode: draft.taxMode,
            lines: resolvedLines,
          },
          `فاتورة شراء: ${draft.partyName}`,
        );
        const posted = (res.doc && typeof res.doc === 'object' ? res.doc : res) as { id?: unknown; code?: unknown };
        const code = typeof posted.code === 'string' ? posted.code : null;
        const docId = typeof posted.id === 'string' ? posted.id : null;
        if (attachedScan && !res.queuedOffline) {
          await persistAttachedScan({
            category: 'purchase',
            title: `فاتورة مشتريات: ${draft.partyName}`,
            vendorOrParty: draft.partyName,
            invoiceNumber: draft.invoiceNumber || '',
            docDate: draft.date,
            subtotal: draft.subtotal,
            taxAmount: draft.taxAmount,
            total: draft.estimatedTotal,
            docId,
            docCode: code,
            extracted: { items: resolvedLines, memo: draft.memo },
          }).catch(() => undefined);
        }
        if (res.queuedOffline) {
          onUpdate({ ...item, draft, status: 'queued_offline', resultText: 'حُفظت دون اتصال وستُرحّل تلقائياً' });
        } else {
          onUpdate({
            ...item,
            draft,
            status: 'approved',
            resultText: code ? `تم تسجيل المشتريات والبضاعة (${code})` : 'تم تسجيل المشتريات والبضاعة',
          });
        }
      } else if (draft.type === 'sale') {
        const res = await ctx.postDoc(
          {
            opId: draftOpIdRef.current,
            kind: 'sale',
            partyId: draft.partyId,
            payMethod: draft.payMethod,
            date: draft.date,
            memo: draft.memo,
            taxMode: draft.taxMode,
            repId: ctx.user.repId || undefined,
            lines: draft.lines.map((l) => ({
              itemId: l.itemId,
              itemName: l.itemName,
              qty: l.qty,
              price: l.price,
              unitName: l.unitName,
              unitFactor: l.unitFactor,
              loc: l.loc,
            })),
          },
          `فاتورة بيع: ${draft.partyName}`,
        );
        const posted = (res.doc && typeof res.doc === 'object' ? res.doc : res) as { id?: unknown; code?: unknown };
        const code = typeof posted.code === 'string' ? posted.code : null;
        const docId = typeof posted.id === 'string' ? posted.id : null;
        if (attachedScan && !res.queuedOffline) {
          await persistAttachedScan({
            category: 'sale',
            title: `فاتورة مبيعات: ${draft.partyName}`,
            vendorOrParty: draft.partyName,
            docDate: draft.date,
            total: draft.estimatedTotal,
            docId,
            docCode: code,
            extracted: { items: draft.lines, memo: draft.memo },
          }).catch(() => undefined);
        }
        if (res.queuedOffline) {
          onUpdate({ ...item, draft, status: 'queued_offline', resultText: 'حُفظت دون اتصال وستُرحّل تلقائياً' });
        } else {
          onUpdate({
            ...item,
            draft,
            status: 'approved',
            resultText: code ? `تم إصدار الفاتورة (${code})` : 'تم إصدار الفاتورة',
          });
        }
      } else if (draft.type === 'task') {
        if (!draft.taskTitle.trim()) {
          throw new Error('يرجى كتابة عنوان المهمة.');
        }
        await apiFetch('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({ title: draft.taskTitle.trim(), date: draft.date }),
          tenantId: ctx.user.tenantId,
          offlineLabel: `مهمة: ${draft.taskTitle.trim()}`,
        });
        await ctx.refreshAll();
        onUpdate({ ...item, draft, status: 'approved', resultText: 'تمت إضافة المهمة للتقويم' });
      }
      setEditing(false);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر تنفيذ العملية حالياً.');
    } finally {
      approveLockRef.current = false;
      setBusy(false);
    }
  }

  function handleDiscard() {
    onUpdate({ ...item, status: 'discarded', resultText: 'تم إلغاء المسودة' });
    setEditing(false);
  }

  const headerIcon =
    draft.type === 'expense' ? (
      <Receipt className="w-4 h-4 text-[var(--pri)]" />
    ) : draft.type === 'receipt' ? (
      <Wallet className="w-4 h-4 text-[var(--ok)]" />
    ) : draft.type === 'purchase' ? (
      <Package className="w-4 h-4 text-[var(--pri)]" />
    ) : draft.type === 'scan_archive' ? (
      <ScanLine className="w-4 h-4 text-[var(--pri)]" />
    ) : draft.type === 'sale' ? (
      <Sparkles className="w-4 h-4 text-[var(--pri)]" />
    ) : (
      <CheckCircle2 className="w-4 h-4 text-[var(--pri)]" />
    );

  const approveLabel =
    draft.type === 'scan_archive'
      ? 'حفظ ملف السكان'
      : draft.type === 'purchase'
        ? 'تسجيل بالمشتريات والبضاعة'
        : draft.type === 'sale'
          ? 'تسجيل بالمبيعات'
          : 'اعتماد وترحيل';

  return (
    <div className="rounded-[16px] bg-[var(--surface-2)] border border-[var(--pri)]/30 p-3 space-y-2.5 text-[13.5px]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[var(--tx)] min-w-0">
          {headerIcon}
          <span className="truncate">{draft.title}</span>
        </div>
        {item.status === 'pending' ? (
          <span className="shrink-0 text-[12px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--pri)]">
            {attachedScan ? 'مرفق سكان' : 'بانتظار التأكيد'}
          </span>
        ) : item.status === 'discarded' ? (
          <span className="shrink-0 text-[12px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--card)] text-[var(--mu)] border border-[var(--bd)]">
            ملغاة
          </span>
        ) : (
          <span className="shrink-0 text-[12px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--success-soft)] text-[var(--ok)]">
            {item.resultText || 'تم التنفيذ'}
          </span>
        )}
      </div>

      {/* Unclear fields indicator (Phase 4) */}
      {!isDone && unreviewedUnclear.length > 0 && (
        <div className="rounded-[12px] border border-[var(--wa)]/50 bg-[var(--warning-soft)]/80 px-2.5 py-2 text-[12.5px] text-[var(--wa)] leading-relaxed flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <span className="font-bold">حقول غير واضحة تحتاج مراجعتك: </span>
            <span className="font-medium">
              {unreviewedUnclear.map((f) => UNCLEAR_FIELD_LABELS[f] || f).join('، ')}
            </span>
          </div>
        </div>
      )}

      {/* Duplicate invoice warning (Phase 4 — reviewable & dismissible, never hard-blocks) */}
      {!isDone && showDupWarning && (
        <div className="rounded-[12px] border border-[var(--wa)] bg-[var(--warning-soft)]/90 p-2.5 space-y-2 text-[12.5px]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5 text-[var(--wa)] font-bold min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>تحذير: احتمال وجود فاتورة مكررة ({liveDuplicates.length})</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setDismissedDupSig(currentDupSig);
                setDupConfirmPending(null);
              }}
              className="shrink-0 text-[11.5px] font-bold px-2 py-0.5 rounded-md bg-[var(--card)] border border-[var(--wa)]/40 text-[var(--wa)] cursor-pointer"
            >
              تجاهل
            </button>
          </div>
          <div className="space-y-1.5">
            {liveDuplicates.slice(0, 3).map((m) => (
              <div
                key={`${m.source}:${m.id}`}
                className="rounded-[9px] bg-[var(--card)]/90 border border-[var(--wa)]/30 px-2.5 py-1.5 space-y-0.5 text-[12px] text-[var(--tx)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold truncate">
                    {m.source === 'doc' ? 'مستند مسجل' : 'أرشيف السكان'} — {m.invoiceNumber || m.code}
                  </span>
                  <span
                    className={`shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded ${
                      m.confidence === 'high'
                        ? 'bg-[var(--error-soft)] text-[var(--er)]'
                        : 'bg-[var(--warning-soft)] text-[var(--wa)]'
                    }`}
                  >
                    {m.confidence === 'high' ? 'تطابق عالٍ' : 'تشابه محتمل'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[var(--mu)]">
                  <span className="truncate">{m.partyName || m.reason}</span>
                  <span dir="ltr" className="shrink-0 font-semibold text-[var(--tx)]">
                    {m.date} • {formatSar(m.total, currency)}
                  </span>
                </div>
                <div className="text-[11.5px] text-[var(--wa)]">{m.reason}</div>
              </div>
            ))}
          </div>
          {dupConfirmPending && (
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => (dupConfirmPending === 'archive' ? handleArchiveOnly(true) : handleApprove(true))}
                className="flex-1 min-h-[38px] px-2.5 rounded-[10px] bg-[var(--wa)] text-white text-[12.5px] font-bold cursor-pointer disabled:opacity-50"
              >
                {dupConfirmPending === 'archive' ? 'حفظ رغم التحذير' : 'اعتماد رغم التحذير'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDupConfirmPending(null)}
                className="min-h-[38px] px-3 rounded-[10px] bg-[var(--card)] border border-[var(--bd)] text-[var(--tx)] text-[12.5px] font-semibold cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          )}
        </div>
      )}

      {/* Body Summary or Inline Edit */}
      {!editing ? (
        <div className="space-y-1 text-[var(--tx)] leading-relaxed">
          {draft.type === 'scan_archive' && (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">القسم</span>
                <span className="font-semibold">{SCAN_CATEGORY_LABELS[draft.category] || 'أرشيف سكان'}</span>
              </div>
              {draft.vendorOrParty && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--mu)]">المورد / الجهة</span>
                  <span className="font-semibold">{draft.vendorOrParty}</span>
                </div>
              )}
              {draft.invoiceNumber && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--mu)]">رقم الفاتورة</span>
                  <span dir="ltr" className="font-semibold">{draft.invoiceNumber}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">التاريخ</span>
                <span dir="ltr">{draft.date}</span>
              </div>
              {draft.total > 0 && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--mu)]">الإجمالي</span>
                  <span className="font-bold text-[var(--pri)]">{formatSar(draft.total, currency)}</span>
                </div>
              )}
              {draft.taxAmount > 0 && (
                <div className="flex justify-between gap-2 text-[12.5px] font-medium">
                  <span className="text-[var(--mu)]">الضريبة</span>
                  <span>{formatSar(draft.taxAmount, currency)}</span>
                </div>
              )}
              {draft.itemsSummary.length > 0 && (
                <div className="space-y-1 py-1 border-y border-[var(--bd)]/70">
                  {draft.itemsSummary.slice(0, 6).map((it, idx) => (
                    <div key={idx} className="flex justify-between gap-2 text-[12.5px] font-medium">
                      <span className="truncate">{it.name} × {it.qty}</span>
                      <span className="shrink-0 font-bold">{formatSar(it.price, currency)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {draft.type === 'expense' && (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">البند</span>
                <span className="font-semibold">{draft.expenseItem}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">المبلغ</span>
                <span className="font-bold text-[var(--pri)]">{formatSar(draft.amount, currency)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">المصدر</span>
                <span>{EXPENSE_SOURCE_LABELS[draft.source]}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">التاريخ</span>
                <span dir="ltr">{draft.date}</span>
              </div>
              {draft.memo && <div className="text-[12.5px] font-medium text-[var(--mu)] pt-0.5">{draft.memo}</div>}
            </>
          )}

          {draft.type === 'receipt' && (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">العميل</span>
                <span className="font-semibold">{draft.partyName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">المبلغ</span>
                <span className="font-bold text-[var(--ok)]">{formatSar(draft.amount, currency)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">الطريقة</span>
                <span>{draft.payMethod === 'bank' ? 'تحويل بنكي' : 'نقدي'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">التاريخ</span>
                <span dir="ltr">{draft.date}</span>
              </div>
              {draft.memo && <div className="text-[12.5px] font-medium text-[var(--mu)] pt-0.5">{draft.memo}</div>}
            </>
          )}

          {draft.type === 'purchase' && (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">المورد</span>
                <span className="font-semibold">{draft.partyName}</span>
              </div>
              {draft.invoiceNumber && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--mu)]">رقم الفاتورة</span>
                  <span dir="ltr" className="font-semibold">{draft.invoiceNumber}</span>
                </div>
              )}
              <div className="space-y-1 py-1 border-y border-[var(--bd)]/70">
                {draft.lines.map((l, idx) => (
                  <div key={`${l.itemName}-${idx}`} className="flex items-center justify-between gap-2 text-[12.5px] font-medium">
                    <span className="truncate">
                      {l.itemName} × {l.qty} {l.unitName}
                      {l.isNewItem && (
                        <span className="mr-1.5 px-1.5 py-0.5 rounded bg-[var(--success-soft)] text-[var(--ok)] text-[11.5px] font-bold">
                          جديد
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-bold">{formatSar(l.qty * l.price, currency)}</span>
                  </div>
                ))}
              </div>
              {draft.taxAmount > 0 && (
                <div className="flex justify-between gap-2 text-[12.5px] font-medium">
                  <span className="text-[var(--mu)]">الضريبة</span>
                  <span>{formatSar(draft.taxAmount, currency)}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">الإجمالي</span>
                <span className="font-bold text-[var(--pri)]">{formatSar(draft.estimatedTotal, currency)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">الدفع</span>
                <span>{PAY_METHOD_LABELS[draft.payMethod]}</span>
              </div>
            </>
          )}

          {draft.type === 'sale' && (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">العميل</span>
                <span className="font-semibold">{draft.partyName}</span>
              </div>
              <div className="space-y-1 py-1 border-y border-[var(--bd)]/70">
                {draft.lines.map((l, idx) => (
                  <div key={`${l.itemId}-${idx}`} className="flex justify-between gap-2 text-[12.5px] font-medium">
                    <span className="truncate">
                      {l.itemName} × {l.qty} {l.unitName}
                    </span>
                    <span className="shrink-0 font-bold">{formatSar(l.qty * l.price, currency)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">الإجمالي التقريبي</span>
                <span className="font-bold text-[var(--pri)]">{formatSar(draft.estimatedTotal, currency)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--mu)]">طريقة السداد</span>
                <span>{PAY_METHOD_LABELS[draft.payMethod]}</span>
              </div>
            </>
          )}

          {draft.type === 'task' && (
            <>
              <div className="font-semibold">{draft.taskTitle}</div>
              <div className="flex justify-between gap-2 text-[12.5px] font-medium">
                <span className="text-[var(--mu)]">التاريخ</span>
                <span dir="ltr">{draft.date}</span>
              </div>
            </>
          )}

          {draft.note && (
            <div className="text-[12.5px] font-medium text-[var(--wa)] bg-[var(--warning-soft)]/80 rounded-[10px] px-2.5 py-1.5 mt-1">
              {draft.note}
            </div>
          )}
          {liveMismatchMsg && !draft.note?.includes('عدم تطابق') && (
            <div className="text-[12.5px] font-medium text-[var(--wa)] bg-[var(--warning-soft)]/80 rounded-[10px] px-2.5 py-1.5 mt-1">
              {liveMismatchMsg}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {liveMismatchMsg && (
            <div className="text-[12px] font-semibold text-[var(--wa)] bg-[var(--warning-soft)]/85 border border-[var(--wa)]/40 rounded-[10px] px-2.5 py-1.5 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{liveMismatchMsg}</span>
            </div>
          )}

          {draft.type === 'scan_archive' && (
            <>
              <div className="space-y-1">
                <label className="text-[11.5px] font-semibold text-[var(--mu)]">عنوان الملف</label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => {
                    markReviewed('title');
                    setDraft({ ...draft, title: e.target.value });
                  }}
                  placeholder="عنوان الملف"
                  className={inputCls('title', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12.5px]')}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">القسم</label>
                  <select
                    value={draft.category}
                    onChange={(e) => {
                      markReviewed('category');
                      setDraft({ ...draft, category: e.target.value as AssistantDraftScanArchive['category'] });
                    }}
                    className={inputCls('category', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12.5px]')}
                  >
                    {Object.entries(SCAN_CATEGORY_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">التاريخ</label>
                  <input
                    type="date"
                    value={draft.date}
                    onChange={(e) => {
                      markReviewed('date');
                      setDraft({ ...draft, date: e.target.value });
                    }}
                    className={inputCls('date', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12px]')}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">المورد / الجهة</label>
                  <input
                    type="text"
                    value={draft.vendorOrParty}
                    onChange={(e) => {
                      markReviewed('vendorOrParty');
                      setDraft({ ...draft, vendorOrParty: e.target.value });
                    }}
                    placeholder="اسم المورد/العميل"
                    className={inputCls('vendorOrParty', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">رقم الفاتورة</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.invoiceNumber}
                    onChange={(e) => {
                      markReviewed('invoiceNumber');
                      setDraft({ ...draft, invoiceNumber: e.target.value });
                    }}
                    placeholder="INV-..."
                    className={inputCls('invoiceNumber', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--mu)]">الفرعي</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={draft.subtotal}
                    onChange={(e) => {
                      markReviewed('subtotal');
                      const sub = r2Client(Math.max(0, Number(e.target.value) || 0));
                      setDraft({ ...draft, subtotal: sub, total: r2Client(sub + draft.taxAmount) });
                    }}
                    className={inputCls('subtotal', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12px]')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--mu)]">الضريبة</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={draft.taxAmount}
                    onChange={(e) => {
                      markReviewed('taxAmount');
                      const tax = r2Client(Math.max(0, Number(e.target.value) || 0));
                      setDraft({ ...draft, taxAmount: tax, total: r2Client(draft.subtotal + tax) });
                    }}
                    className={inputCls('taxAmount', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12px]')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--mu)]">الإجمالي</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={draft.total}
                    onChange={(e) => {
                      markReviewed('total');
                      setDraft({ ...draft, total: r2Client(Math.max(0, Number(e.target.value) || 0)) });
                    }}
                    className={inputCls('total', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12px] font-bold')}
                  />
                </div>
              </div>
              {draft.itemsSummary.length > 0 && (
                <div className="space-y-1.5 pt-1 border-t border-[var(--bd)]/70">
                  <div className="flex items-center justify-between text-[11.5px] font-bold text-[var(--mu)]">
                    <span className={isUnclear('lines') ? 'text-[var(--wa)]' : ''}>الأصناف ({draft.itemsSummary.length})</span>
                    <button
                      type="button"
                      onClick={() => {
                        const ls = r2Client(draft.itemsSummary.reduce((acc, it) => acc + it.qty * it.price, 0));
                        markReviewed('subtotal');
                        markReviewed('total');
                        setDraft({ ...draft, subtotal: ls, total: r2Client(ls + draft.taxAmount) });
                      }}
                      className="text-[11px] font-bold text-[var(--pri)] cursor-pointer"
                    >
                      احسب الإجمالي من الأصناف
                    </button>
                  </div>
                  {draft.itemsSummary.map((it, idx) => (
                    <div
                      key={idx}
                      className={`rounded-[10px] p-2 border space-y-1.5 ${
                        isUnclear('lines') ? 'border-[var(--wa)]/60 bg-[var(--warning-soft)]/30' : 'border-[var(--bd)] bg-[var(--card)]/70'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={it.name}
                          onChange={(e) => {
                            markReviewed('lines');
                            const next = draft.itemsSummary.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x));
                            setDraft({ ...draft, itemsSummary: next });
                          }}
                          placeholder="اسم الصنف"
                          className="flex-1 min-w-0 min-h-[36px] px-2 rounded-[8px] bg-[var(--card)] border border-[var(--bd)] text-[12px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            markReviewed('lines');
                            const next = draft.itemsSummary.filter((_, i) => i !== idx);
                            setDraft({ ...draft, itemsSummary: next });
                          }}
                          aria-label="حذف السطر"
                          className="min-h-[36px] w-[36px] rounded-[8px] border border-[var(--bd)] bg-[var(--card)] text-[var(--mu)] hover:text-[var(--er)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.qty}
                          onChange={(e) => {
                            markReviewed('lines');
                            const qty = Math.max(0, Number(e.target.value) || 0);
                            const next = draft.itemsSummary.map((x, i) => (i === idx ? { ...x, qty } : x));
                            setDraft({ ...draft, itemsSummary: next });
                          }}
                          placeholder="الكمية"
                          className="w-full min-h-[36px] px-2 rounded-[8px] bg-[var(--card)] border border-[var(--bd)] text-[12px]"
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.price}
                          onChange={(e) => {
                            markReviewed('lines');
                            const price = Math.max(0, Number(e.target.value) || 0);
                            const next = draft.itemsSummary.map((x, i) => (i === idx ? { ...x, price } : x));
                            setDraft({ ...draft, itemsSummary: next });
                          }}
                          placeholder="السعر"
                          className="w-full min-h-[36px] px-2 rounded-[8px] bg-[var(--card)] border border-[var(--bd)] text-[12px]"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <input
                type="text"
                value={draft.memo}
                onChange={(e) => {
                  markReviewed('memo');
                  setDraft({ ...draft, memo: e.target.value });
                }}
                placeholder="ملاحظة"
                className={inputCls('memo', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
              />
            </>
          )}

          {draft.type === 'expense' && (
            <>
              <input
                type="text"
                value={draft.expenseItem}
                onChange={(e) => {
                  markReviewed('expenseItem');
                  setDraft({ ...draft, expenseItem: e.target.value });
                }}
                placeholder="بند المصروف"
                className={inputCls('expenseItem', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12.5px]')}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.01"
                  value={draft.amount}
                  onChange={(e) => {
                    markReviewed('amount');
                    setDraft({ ...draft, amount: Number(e.target.value) });
                  }}
                  placeholder="المبلغ"
                  className={inputCls('amount', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12.5px]')}
                />
                <input
                  type="date"
                  value={draft.date}
                  onChange={(e) => {
                    markReviewed('date');
                    setDraft({ ...draft, date: e.target.value });
                  }}
                  className={inputCls('date', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
                />
              </div>
              <select
                value={draft.source}
                onChange={(e) => {
                  markReviewed('source');
                  setDraft({ ...draft, source: e.target.value as AssistantDraftExpense['source'] });
                }}
                className={inputCls('source', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12.5px]')}
              >
                {Object.entries(EXPENSE_SOURCE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={draft.memo}
                onChange={(e) => {
                  markReviewed('memo');
                  setDraft({ ...draft, memo: e.target.value });
                }}
                placeholder="ملاحظة / اسم المورد"
                className={inputCls('memo', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
              />
            </>
          )}

          {draft.type === 'receipt' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.01"
                  value={draft.amount}
                  onChange={(e) => {
                    markReviewed('amount');
                    setDraft({ ...draft, amount: Number(e.target.value) });
                  }}
                  placeholder="المبلغ"
                  className={inputCls('amount', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12.5px]')}
                />
                <select
                  value={draft.payMethod}
                  onChange={(e) => {
                    markReviewed('payMethod');
                    setDraft({ ...draft, payMethod: e.target.value === 'bank' ? 'bank' : 'cash' });
                  }}
                  className={inputCls('payMethod', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12.5px]')}
                >
                  <option value="cash">نقدي</option>
                  <option value="bank">تحويل بنكي</option>
                </select>
              </div>
              <input
                type="date"
                value={draft.date}
                onChange={(e) => {
                  markReviewed('date');
                  setDraft({ ...draft, date: e.target.value });
                }}
                className={inputCls('date', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
              />
              <input
                type="text"
                value={draft.memo}
                onChange={(e) => {
                  markReviewed('memo');
                  setDraft({ ...draft, memo: e.target.value });
                }}
                placeholder="البيان"
                className={inputCls('memo', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
              />
            </>
          )}

          {draft.type === 'purchase' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">رقم فاتورة المورد</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.invoiceNumber || ''}
                    onChange={(e) => {
                      markReviewed('invoiceNumber');
                      setDraft({ ...draft, invoiceNumber: e.target.value });
                    }}
                    placeholder="INV-..."
                    className={inputCls('invoiceNumber', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">التاريخ</label>
                  <input
                    type="date"
                    value={draft.date}
                    onChange={(e) => {
                      markReviewed('date');
                      setDraft({ ...draft, date: e.target.value });
                    }}
                    className={inputCls('date', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12px]')}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[11.5px] font-semibold text-[var(--mu)]">اسم المورد</label>
                <input
                  type="text"
                  value={draft.partyName}
                  onChange={(e) => {
                    markReviewed('partyName');
                    setDraft({ ...draft, partyName: e.target.value });
                  }}
                  placeholder="اسم المورد"
                  className={inputCls('partyName', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12.5px]')}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">الدفع</label>
                  <select
                    value={draft.payMethod}
                    onChange={(e) => {
                      markReviewed('payMethod');
                      setDraft({ ...draft, payMethod: e.target.value as AssistantDraftPurchase['payMethod'] });
                    }}
                    className={inputCls('payMethod', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12.5px]')}
                  >
                    <option value="cash">نقدي</option>
                    <option value="bank">تحويل بنكي</option>
                    {draft.partyId && <option value="credit">آجل</option>}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">الضريبة</label>
                  <select
                    value={draft.taxMode}
                    onChange={(e) => {
                      markReviewed('taxMode');
                      const nextMode = e.target.value === 'inclusive' ? 'inclusive' : 'exclusive';
                      setPurchaseTaxEdited(false);
                      setDraft({ ...draft, taxMode: nextMode, ...recalcPurchase(draft.lines, nextMode) });
                    }}
                    className={inputCls('taxMode', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12px]')}
                  >
                    <option value="exclusive">غير شاملة الضريبة</option>
                    <option value="inclusive">شاملة الضريبة</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5 pt-1 border-t border-[var(--bd)]/70">
                <div className="text-[11.5px] font-bold text-[var(--mu)] flex items-center justify-between">
                  <span className={isUnclear('lines') ? 'text-[var(--wa)]' : ''}>الأصناف ({draft.lines.length})</span>
                  <span>المجموع: {formatSar(draft.estimatedTotal, currency)}</span>
                </div>
                {draft.lines.map((l, idx) => (
                  <div
                    key={idx}
                    className={`rounded-[10px] p-2 border space-y-1.5 ${
                      isUnclear('lines') ? 'border-[var(--wa)]/60 bg-[var(--warning-soft)]/30' : 'border-[var(--bd)] bg-[var(--card)]/70'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={l.itemName}
                        onChange={(e) => {
                          markReviewed('lines');
                          const nextLines = draft.lines.map((x, i) => (i === idx ? { ...x, itemName: e.target.value } : x));
                          setDraft({ ...draft, ...recalcPurchase(nextLines, draft.taxMode) });
                        }}
                        placeholder="اسم الصنف"
                        className="flex-1 min-w-0 min-h-[38px] px-2 rounded-[8px] bg-[var(--card)] border border-[var(--bd)] text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={draft.lines.length <= 1}
                        onClick={() => {
                          if (draft.lines.length <= 1) return;
                          markReviewed('lines');
                          const nextLines = draft.lines.filter((_, i) => i !== idx);
                          setDraft({ ...draft, ...recalcPurchase(nextLines, draft.taxMode) });
                        }}
                        aria-label="حذف الصنف"
                        className="min-h-[38px] w-[38px] rounded-[8px] border border-[var(--bd)] bg-[var(--card)] text-[var(--mu)] hover:text-[var(--er)] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 items-center">
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={l.qty}
                        onChange={(e) => {
                          markReviewed('lines');
                          const qty = Math.max(0.01, Number(e.target.value) || 0);
                          const nextLines = draft.lines.map((x, i) => (i === idx ? { ...x, qty } : x));
                          setDraft({ ...draft, ...recalcPurchase(nextLines, draft.taxMode) });
                        }}
                        placeholder="كمية"
                        className="w-full min-h-[38px] px-2 rounded-[8px] bg-[var(--card)] border border-[var(--bd)] text-[12px]"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={l.price}
                        onChange={(e) => {
                          markReviewed('lines');
                          const price = Math.max(0, Number(e.target.value) || 0);
                          const nextLines = draft.lines.map((x, i) => (i === idx ? { ...x, price } : x));
                          setDraft({ ...draft, ...recalcPurchase(nextLines, draft.taxMode) });
                        }}
                        placeholder="سعر"
                        className="w-full min-h-[38px] px-2 rounded-[8px] bg-[var(--card)] border border-[var(--bd)] text-[12px]"
                      />
                      <div className="text-left text-[12px] font-bold text-[var(--tx)] truncate">
                        {formatSar(l.qty * l.price, currency)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--mu)]">مبلغ الضريبة</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={draft.taxAmount}
                    onChange={(e) => {
                      markReviewed('taxAmount');
                      const tax = Math.max(0, Number(e.target.value) || 0);
                      setPurchaseTaxEdited(true);
                      setDraft({ ...draft, ...recalcPurchase(draft.lines, draft.taxMode, tax) });
                    }}
                    className={inputCls('taxAmount', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[var(--mu)]">الإجمالي المحسوب</label>
                  <div className="min-h-[40px] px-2.5 rounded-[10px] border border-[var(--bd)] bg-[var(--surface-2)] flex items-center justify-between text-[12.5px] font-bold text-[var(--pri)]">
                    <span>{formatSar(draft.estimatedTotal, currency)}</span>
                  </div>
                </div>
              </div>
              <input
                type="text"
                value={draft.memo}
                onChange={(e) => {
                  markReviewed('memo');
                  setDraft({ ...draft, memo: e.target.value });
                }}
                placeholder="ملاحظة الفاتورة"
                className={inputCls('memo', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
              />
            </>
          )}

          {draft.type === 'sale' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">الدفع</label>
                  <select
                    value={draft.payMethod}
                    onChange={(e) => {
                      markReviewed('payMethod');
                      setDraft({ ...draft, payMethod: e.target.value as AssistantDraftSale['payMethod'] });
                    }}
                    className={inputCls('payMethod', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12.5px]')}
                  >
                    <option value="cash">نقدي</option>
                    <option value="bank">تحويل بنكي</option>
                    {draft.partyId && <option value="credit">آجل</option>}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11.5px] font-semibold text-[var(--mu)]">التاريخ</label>
                  <input
                    type="date"
                    value={draft.date}
                    onChange={(e) => {
                      markReviewed('date');
                      setDraft({ ...draft, date: e.target.value });
                    }}
                    className={inputCls('date', 'w-full min-h-[40px] px-2 rounded-[10px] border text-[12px]')}
                  />
                </div>
              </div>

              {isSalePriceLocked && (
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--mu)] bg-[var(--card)] border border-[var(--bd)] rounded-[9px] px-2.5 py-1.5">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>سعر البيع مقفول حسب صلاحياتك أو إعدادات المنشأة</span>
                </div>
              )}

              <div className="space-y-1.5 pt-1 border-t border-[var(--bd)]/70">
                <div className="text-[11.5px] font-bold text-[var(--mu)] flex items-center justify-between">
                  <span className={isUnclear('lines') ? 'text-[var(--wa)]' : ''}>الأصناف ({draft.lines.length})</span>
                  <span>الإجمالي: {formatSar(draft.estimatedTotal, currency)}</span>
                </div>
                {draft.lines.map((l, idx) => (
                  <div
                    key={`${l.itemId}-${idx}`}
                    className={`rounded-[10px] p-2 border space-y-1.5 ${
                      isUnclear('lines') ? 'border-[var(--wa)]/60 bg-[var(--warning-soft)]/30' : 'border-[var(--bd)] bg-[var(--card)]/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-bold truncate text-[var(--tx)]">{l.itemName}</span>
                      <button
                        type="button"
                        disabled={draft.lines.length <= 1}
                        onClick={() => {
                          if (draft.lines.length <= 1) return;
                          markReviewed('lines');
                          const nextLines = draft.lines.filter((_, i) => i !== idx);
                          setDraft({ ...draft, lines: nextLines, estimatedTotal: recalcSaleTotal(nextLines, draft.taxMode) });
                        }}
                        aria-label="حذف الصنف"
                        className="min-h-[34px] w-[34px] rounded-[8px] border border-[var(--bd)] bg-[var(--card)] text-[var(--mu)] hover:text-[var(--er)] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 items-center">
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={l.qty}
                        onChange={(e) => {
                          markReviewed('lines');
                          const qty = Math.max(0.01, Number(e.target.value) || 0);
                          const nextLines = draft.lines.map((x, i) => (i === idx ? { ...x, qty } : x));
                          setDraft({ ...draft, lines: nextLines, estimatedTotal: recalcSaleTotal(nextLines, draft.taxMode) });
                        }}
                        placeholder="كمية"
                        className="w-full min-h-[38px] px-2 rounded-[8px] bg-[var(--card)] border border-[var(--bd)] text-[12px]"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={l.price}
                        readOnly={isSalePriceLocked}
                        disabled={isSalePriceLocked}
                        onChange={(e) => {
                          if (isSalePriceLocked) return;
                          markReviewed('lines');
                          const price = Math.max(0, Number(e.target.value) || 0);
                          const nextLines = draft.lines.map((x, i) => (i === idx ? { ...x, price } : x));
                          setDraft({ ...draft, lines: nextLines, estimatedTotal: recalcSaleTotal(nextLines, draft.taxMode) });
                        }}
                        placeholder="سعر"
                        className={`w-full min-h-[38px] px-2 rounded-[8px] border border-[var(--bd)] text-[12px] ${
                          isSalePriceLocked ? 'bg-[var(--surface-2)] text-[var(--mu)] cursor-not-allowed' : 'bg-[var(--card)]'
                        }`}
                      />
                      <div className="text-left text-[12px] font-bold text-[var(--tx)] truncate">
                        {formatSar(l.qty * l.price, currency)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <input
                type="text"
                value={draft.memo}
                onChange={(e) => {
                  markReviewed('memo');
                  setDraft({ ...draft, memo: e.target.value });
                }}
                placeholder="ملاحظة الفاتورة"
                className={inputCls('memo', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
              />
            </>
          )}

          {draft.type === 'task' && (
            <>
              <input
                type="text"
                value={draft.taskTitle}
                onChange={(e) => {
                  markReviewed('taskTitle');
                  setDraft({ ...draft, taskTitle: e.target.value });
                }}
                placeholder="عنوان المهمة"
                className={inputCls('taskTitle', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12.5px]')}
              />
              <input
                type="date"
                value={draft.date}
                onChange={(e) => {
                  markReviewed('date');
                  setDraft({ ...draft, date: e.target.value });
                }}
                className={inputCls('date', 'w-full min-h-[40px] px-2.5 rounded-[10px] border text-[12px]')}
              />
            </>
          )}
        </div>
      )}

      {errMsg && (
        <div className="text-[13px] font-semibold text-[var(--er)] bg-[var(--error-soft)] border border-[var(--error-bd)] rounded-[10px] px-3 py-2 leading-relaxed">
          {errMsg}
        </div>
      )}

      {!isDone && (
        <>
          <div className="text-[12.5px] font-medium text-[var(--mu)] leading-relaxed">
            {draft.type === 'scan_archive'
              ? 'يُحفظ كملف سكان نظيف داخل أرشيفك وتقدر تحمّله PDF أو صورة بأي وقت.'
              : 'لن تُرحّل العملية إلى الدفاتر إلا بعد ضغطك على «اعتماد».'}
          </div>
          <div className="flex items-stretch gap-1.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleApprove(false)}
              className="flex-1 min-w-0 min-h-[44px] px-2.5 rounded-[12px] orvex-pri-grad text-[13.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 leading-tight"
            >
              <Check className="w-4 h-4 shrink-0" />
              <span className="break-words">{busy ? 'جاري التنفيذ...' : approveLabel}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditing((v) => !v)}
              className="min-h-[44px] px-3 rounded-[12px] bg-[var(--card)] border border-[var(--bd)] text-[var(--tx)] text-[13.5px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 active:bg-[var(--surface-2)]"
            >
              <Edit3 className="w-4 h-4 shrink-0" />
              <span>{editing ? 'تم' : 'تعديل'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleDiscard}
              aria-label="إلغاء المسودة"
              className="min-h-[44px] w-[44px] rounded-[12px] bg-[var(--card)] border border-[var(--bd)] text-[var(--mu)] hover:text-[var(--er)] active:bg-[var(--error-soft)] inline-flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {attachedScan && draft.type !== 'scan_archive' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleArchiveOnly(false)}
              className="w-full min-h-[40px] px-3 py-1.5 rounded-[11px] bg-[var(--card)] border border-[var(--bd)] text-[var(--pri)] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer leading-snug"
            >
              <ScanLine className="w-4 h-4 shrink-0" />
              <span>حفظ صورة السكان في الأرشيف فقط بدون ترحيل</span>
            </button>
          )}
        </>
      )}
    </div>
  );
}

function ScansArchiveView({
  ctx,
  refreshKey,
  onCaptureClick,
  captureBusy,
}: {
  ctx: AppCtx;
  refreshKey: number;
  onCaptureClick: () => void;
  captureBusy: boolean;
}) {
  const [scans, setScans] = useState<ScannedDocSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [filterCat, setFilterCat] = useState<string>('all');
  const [preview, setPreview] = useState<ScannedDocFull | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteScan, setConfirmDeleteScan] = useState(false);
  const loadSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    abortRef.current?.abort();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortRef.current = controller;
    const timer = controller ? window.setTimeout(() => controller.abort(), 15_000) : undefined;

    setLoading(true);
    setErrorMsg('');
    try {
      const qs = filterCat === 'all' ? '' : `?category=${encodeURIComponent(filterCat)}`;
      const res = await apiFetch<{ scans: ScannedDocSummary[] }>(`/api/scans${qs}`, {
        signal: controller?.signal,
      });
      if (seq !== loadSeqRef.current) return;
      setScans(Array.isArray(res.scans) ? res.scans : []);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      const isAbort = err instanceof Error && (err.name === 'AbortError' || /aborted/i.test(err.message));
      setErrorMsg(
        isAbort
          ? 'انتهت مهلة تحميل ملفات السكان. تحقق من الاتصال ثم أعد المحاولة.'
          : err instanceof Error
            ? err.message
            : 'تعذر تحميل ملفات السكان.',
      );
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [filterCat]);

  useEffect(() => {
    void load();
    return () => {
      loadSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, [load, refreshKey]);

  async function openScan(id: string) {
    setBusyId(id);
    try {
      const res = await apiFetch<{ scan: ScannedDocFull }>(`/api/scans/${encodeURIComponent(id)}`);
      setPreview(res.scan);
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر فتح الملف.', 'warn');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    try {
      await apiFetch(`/api/scans/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setScans((prev) => prev.filter((s) => s.id !== id));
      if (preview?.id === id) setPreview(null);
      ctx.notify('تم حذف ملف السكان', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حذف الملف.', 'warn');
    } finally {
      setBusyId(null);
    }
  }

  const cats = [
    { key: 'all', label: 'الكل' },
    { key: 'purchase', label: 'مشتريات' },
    { key: 'sale', label: 'مبيعات' },
    { key: 'expense', label: 'مصروفات' },
    { key: 'archive', label: 'أرشيف' },
  ];

  if (preview) {
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-[var(--bg)]">
        <div className="px-3.5 py-2.5 bg-[var(--card)] border-b border-[var(--bd)] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setPreview(null)}
            className="min-h-[36px] px-2.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة للملفات</span>
          </button>
          <span className="text-[12px] font-bold text-[var(--tx)] truncate">{preview.docCode || preview.title}</span>
        </div>
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          <div className="rounded-[16px] overflow-hidden border border-[var(--bd)] bg-white shadow-[var(--shadow-sm)]">
            <img
              src={`data:${preview.mimeType};base64,${preview.fileBase64}`}
              alt={preview.title}
              className="w-full h-auto block"
            />
          </div>
          <div className="rounded-[14px] bg-[var(--card)] border border-[var(--bd)] p-3 text-[12.5px] space-y-1.5">
            <div className="font-bold text-[var(--tx)]">{preview.title}</div>
            {preview.vendorOrParty && <div className="text-[var(--mu)]">الجهة: {preview.vendorOrParty}</div>}
            {preview.invoiceNumber && <div className="text-[var(--mu)]">رقم الفاتورة: {preview.invoiceNumber}</div>}
            <div className="text-[var(--mu)]">التاريخ: {preview.docDate}</div>
            {preview.total > 0 && (
              <div className="font-bold text-[var(--pri)]">الإجمالي: {formatSar(preview.total, preview.currency)}</div>
            )}
          </div>
        </div>
        <div className="shrink-0 p-3 bg-[var(--card)] border-t border-[var(--bd)] pb-[max(0.75rem,env(safe-area-inset-bottom))] grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => {
              exportScanAsPdf(preview).catch(() => ctx.notify('تعذر إنشاء PDF.', 'warn'));
            }}
            className="min-h-[42px] px-2 rounded-[12px] orvex-pri-grad text-[12px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            <span>تحميل PDF</span>
          </button>
          <button
            type="button"
            onClick={() => downloadScanAsImage(preview)}
            className="min-h-[42px] px-2 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] text-[12px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>صورة</span>
          </button>
          <button
            type="button"
            disabled={busyId === preview.id}
            onClick={() => setConfirmDeleteScan(true)}
            className="min-h-[42px] px-2 rounded-[12px] bg-[var(--error-soft)] border border-[var(--error-bd)] text-[var(--er)] text-[12px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>حذف</span>
          </button>
        </div>
        <ConfirmSheet
          open={confirmDeleteScan}
          title="تأكيد حذف الفاتورة الممسوحة"
          message={`هل أنت متأكد من حذف ملف الفاتورة (${preview.title || preview.docCode}) نهائياً؟ لن يمكن استرجاع الملف بعد الحذف.`}
          confirmLabel="نعم، حذف نهائي"
          cancelLabel="تراجع"
          tone="danger"
          busy={busyId === preview.id}
          onCancel={() => setConfirmDeleteScan(false)}
          onConfirm={async () => {
            setConfirmDeleteScan(false);
            await handleDelete(preview.id);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="px-3.5 py-2.5 flex items-center gap-1.5 overflow-x-auto border-b border-[var(--bd)] bg-[var(--card)]">
        {cats.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setFilterCat(c.key)}
            className={`shrink-0 min-h-[34px] px-3 rounded-full text-[12px] font-bold cursor-pointer transition-colors ${
              filterCat === c.key
                ? 'orvex-pri-grad'
                : 'bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)]'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
        {loading ? (
          <div className="text-center text-[14px] font-medium text-[var(--mu)] py-10">جاري تحميل ملفات السكان...</div>
        ) : errorMsg ? (
          <div className="rounded-[18px] bg-[var(--card)] border border-[var(--error-bd)] p-6 text-center space-y-3">
            <AlertTriangle className="w-8 h-8 text-[var(--er)] mx-auto" />
            <div className="text-[14.5px] font-bold text-[var(--tx)]">{errorMsg}</div>
            <button
              type="button"
              onClick={() => void load()}
              data-testid="scans-retry-btn"
              className="min-h-[42px] px-5 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] text-[13.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        ) : scans.length === 0 ? (
          <div className="rounded-[18px] bg-[var(--card)] border border-[var(--bd)] p-6 text-center space-y-2">
            <ScanLine className="w-8 h-8 text-[var(--pri)] mx-auto" />
            <div className="text-[15px] font-bold text-[var(--tx)]">لا توجد ملفات سكان محفوظة</div>
            <div className="text-[13.5px] font-medium text-[var(--mu)]">
              اضغط «تصوير فاتورة» بالأسفل وسيتم مسحها وحفظها هنا كملف PDF وصورة.
            </div>
          </div>
        ) : (
          <div className="rounded-[var(--r-card)] bg-[var(--card)] border border-[var(--bd)] shadow-[var(--shadow-sm)] divide-y divide-[var(--bd)] overflow-hidden">
            {scans.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={busyId === s.id}
                onClick={() => openScan(s.id)}
                className="w-full text-right px-3.5 py-3 flex items-center justify-between gap-2.5 cursor-pointer active:bg-[var(--primary-soft)]/50 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-10 h-10 rounded-[12px] bg-[var(--primary-soft)] text-[var(--pri)] inline-flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[14.5px] font-bold text-[var(--tx)] truncate">{s.title}</div>
                    <div className="text-[12.5px] font-medium text-[var(--mu)] truncate mt-0.5">
                      {SCAN_CATEGORY_LABELS[s.category] || 'أرشيف'} • {s.docDate}
                      {s.docCode ? ` • ${s.docCode}` : ''}
                    </div>
                  </div>
                </div>
                <div className="text-left shrink-0">
                  {s.total > 0 && <div className="text-[14px] font-extrabold text-[var(--pri)] tabular-nums">{formatSar(s.total, s.currency)}</div>}
                  <div className="text-[12px] font-semibold text-[var(--mu)]">عرض / PDF</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="shrink-0 p-3 bg-[var(--card)] border-t border-[var(--bd)] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          disabled={captureBusy}
          onClick={onCaptureClick}
          data-testid="scans-capture-invoice-btn"
          className="w-full min-h-[48px] px-4 rounded-[12px] orvex-pri-grad text-[14.5px] font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55 active:scale-[0.99] transition-transform"
        >
          <Camera className="w-5 h-5" />
          <span>{captureBusy ? 'جاري معالجة الصورة...' : 'تصوير فاتورة'}</span>
        </button>
      </div>
    </div>
  );
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  ai_chat: 'محادثة ذكية',
  ai_image_scan: 'مسح صورة فاتورة',
  fast_summary: 'ملخص سريع (SQL)',
  period_comparison: 'مقارنة فترة (SQL)',
  quota_exceeded: 'تجاوز الحصة الشهرية',
};

const AUDIT_STATUS_META: Record<string, { label: string; cls: string }> = {
  ok: { label: 'ناجح', cls: 'bg-[var(--success-soft)] text-[var(--ok)]' },
  error: { label: 'خطأ', cls: 'bg-[var(--error-soft)] text-[var(--er)]' },
  timeout: { label: 'مهلة منتهية', cls: 'bg-[var(--warning-soft)] text-[var(--wa)]' },
  blocked_quota: { label: 'حصة منتهية', cls: 'bg-[var(--error-soft)] text-[var(--er)]' },
  in_progress: { label: 'قيد التنفيذ', cls: 'bg-[var(--primary-soft)] text-[var(--pri)]' },
};

function AssistantAuditView({ ctx }: { ctx: AppCtx }) {
  const [logs, setLogs] = useState<AssistantAuditLogRow[]>([]);
  const [quota, setQuota] = useState<AssistantQuotaInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const load = useCallback(async () => {
    setLoading(true);
    setErrMsg('');
    try {
      const qs = statusFilter === 'all' ? '' : `?status=${encodeURIComponent(statusFilter)}&limit=60`;
      const res = await apiFetch<{ logs: AssistantAuditLogRow[]; quota?: AssistantQuotaInfo }>(
        `/api/assistant/audit${qs || '?limit=60'}`,
      );
      setLogs(Array.isArray(res.logs) ? res.logs : []);
      if (res.quota) setQuota(res.quota);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر تحميل سجل التدقيق.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const filters = [
    { key: 'all', label: 'الكل' },
    { key: 'ok', label: 'ناجح' },
    { key: 'error', label: 'خطأ' },
    { key: 'timeout', label: 'مهلة' },
    { key: 'blocked_quota', label: 'حصة منتهية' },
  ];

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[var(--bg)]">
      <div className="shrink-0 px-3 py-2.5 bg-[var(--card)] border-b border-[var(--bd)] space-y-2">
        {quota && (
          <div className="flex items-center justify-between text-[12.5px] font-bold text-[var(--tx)]">
            <span>حصتك لشهر {quota.monthKey}</span>
            <span className="text-[var(--pri)] tabular-nums">
              {quota.used} / {quota.limit} (المتبقي {quota.remaining})
            </span>
          </div>
        )}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setStatusFilter(f.key)}
              className={`shrink-0 px-3 py-1.5 rounded-full text-[12px] font-bold cursor-pointer ${
                statusFilter === f.key
                  ? 'orvex-pri-grad'
                  : 'bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {loading ? (
          <div className="text-center text-[13px] font-semibold text-[var(--mu)] py-8">جاري تحميل سجل التدقيق...</div>
        ) : errMsg ? (
          <div className="rounded-[12px] bg-[var(--error-soft)] border border-[var(--error-bd)] text-[var(--er)] px-3 py-2.5 text-[13px] font-semibold">
            {errMsg}
          </div>
        ) : logs.length === 0 ? (
          <div className="text-center text-[13px] font-semibold text-[var(--mu)] py-8">لا توجد سجلات مطابقة حالياً.</div>
        ) : (
          logs.map((row) => {
            const meta = AUDIT_STATUS_META[row.status] || { label: row.status, cls: 'bg-[var(--surface-2)] text-[var(--mu)]' };
            return (
              <div
                key={row.id}
                className="rounded-[13px] bg-[var(--card)] border border-[var(--bd)] p-2.5 space-y-1 text-[12.5px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[var(--tx)] truncate">
                    {AUDIT_ACTION_LABELS[row.actionType] || row.actionType}
                  </span>
                  <span className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold ${meta.cls}`}>
                    {meta.label}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[var(--mu)]">
                  <span className="truncate">{row.userName || row.userId}</span>
                  <span dir="ltr" className="shrink-0 tabular-nums text-[11.5px]">
                    {row.createdAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--mu)]">
                  <span>الشهر: {row.monthKey}</span>
                  <span className="tabular-nums">
                    {row.durationMs > 0 ? `${row.durationMs}ms` : ''}
                    {row.errorCode ? ` • ${row.errorCode}` : ''}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function SmartAssistantSheet({
  ctx,
  open,
  onClose,
}: {
  ctx: AppCtx;
  open: boolean;
  onClose: () => void;
}) {
  const storageKey = `${ASSISTANT_HISTORY_PREFIX}${ctx.user.tenantId}:${ctx.user.id}`;
  const orv078Perms = ctx.user.perms?.['ORV-078'] as string[] | undefined;
  const canViewAudit =
    ctx.user.roleKey === 'owner' ||
    Boolean((ctx.user.perms?.['*'] as string[] | undefined)?.includes('*')) ||
    Boolean(orv078Perms?.includes('*') || orv078Perms?.includes('view'));

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatMessage[];
        if (Array.isArray(parsed)) return parsed.slice(-30);
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });
  const [activeTab, setActiveTab] = useState<'chat' | 'scans' | 'audit'>('chat');
  const [scanRefreshKey, setScanRefreshKey] = useState(0);
  const [input, setInput] = useState('');
  const [showAllPrompts, setShowAllPrompts] = useState(false);
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [lastFailedImage, setLastFailedImage] = useState<PendingImage | null>(null);
  const [quota, setQuota] = useState<AssistantQuotaInfo | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [reconnectedNotice, setReconnectedNotice] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const scanImagesRef = useRef<Map<string, { mimeType: string; base64: string }>>(new Map());
  const sendingRef = useRef(false);

  const fetchQuota = useCallback(async () => {
    try {
      const res = await apiFetch<{ quota: AssistantQuotaInfo }>('/api/assistant/quota');
      if (res.quota) setQuota(res.quota);
    } catch {
      // keep previous quota snapshot quietly when offline
    }
  }, []);

  useEffect(() => {
    if (open && isOnline) {
      void fetchQuota();
    }
  }, [open, isOnline, fetchQuota]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setReconnectedNotice(true);
      void fetchQuota();
      window.setTimeout(() => setReconnectedNotice(false), 3500);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setReconnectedNotice(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fetchQuota]);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(messages.filter((m) => !m.isError).slice(-30)));
    } catch {
      // ignore storage errors
    }
  }, [messages, storageKey]);

  // Keep assistant sheet above the mobile soft keyboard using visualViewport
  useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    const applyViewport = () => {
      const el = sheetRef.current;
      if (!el) return;
      if (vv) {
        el.style.height = `${Math.round(vv.height)}px`;
        el.style.transform = vv.offsetTop > 0 ? `translateY(${Math.round(vv.offsetTop)}px)` : '';
      } else {
        el.style.height = '';
        el.style.transform = '';
      }
      if (activeTab === 'chat' && scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    };
    applyViewport();
    if (vv) {
      vv.addEventListener('resize', applyViewport);
      vv.addEventListener('scroll', applyViewport);
      return () => {
        vv.removeEventListener('resize', applyViewport);
        vv.removeEventListener('scroll', applyViewport);
      };
    }
  }, [open, activeTab]);

  // Auto-resize multiline input between 2 lines (~54px) and 6 lines (~148px)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextH = Math.min(148, Math.max(54, el.scrollHeight));
    el.style.height = `${nextH}px`;
  }, [input, open, activeTab]);

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    if (activeTab === 'chat') {
      setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      }, 60);
    }
  }, [open, activeTab, messages.length, loading]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  if (!open) return null;

  const visiblePrompts = showAllPrompts ? QUICK_PROMPTS : QUICK_PROMPTS.slice(0, 4);
  const hiddenPromptsCount = Math.max(0, QUICK_PROMPTS.length - 4);

  const BackIcon = ctx.lang === 'ar' ? ArrowRight : ArrowLeft;
  const DirChevron = ctx.lang === 'ar' ? ChevronLeft : ChevronRight;

  async function sendMessage(rawText: string, attached?: PendingImage | null) {
    const imgToSend = attached === undefined ? pendingImage : attached;
    const text = rawText.trim() || (imgToSend ? 'سوي سكان لهذه الفاتورة واستخرج كامل بياناتها' : '');
    if (!text || loading || sendingRef.current) return;

    // Never send or lose user text when offline; no fake success or duplicate queuing
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      setLastFailedPrompt(text);
      setLastFailedImage(imgToSend || null);
      if (rawText.trim()) setInput(rawText);
      ctx.notify('انقطع الاتصال بالإنترنت — سؤالك محفوظ وجاهز للإرسال عند عودة الاتصال.', 'warn');
      return;
    }

    if (quota && quota.remaining <= 0 && imgToSend) {
      ctx.notify(`انتهت حصتك الشهرية (${quota.limit} سؤال لشهر ${quota.monthKey}). تتجدد بداية الشهر القادم.`, 'warn');
      return;
    }

    sendingRef.current = true;
    const requestId = makeClientOpId();
    setLastFailedPrompt(null);
    setLastFailedImage(null);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: imgToSend ? `📄 ${text}` : text,
      hasImage: Boolean(imgToSend),
      at: new Date().toISOString(),
    };
    const nextHistory = [...messages.filter((m) => !m.isError), userMsg].slice(-10).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setPendingImage(null);
    setLoading(true);
    setActiveTab('chat');

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const clientTimer = controller ? setTimeout(() => controller.abort(), 22_000) : undefined;
    try {
      const resp = await apiFetch<{
        reply: string;
        details?: string;
        actions?: AssistantAction[];
        sources?: AssistantSourceLink[];
        drafts?: AssistantDraft[];
        whatsappActions?: AssistantWhatsAppAction[];
        quota?: AssistantQuotaInfo;
      }>('/api/assistant/chat', {
        method: 'POST',
        headers: { 'x-request-id': requestId },
        signal: controller?.signal,
        body: JSON.stringify({
          requestId,
          message: text,
          history: nextHistory.slice(0, -1),
          image: imgToSend ? { mimeType: imgToSend.mimeType, data: imgToSend.base64 } : undefined,
        }),
      });
      if (resp.quota) setQuota(resp.quota);
      const drafts: DraftStateItem[] = Array.isArray(resp.drafts)
        ? resp.drafts.map((d, idx) => {
            const id = `d-${Date.now()}-${idx}`;
            if (imgToSend) {
              scanImagesRef.current.set(id, { mimeType: imgToSend.mimeType, base64: imgToSend.base64 });
            }
            return { id, draft: d, status: 'pending' as const, hasScanAttachment: Boolean(imgToSend) };
          })
        : [];
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: resp.reply,
          details: typeof resp.details === 'string' ? resp.details : '',
          actions: Array.isArray(resp.actions) ? resp.actions : [],
          sources: Array.isArray(resp.sources) ? resp.sources : [],
          drafts,
          whatsappActions: Array.isArray(resp.whatsappActions) ? resp.whatsappActions : [],
          at: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      const isAbort = err instanceof Error && (err.name === 'AbortError' || /aborted/i.test(err.message));
      const msg = isAbort
        ? 'انتهت المهلة (20 ثانية). اضغط إعادة المحاولة.'
        : err instanceof Error
          ? err.message
          : 'تعذر الاتصال بالمساعد الذكي حالياً.';
      // Preserve user's question text & attached image so nothing is lost on failure
      setLastFailedPrompt(text);
      setLastFailedImage(imgToSend || null);
      setInput((prev) => (prev.trim() ? prev : text));
      if (imgToSend) setPendingImage((prev) => prev || imgToSend);
      void fetchQuota();
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: msg,
          at: new Date().toISOString(),
          isError: true,
        },
      ]);
    } finally {
      if (clientTimer !== undefined) clearTimeout(clientTimer);
      sendingRef.current = false;
      setLoading(false);
    }
  }

  function updateDraftInMessage(msgId: string, updated: DraftStateItem) {
    setMessages((prev) =>
      prev.map((m) =>
        m.id !== msgId
          ? m
          : {
              ...m,
              drafts: (m.drafts || []).map((d) => (d.id === updated.id ? updated : d)),
            },
      ),
    );
  }

  async function handleImagePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFiltering(true);
    try {
      const originalDataUrl = await readFileAsDataUrl(file);
      const scanned = await applyScanFilter(originalDataUrl, 'enhanced');
      setPendingImage({
        originalDataUrl,
        filter: 'enhanced',
        ...scanned,
      });
      setActiveTab('chat');
      inputRef.current?.focus();
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر معالجة صورة الفاتورة.', 'warn');
    } finally {
      setFiltering(false);
    }
  }

  async function switchScanFilter(nextFilter: ScanFilterMode) {
    if (!pendingImage || filtering || pendingImage.filter === nextFilter) return;
    setFiltering(true);
    try {
      const scanned = await applyScanFilter(pendingImage.originalDataUrl, nextFilter);
      setPendingImage({ ...pendingImage, filter: nextFilter, ...scanned });
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تغيير فلتر السكان.', 'warn');
    } finally {
      setFiltering(false);
    }
  }

  function handleClear() {
    setMessages([]);
    setLastFailedPrompt(null);
    setPendingImage(null);
    scanImagesRef.current.clear();
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    ctx.notify('تم مسح المحادثة', 'ok');
  }

  function toggleVoice() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      ctx.notify('المتصفح لا يدعم الإدخال الصوتي حالياً.', 'warn');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = ctx.lang === 'ar' ? 'ar-SA' : 'en-US';
      rec.continuous = false;
      rec.interimResults = false;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (transcript.trim()) {
          setInput((prev) => (prev ? `${prev} ${transcript.trim()}` : transcript.trim()));
          inputRef.current?.focus();
        }
      };
      rec.onerror = () => {
        setListening(false);
        ctx.notify('تعذر التقاط الصوت — تأكد من صلاحية الميكروفون.', 'warn');
      };
      rec.onend = () => {
        setListening(false);
      };
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      ctx.notify('تعذر تشغيل الميكروفون.', 'warn');
    }
  }

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[60] flex justify-center items-start bg-[var(--backdrop)] backdrop-blur-[2px] no-print overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="المساعد الذكي"
    >
      <div
        ref={sheetRef}
        className="w-full max-w-[460px] h-dvh flex flex-col bg-[var(--bg)] text-[var(--tx)] border-x border-[var(--bd)]/70 shadow-[var(--shadow-drawer)] orvex-sheet-enter overflow-hidden"
      >
        {/* Header — full untruncated subtitle on narrow mobile screens */}
        <header className="shrink-0 pt-[max(0.5rem,env(safe-area-inset-top))] px-3 pb-2.5 bg-[var(--hero)] text-[var(--herotx)] flex items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={onClose}
              aria-label="رجوع"
              className="w-[40px] h-[40px] rounded-[12px] bg-white/15 active:bg-white/25 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <BackIcon className="w-5 h-5" />
            </button>
            <img
              src={ASSISTANT_AVATAR_URL}
              alt="المساعد الذكي"
              className="w-9 h-9 rounded-full object-cover border border-white/35 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[17px] font-extrabold leading-tight">
                {activeTab === 'scans' ? 'ملفات السكان' : activeTab === 'audit' ? 'سجل التدقيق' : 'المساعد الذكي'}
              </div>
              <div className="text-[12.5px] font-medium opacity-95 leading-snug break-words mt-0.5">
                {activeTab === 'scans'
                  ? 'أرشيف الفواتير الممسوحة ضوئياً (PDF / صور)'
                  : activeTab === 'audit'
                    ? 'متابعة الاستخدام والحصة الشهرية بدون بيانات حساسة'
                    : 'سكان • توجيه ذكي • تنفيذ بعد تأكيدك'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {canViewAudit && (
              <button
                type="button"
                onClick={() => setActiveTab((t) => (t === 'audit' ? 'chat' : 'audit'))}
                aria-label={activeTab === 'audit' ? 'العودة للمحادثة' : 'سجل تدقيق المساعد'}
                title="سجل التدقيق"
                className={`w-[38px] h-[38px] rounded-[12px] inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                  activeTab === 'audit' ? 'bg-white text-[var(--pri)]' : 'bg-white/15 active:bg-white/25 text-white'
                }`}
              >
                <History className="w-[17px] h-[17px]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab((t) => (t === 'scans' ? 'chat' : 'scans'))}
              aria-label={activeTab === 'scans' ? 'العودة للمحادثة' : 'ملفات السكان المحفوظة'}
              title={activeTab === 'scans' ? 'العودة للمحادثة' : 'ملفات السكان'}
              className={`h-[38px] px-2.5 rounded-[12px] inline-flex items-center gap-1 text-[12.5px] font-bold cursor-pointer transition-colors ${
                activeTab === 'scans' ? 'bg-white text-[var(--pri)]' : 'bg-white/15 active:bg-white/25 text-white'
              }`}
            >
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span>{activeTab === 'scans' ? 'المحادثة' : 'السكان'}</span>
            </button>
            {activeTab === 'chat' && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="مسح المحادثة"
                title="مسح المحادثة"
                className="w-[38px] h-[38px] rounded-[12px] bg-white/15 active:bg-white/25 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <Trash2 className="w-[17px] h-[17px]" />
              </button>
            )}
          </div>
        </header>

        {/* Connectivity status & monthly quota bar */}
        {!isOnline && (
          <div className="shrink-0 px-3 py-2 bg-[var(--warning-soft)] border-b border-[var(--wa)]/40 text-[var(--wa)] text-[12.5px] font-bold flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>انقطع الاتصال بالإنترنت — سؤالك محفوظ وجاهز للإرسال عند عودة الاتصال.</span>
          </div>
        )}
        {isOnline && reconnectedNotice && (
          <div className="shrink-0 px-3 py-2 bg-[var(--success-soft)] border-b border-[var(--ok)]/35 text-[var(--ok)] text-[12.5px] font-bold flex items-center gap-2">
            <Wifi className="w-4 h-4 shrink-0" />
            <span>عاد الاتصال بالإنترنت بنجاح.</span>
          </div>
        )}
        {activeTab === 'chat' && quota && (
          <div
            className={`shrink-0 px-3 py-1.5 border-b text-[12px] font-bold flex items-center justify-between gap-2 ${
              quota.remaining <= 0
                ? 'bg-[var(--error-soft)] border-[var(--error-bd)] text-[var(--er)]'
                : quota.remaining <= 20
                  ? 'bg-[var(--warning-soft)] border-[var(--wa)]/40 text-[var(--wa)]'
                  : 'bg-[var(--card)] border-[var(--bd)] text-[var(--mu)]'
            }`}
          >
            <span>
              {quota.remaining <= 0
                ? `انتهت الحصة الشهرية (${quota.limit} سؤال لشهر ${quota.monthKey})`
                : `حصة ${quota.monthKey}: المستخدم ${quota.used} / ${quota.limit}`}
            </span>
            <span className="shrink-0 tabular-nums font-extrabold">
              المتبقي: {quota.remaining}
            </span>
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleImagePicked}
          className="hidden"
        />

        {activeTab === 'scans' ? (
          <ScansArchiveView
            ctx={ctx}
            refreshKey={scanRefreshKey}
            onCaptureClick={() => fileRef.current?.click()}
            captureBusy={loading || filtering}
          />
        ) : activeTab === 'audit' ? (
          <AssistantAuditView ctx={ctx} />
        ) : (
          <>
            {/* Scrollable Chat Stream — maximized viewport area */}
            <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-3 overscroll-contain">
              {/* Compact 2-line Welcome Card + 4 Quick Prompts with More Toggle */}
              <div className="rounded-[18px] bg-[var(--card)] border border-[var(--bd)] shadow-[var(--shadow-sm)] p-3 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <span className="w-8 h-8 rounded-full bg-[var(--primary-soft)] text-[var(--pri)] inline-flex items-center justify-center shrink-0 mt-0.5">
                    <Sparkles className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[15px] font-extrabold text-[var(--tx)] leading-snug">
                      مساعد أورفكس وسكان الفواتير
                    </div>
                    <p className="text-[13.5px] font-medium text-[var(--mu)] leading-snug">
                      اسأل عن أرقامك أو صوّر أي فاتورة، وكل عملية تُراجع قبل اعتمادها.
                    </p>
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--bd)]/70 space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    {visiblePrompts.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={loading}
                        onClick={() => sendMessage(q, null)}
                        className="min-h-[42px] px-2.5 py-1.5 rounded-[12px] border border-[var(--pri)]/25 bg-[var(--primary-soft)]/60 active:bg-[var(--primary-soft)] text-[var(--pri)] text-[13.5px] font-bold text-center leading-snug cursor-pointer transition-colors disabled:opacity-50"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                  {hiddenPromptsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllPrompts((v) => !v)}
                      className="w-full min-h-[38px] px-3 rounded-[11px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] text-[13px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer active:border-[var(--pri)]"
                    >
                      <span>{showAllPrompts ? 'إظهار أقل' : `المزيد (${hiddenPromptsCount})`}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Conversation Messages */}
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-start' : 'justify-end'}`}>
                  <div
                    className={`${m.drafts && m.drafts.length > 0 ? 'w-[96%]' : 'max-w-[94%]'} rounded-[18px] px-3.5 py-3 text-[15px] leading-[1.7] space-y-2.5 ${
                      m.role === 'user'
                        ? 'orvex-pri-grad rounded-tr-[6px]'
                        : m.isError
                          ? 'bg-[var(--error-soft)] border border-[var(--error-bd)] text-[var(--er)] rounded-tl-[6px]'
                          : 'bg-[var(--card)] border border-[var(--bd)] text-[var(--tx)] shadow-[var(--shadow-sm)] rounded-tl-[6px]'
                    }`}
                  >
                    {m.isError ? (
                      <div className="space-y-2">
                        <div className="flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-1" />
                          <span className="leading-relaxed">{m.text}</span>
                        </div>
                        {lastFailedPrompt && (
                          <button
                            type="button"
                            onClick={() => sendMessage(lastFailedPrompt, lastFailedImage)}
                            className="min-h-[40px] px-3.5 rounded-[11px] bg-[var(--card)] border border-[var(--error-bd)] text-[var(--er)] text-[13.5px] font-bold cursor-pointer"
                          >
                            إعادة المحاولة
                          </button>
                        )}
                      </div>
                    ) : m.role === 'assistant' ? (() => {
                      const split = splitReplyAndDetails(m.text, m.details);
                      const isExpanded = Boolean(expandedDetails[m.id]);
                      return (
                        <div className="space-y-2.5 break-words">
                          {renderStructuredReply(split.main)}
                          {split.details && (
                            <div className="pt-1 space-y-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedDetails((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                                }
                                aria-expanded={isExpanded}
                                className="w-full min-h-[42px] px-3 py-2 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] active:border-[var(--pri)] text-[var(--pri)] text-[13.5px] font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors"
                              >
                                <span>{isExpanded ? 'إخفاء التفاصيل' : 'التفاصيل'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4 shrink-0" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 shrink-0" />
                                )}
                              </button>
                              {isExpanded && (
                                <div className="pt-2 border-t border-[var(--bd)]/65">
                                  {renderStructuredReply(split.details)}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })() : (
                      <div className="break-words">{renderCleanLines(m.text)}</div>
                    )}

                    {/* Human-in-the-Loop Draft Confirmation Cards */}
                    {m.drafts && m.drafts.length > 0 && (
                      <div className="space-y-2 pt-0.5">
                        {m.drafts.map((d) => (
                          <DraftConfirmationCard
                            key={d.id}
                            item={d}
                            ctx={ctx}
                            attachedScan={scanImagesRef.current.get(d.id)}
                            onUpdate={(updated) => updateDraftInMessage(m.id, updated)}
                            onScanSaved={() => setScanRefreshKey((k) => k + 1)}
                          />
                        ))}
                      </div>
                    )}

                    {/* WhatsApp Smart Reminders */}
                    {m.whatsappActions && m.whatsappActions.length > 0 && (
                      <div className="space-y-1.5 pt-0.5">
                        {m.whatsappActions.map((wa, idx) => {
                          const href = buildSafeWhatsAppUrl(wa.phone, wa.text);
                          if (!href) return null;
                          return (
                            <a
                              key={`${m.id}-wa-${idx}`}
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full min-h-[44px] px-3 py-2 rounded-[12px] bg-[var(--success-soft)] border border-[var(--ok)]/35 text-[var(--ok)] text-[13.5px] font-bold inline-flex items-center justify-between gap-2 no-underline"
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <MessageCircle className="w-4 h-4 shrink-0" />
                                <span className="break-words">{wa.label}</span>
                              </span>
                              <DirChevron className="w-4 h-4 shrink-0" />
                            </a>
                          );
                        })}
                      </div>
                    )}

                    {/* Verified Numeric Source Buttons — collapsed under a clean toggle */}
                    {m.sources && m.sources.length > 0 && (() => {
                      const srcOpen = Boolean(expandedSources[m.id]);
                      return (
                        <div className="pt-1.5 border-t border-[var(--bd)]/70 space-y-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedSources((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                            }
                            aria-expanded={srcOpen}
                            className="w-full min-h-[42px] px-3 py-2 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] active:border-[var(--pri)] text-[var(--mu)] text-[13.5px] font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors"
                          >
                            <span className="inline-flex items-center gap-2">
                              <FileText className="w-4 h-4 text-[var(--pri)] shrink-0" />
                              <span>مصادر الأرقام ({m.sources.length})</span>
                            </span>
                            {srcOpen ? (
                              <ChevronUp className="w-4 h-4 shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 shrink-0" />
                            )}
                          </button>
                          {srcOpen && (
                            <div className="flex flex-col gap-1.5 pt-0.5">
                              {m.sources.map((src) => (
                                <button
                                  key={`${m.id}-src-${src.id}`}
                                  type="button"
                                  onClick={() => {
                                    ctx.go(src.screen, src.params || null);
                                    onClose();
                                  }}
                                  className="w-full min-h-[44px] px-3 py-2 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] active:border-[var(--pri)] text-[var(--tx)] text-[13.5px] font-bold flex items-center justify-between gap-2 text-right cursor-pointer transition-colors"
                                >
                                  <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                    <FileText className="w-4 h-4 text-[var(--pri)] shrink-0" />
                                    <span className="break-words leading-snug">{src.label}</span>
                                  </span>
                                  <span className="inline-flex items-center gap-1 shrink-0">
                                    {src.value && (
                                      <span className="text-[13px] font-extrabold text-[var(--pri)] tabular-nums">
                                        {src.value}
                                      </span>
                                    )}
                                    <DirChevron className="w-4 h-4 text-[var(--mu)] shrink-0" />
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Quick Screen Navigation — deduplicated against source buttons */}
                    {m.actions && m.actions.length > 0 && (() => {
                      const sourceScreens = new Set((m.sources || []).map((s) => s.screen));
                      const seenActionScreens = new Set<string>();
                      const uniqueActions = m.actions.filter((act) => {
                        if (sourceScreens.has(act.screen) || seenActionScreens.has(act.screen)) return false;
                        seenActionScreens.add(act.screen);
                        return true;
                      });
                      if (uniqueActions.length === 0) return null;
                      return (
                        <div className="pt-0.5 flex flex-wrap gap-1.5">
                          {uniqueActions.map((act) => (
                            <button
                              key={`${m.id}-${act.screen}`}
                              type="button"
                              onClick={() => {
                                ctx.go(act.screen, act.params || null);
                                onClose();
                              }}
                              className="min-h-[40px] px-3 py-1.5 rounded-[11px] bg-[var(--primary-soft)] border border-[var(--pri)]/35 text-[var(--pri)] text-[13.5px] font-bold inline-flex items-center gap-1 cursor-pointer active:scale-[0.98]"
                            >
                              <span>{act.label}</span>
                              <DirChevron className="w-4 h-4 shrink-0" />
                            </button>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              ))}

              {loading && (
                <div className="flex justify-end">
                  <div className="rounded-[18px] rounded-tl-[6px] bg-[var(--card)] border border-[var(--bd)] px-4 py-3 text-[14px] font-semibold text-[var(--mu)] inline-flex items-center gap-2 shadow-[var(--shadow-sm)]">
                    <Sparkles className="w-4 h-4 text-[var(--pri)] animate-pulse" />
                    <span>جاري مسح الفاتورة وتحليل البيانات...</span>
                  </div>
                </div>
              )}
            </div>

            {/* Attached Document Scanner Preview + One-Tap Routing */}
            {pendingImage && (
              <div className="shrink-0 px-3 py-2.5 bg-[var(--surface-2)] border-t border-[var(--bd)] space-y-2">
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={pendingImage.previewUrl}
                      alt="معاينة السكان"
                      className="w-12 h-14 rounded-[10px] object-cover border border-[var(--pri)]/40 bg-white shrink-0"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="text-[13px] font-bold text-[var(--tx)] flex items-center gap-1">
                        <ScanLine className="w-4 h-4 text-[var(--pri)]" />
                        <span>صورة جاهزة للسكان</span>
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        {([
                          ['enhanced', 'سكان ملون'],
                          ['bw', 'أبيض وأسود'],
                          ['original', 'أصلية'],
                        ] as Array<[ScanFilterMode, string]>).map(([mode, lbl]) => (
                          <button
                            key={mode}
                            type="button"
                            disabled={filtering}
                            onClick={() => switchScanFilter(mode)}
                            className={`px-2.5 py-1 rounded-full text-[12.5px] font-bold cursor-pointer ${
                              pendingImage.filter === mode
                                ? 'orvex-pri-grad'
                                : 'bg-[var(--card)] border border-[var(--bd)] text-[var(--tx)]'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingImage(null)}
                    aria-label="إزالة الصورة"
                    className="w-9 h-9 rounded-full bg-[var(--card)] border border-[var(--bd)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* One-Tap Scan Destination Chips */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {SCAN_QUICK_ACTIONS.map((sa) => (
                    <button
                      key={sa.label}
                      type="button"
                      disabled={loading || filtering}
                      onClick={() => sendMessage(sa.prompt, pendingImage)}
                      className="shrink-0 min-h-[40px] px-3.5 rounded-full bg-[var(--card)] border border-[var(--pri)]/40 text-[var(--pri)] text-[13px] font-bold cursor-pointer active:bg-[var(--primary-soft)] shadow-sm"
                    >
                      {sa.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Bottom Input Bar — multiline auto-expanding textarea (2 to 6 lines) kept above keyboard */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="shrink-0 bg-[var(--card)] border-t border-[var(--bd)] px-2.5 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-end gap-1.5"
            >
              <button
                type="button"
                disabled={loading || filtering}
                onClick={() => fileRef.current?.click()}
                aria-label="تصوير وسكان فاتورة"
                title="تصوير وسكان فاتورة"
                className="w-[44px] h-[44px] rounded-full bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] active:border-[var(--pri)] inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45 mb-1"
              >
                <Camera className="w-5 h-5" />
              </button>
              <textarea
                ref={inputRef}
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onFocus={() => {
                  setTimeout(() => {
                    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
                  }, 180);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    sendMessage(input);
                  }
                }}
                placeholder={pendingImage ? 'قل مثلاً: حطها في المشتريات...' : 'صوّر فاتورة أو اكتب طلبك...'}
                disabled={loading}
                className="flex-1 min-w-0 min-h-[54px] max-h-[148px] px-3 py-2 rounded-[14px] bg-[var(--surface-2)] border border-[var(--bd)] focus:border-[var(--pri)] focus:outline-none text-[15px] leading-[1.5] text-[var(--tx)] placeholder:text-[var(--mu)] resize-none overflow-y-auto"
              />
              <button
                type="button"
                onClick={toggleVoice}
                aria-label={listening ? 'إيقاف التسجيل الصوتي' : 'تحدث بصوتك'}
                className={`w-[44px] h-[44px] rounded-full border inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors mb-1 ${
                  listening
                    ? 'bg-[var(--error-solid)] border-[var(--error-solid)] text-white animate-pulse'
                    : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)] active:border-[var(--pri)]'
                }`}
              >
                {listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>
              <button
                type="submit"
                disabled={loading || filtering || (!input.trim() && !pendingImage)}
                aria-label="إرسال"
                className="w-[44px] h-[44px] rounded-full orvex-pri-grad inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45 active:scale-95 transition-transform mb-1"
              >
                <Send className="w-5 h-5" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
