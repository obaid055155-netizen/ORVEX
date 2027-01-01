import React, { useEffect, useMemo, useState } from 'react';
import { Bluetooth, Check, Copy, Download, FileText, MessageCircle, Printer, Send, Share2, X } from 'lucide-react';
import type { AppCtx, DocRow, PartyRow } from '../lib/appTypes';
import { closeDocShare, subscribeDocShare } from '../lib/docShareBus';
import { exportInvoicePDF, printInvoiceHtml, shareInvoicePDF } from '../lib/exportPdfExcel';
import { formatDateAr, formatMoney, labelKind } from '../lib/i18n';
import { printThermalReceipt } from '../lib/thermalPrint';
import { buildInvoiceWhatsAppText, buildWhatsAppUrl, inferCountryDialCode } from '../lib/whatsapp';

const SALES_INVOICE_KINDS = new Set(['sale', 'pos', 'sale_return']);

export function DocumentShareSheet({ ctx }: { ctx: AppCtx }) {
  const [req, setReq] = useState<{ doc: DocRow; party: PartyRow | null } | null>(null);
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [busyPdfShare, setBusyPdfShare] = useState(false);
  const [busyPdfDownload, setBusyPdfDownload] = useState(false);
  const [busyPrint, setBusyPrint] = useState(false);
  const [busyThermal, setBusyThermal] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fallbackPdf, setFallbackPdf] = useState<{ url: string; filename: string } | null>(null);

  useEffect(() => {
    const unsub = subscribeDocShare((next) => {
      if (!next) {
        setReq(null);
        return;
      }
      const resolvedParty =
        next.party ||
        (next.doc.party_id ? ctx.parties.find((p) => p.id === next.doc.party_id) || null : null);
      setReq({ doc: next.doc, party: resolvedParty });
      setPhone((resolvedParty?.phone || '').trim());
      setMessage(buildInvoiceWhatsAppText(next.doc, ctx.settings, resolvedParty, ctx.lang));
      setCopied(false);
      setFallbackPdf((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
    });
    return unsub;
  }, [ctx.parties, ctx.settings, ctx.lang]);

  useEffect(() => {
    return () => {
      if (fallbackPdf?.url) URL.revokeObjectURL(fallbackPdf.url);
    };
  }, [fallbackPdf]);

  const defaultDial = useMemo(() => inferCountryDialCode(ctx.settings.country), [ctx.settings.country]);
  const waUrl = useMemo(() => buildWhatsAppUrl(phone, message, defaultDial), [phone, message, defaultDial]);

  if (!req) return null;

  const { doc, party } = req;
  const isSalesInvoice = SALES_INVOICE_KINDS.has(doc.kind);
  const isTaxRegistered = Boolean(ctx.settings.taxEnabled) && (ctx.settings.taxNo || '').trim().length >= 9;
  const kindTitle =
    isTaxRegistered && (doc.kind === 'sale' || doc.kind === 'pos')
      ? 'فاتورة ضريبية مبسطة'
      : labelKind(doc.kind, ctx.lang);
  const curr = doc.currency || ctx.settings.currency || 'SAR';
  const partyDisplay = (party?.name || doc.party_name || '').trim();

  const handleClose = () => {
    if (fallbackPdf?.url) URL.revokeObjectURL(fallbackPdf.url);
    setFallbackPdf(null);
    setReq(null);
    closeDocShare();
  };

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message);
      } else {
        const ta = document.createElement('textarea');
        ta.value = message;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      ctx.notify('تم نسخ تفاصيل المستند', 'ok');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      ctx.notify('تعذر النسخ التلقائي — يمكنك التحديد والنسخ يدوياً', 'warn');
    }
  };

  const handleSharePdf = async () => {
    if (busyPdfShare) return;
    setBusyPdfShare(true);
    let generatedBlob: Blob | null = null;
    let generatedName = '';
    try {
      const res = await shareInvoicePDF({
        doc,
        settings: ctx.settings,
        party,
        lang: ctx.lang,
        onBlobReady: (blob, filename) => {
          generatedBlob = blob;
          generatedName = filename;
        },
      });
      if (res === 'shared') {
        ctx.notify('تم فتح قائمة المشاركة مع ملف PDF مرفق', 'ok');
      } else if (res === 'downloaded' && generatedBlob) {
        const url = URL.createObjectURL(generatedBlob);
        setFallbackPdf((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return { url, filename: generatedName };
        });
        ctx.notify('تم تجهيز ملف PDF — اضغط رابط التنزيل إذا لم يبدأ تلقائياً', 'warn');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر مشاركة ملف PDF', 'err');
    } finally {
      setBusyPdfShare(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (busyPdfDownload) return;
    setBusyPdfDownload(true);
    try {
      const filename = await exportInvoicePDF({ doc, settings: ctx.settings, party, lang: ctx.lang });
      ctx.notify(`تم تجهيز الملف: ${filename}`, 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF', 'err');
    } finally {
      setBusyPdfDownload(false);
    }
  };

  const handlePrintA4 = async () => {
    if (busyPrint) return;
    setBusyPrint(true);
    try {
      const ok = await printInvoiceHtml({ doc, settings: ctx.settings, party, lang: ctx.lang });
      if (!ok) {
        ctx.notify('إذا لم تظهر نافذة الطباعة، استخدم زر تنزيل PDF أو الطباعة الحرارية', 'warn');
      }
    } catch {
      ctx.notify('تعذر فتح الطباعة — يمكنك تنزيل PDF بدلاً منها', 'err');
    } finally {
      setBusyPrint(false);
    }
  };

  const handleThermal = async () => {
    if (busyThermal) return;
    setBusyThermal(true);
    try {
      await printThermalReceipt({
        doc,
        settings: ctx.settings,
        party,
        printerConfig: { paperWidth: ctx.settings.printerSettings?.paperWidth === '58' ? '58' : '80' },
        lang: ctx.lang,
      });
      ctx.notify('تم إرسال المستند للطابعة الحرارية', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر الاتصال بالطابعة الحرارية', 'warn');
    } finally {
      setBusyThermal(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-[2px] flex items-end justify-center no-print"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="مشاركة وطباعة المستند"
        className="w-full max-w-[460px] bg-[var(--card)] text-[var(--tx)] rounded-t-[20px] border-t border-[var(--bd)] shadow-[var(--shadow-lg)] flex flex-col overflow-hidden"
        style={{ maxHeight: 'calc(var(--app-vvh, 100dvh) - 16px)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--bd)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[var(--primary-soft)] text-[var(--pri)] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[15px] font-extrabold truncate">
                {kindTitle} #{doc.code}
              </div>
              <div className="text-[12px] text-[var(--mu)] truncate tabular-nums">
                {formatDateAr(doc.date, ctx.lang)} · {formatMoney(doc.total, curr, ctx.lang)}
                {partyDisplay ? ` · ${partyDisplay}` : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-[10px] bg-[var(--surface-2)] text-[var(--tx)] inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
          {isSalesInvoice ? (
            <>
              {/* Sales Invoice: Primary Send button generates PDF and opens native OS share sheet (no wa.me, no specific app package) */}
              <button
                type="button"
                disabled={busyPdfShare}
                onClick={() => void handleSharePdf()}
                className="w-full h-12 rounded-[12px] orvex-pri-grad font-extrabold text-[15px] inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition cursor-pointer disabled:opacity-60"
              >
                <Send className="w-5 h-5" />
                <span>{busyPdfShare ? 'جاري تجهيز ملف PDF...' : 'إرسال'}</span>
              </button>

              <p className="text-[11.5px] text-[var(--mu)] text-center leading-relaxed">
                يُنشئ فاتورة PDF بالعربي (RTL) ويفتح قائمة مشاركة الجهاز لإرسالها كملف مرفق عبر أي تطبيق.
              </p>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={busyPrint}
                  onClick={() => void handlePrintA4()}
                  className="h-11 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] font-bold text-[12.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Printer className="w-4 h-4 text-[var(--pri)]" />
                  <span>{busyPrint ? 'جاري...' : 'طباعة A4'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyPdfDownload}
                  onClick={() => void handleDownloadPdf()}
                  className="h-11 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] font-bold text-[12.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4 text-[var(--pri)]" />
                  <span>{busyPdfDownload ? 'جاري...' : 'تنزيل PDF'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyThermal}
                  onClick={() => void handleThermal()}
                  className="h-11 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] font-bold text-[12.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Bluetooth className="w-4 h-4 text-[var(--pri)]" />
                  <span>{busyThermal ? 'جاري...' : 'حرارية'}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              {/* Non-sales documents keep existing share options unchanged */}
              <div className="space-y-2">
                <label className="block text-[12px] font-bold text-[var(--mu)]">
                  رقم الجوال للواتساب (اختياري — اتركه فارغاً لاختيار المحادثة داخل واتساب)
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="05xxxxxxxx"
                  className="w-full h-10 px-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[14px] font-mono-num text-[var(--tx)] outline-none focus:border-[var(--pri)]"
                />
              </div>

              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-12 rounded-[12px] bg-[#25D366] text-white font-extrabold text-[15px] inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition no-underline"
              >
                <MessageCircle className="w-5 h-5" />
                <span>إرسال عبر واتساب مباشرة</span>
              </a>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyPdfShare}
                  onClick={() => void handleSharePdf()}
                  className="h-12 rounded-[12px] orvex-pri-grad font-bold text-[13.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Share2 className="w-4 h-4" />
                  <span>{busyPdfShare ? 'جاري التجهيز...' : 'مشاركة ملف PDF'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyPrint}
                  onClick={() => void handlePrintA4()}
                  className="h-12 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] font-bold text-[13.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Printer className="w-4 h-4 text-[var(--pri)]" />
                  <span>{busyPrint ? 'جاري الفتح...' : 'طباعة A4'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyPdfDownload}
                  onClick={() => void handleDownloadPdf()}
                  className="h-11 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] font-bold text-[13px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4 text-[var(--pri)]" />
                  <span>{busyPdfDownload ? 'جاري الإنشاء...' : 'تنزيل PDF'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyThermal}
                  onClick={() => void handleThermal()}
                  className="h-11 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] font-bold text-[13px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Bluetooth className="w-4 h-4 text-[var(--pri)]" />
                  <span>{busyThermal ? 'جاري الإرسال...' : 'طابعة حرارية'}</span>
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold text-[var(--mu)]">نص الرسالة (يمكنك تعديله قبل الإرسال)</span>
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="text-[12px] font-bold text-[var(--pri)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'تم النسخ' : 'نسخ النص'}</span>
                  </button>
                </div>
                <textarea
                  rows={5}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full p-2.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[12.5px] leading-relaxed text-[var(--tx)] outline-none focus:border-[var(--pri)]"
                />
              </div>
            </>
          )}

          {fallbackPdf && (
            <a
              href={fallbackPdf.url}
              download={fallbackPdf.filename}
              className="w-full h-11 rounded-[10px] bg-[var(--primary-soft)] border border-[var(--pri)]/30 text-[var(--pri)] font-bold text-[13px] inline-flex items-center justify-center gap-2 no-underline"
            >
              <Download className="w-4 h-4" />
              <span>اضغط هنا لتنزيل {fallbackPdf.filename}</span>
            </a>
          )}
        </div>

        {/* Pinned Footer */}
        <div className="shrink-0 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[var(--bd)] bg-[var(--card)]">
          <button
            type="button"
            onClick={handleClose}
            className="w-full h-10 rounded-[10px] bg-[var(--surface-2)] text-[var(--tx)] font-bold text-[13.5px] cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}
