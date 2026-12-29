import React, { useRef, useState } from 'react';
import { AlertTriangle, Download, Lock, ShieldCheck, Upload } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { downloadFile, getLocalToday } from '../lib/i18n';
import {
  RESTORE_MAX_BYTES,
  RESTORE_MAX_MB,
  formatExportExceedsLimitWarning,
  formatRestoreTooLargeMessage,
  getUtf8ByteLength,
} from '../shared/backupLimits';
import { ConfirmSheet, btnPrimary, btnSecondary, cardCls, inputCls } from './UiPrimitives';

const ENCRYPTED_FORMAT = 'orvex-encrypted-backup';
const MIN_PASSWORD_LEN = 8;

interface BackupRestoreResponse {
  ok: boolean;
  restored: number;
  isEncrypted?: boolean;
  legacyUnencrypted?: boolean;
  schemaVersion?: number;
  safetySnapshotId?: string;
  warning?: string;
}

interface EncryptedExportResponse {
  envelope: Record<string, unknown>;
  sizeBytes?: number;
  maxRestoreBytes?: number;
  exceedsRestoreLimit?: boolean;
  sizeWarning?: string;
  warning?: string;
}

export function EncryptedBackupPanel({
  ctx,
  showLegacyExport = true,
  allowRestore = true,
  onRestored,
}: {
  ctx: AppCtx;
  showLegacyExport?: boolean;
  allowRestore?: boolean;
  onRestored?: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportPassword, setExportPassword] = useState('');
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  const [pendingEncrypted, setPendingEncrypted] = useState<Record<string, unknown> | null>(null);
  const [restorePassword, setRestorePassword] = useState('');

  const [pendingLegacy, setPendingLegacy] = useState<Record<string, unknown> | null>(null);

  const resetExportForm = () => {
    setExportPassword('');
    setExportPasswordConfirm('');
    setExportOpen(false);
  };

  const handleExportEncrypted = async () => {
    if (exportPassword.length < MIN_PASSWORD_LEN) {
      ctx.notify(`كلمة مرور النسخة الاحتياطية يجب أن تكون ${MIN_PASSWORD_LEN} أحرف على الأقل.`, 'warn');
      return;
    }
    if (exportPassword !== exportPasswordConfirm) {
      ctx.notify('تأكيد كلمة المرور غير مطابق.', 'warn');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<EncryptedExportResponse>('/api/backup/export-encrypted', {
        method: 'POST',
        body: JSON.stringify({ password: exportPassword }),
      });
      const envelopeText = JSON.stringify(res.envelope);
      const actualBytes = Math.max(res.sizeBytes ?? 0, getUtf8ByteLength(envelopeText));
      downloadFile(
        `orvex-backup-encrypted-${getLocalToday()}.orvex.json`,
        envelopeText,
        'application/json;charset=utf-8',
      );
      resetExportForm();
      if (res.exceedsRestoreLimit || actualBytes > RESTORE_MAX_BYTES) {
        ctx.notify(res.sizeWarning || formatExportExceedsLimitWarning(actualBytes), 'warn');
      } else {
        ctx.notify('تم تنزيل النسخة الاحتياطية المشفرة (AES-256-GCM). احتفظ بكلمة المرور في مكان آمن.', 'ok');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تصدير النسخة الاحتياطية المشفرة.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleExportPlainLegacy = async () => {
    setBusy(true);
    try {
      const snap = await apiFetch('/api/backup/export');
      const plainText = JSON.stringify(snap, null, 2);
      const actualBytes = getUtf8ByteLength(plainText);
      downloadFile(`orvex-backup-${getLocalToday()}.json`, plainText, 'application/json');
      if (actualBytes > RESTORE_MAX_BYTES) {
        ctx.notify(formatExportExceedsLimitWarning(actualBytes), 'warn');
      } else {
        ctx.notify('تم تنزيل نسخة احتياطية غير مشفرة. يُفضّل استخدام النسخة المشفرة.', 'warn');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تصدير النسخة الاحتياطية.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleFileSelected = async (file: File) => {
    if (file.size > RESTORE_MAX_BYTES) {
      ctx.notify(formatRestoreTooLargeMessage(file.size), 'err');
      return;
    }
    try {
      const txt = await file.text();
      if (!txt.trim()) {
        ctx.notify('ملف النسخة الاحتياطية فارغ أو مبتور.', 'err');
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(txt);
      } catch {
        ctx.notify('ملف النسخة الاحتياطية تالف أو مبتور (JSON غير صالح).', 'err');
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        ctx.notify('بنية ملف النسخة الاحتياطية غير صالحة.', 'err');
        return;
      }
      const obj = parsed as Record<string, unknown>;
      if (obj.format === ENCRYPTED_FORMAT) {
        setRestorePassword('');
        setPendingEncrypted(obj);
      } else {
        setPendingLegacy(obj);
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر قراءة ملف النسخة الاحتياطية.', 'err');
    }
  };

  const handleConfirmEncryptedRestore = async () => {
    if (!pendingEncrypted) return;
    if (!restorePassword) {
      ctx.notify('يرجى إدخال كلمة مرور النسخة المشفرة.', 'warn');
      return;
    }
    const bodyText = JSON.stringify({ envelope: pendingEncrypted, password: restorePassword });
    const bodyBytes = getUtf8ByteLength(bodyText);
    if (bodyBytes > RESTORE_MAX_BYTES) {
      ctx.notify(formatRestoreTooLargeMessage(bodyBytes), 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<BackupRestoreResponse>('/api/backup/restore', {
        method: 'POST',
        body: bodyText,
      });
      setRestorePassword('');
      setPendingEncrypted(null);
      await ctx.refreshAll();
      onRestored?.();
      ctx.notify(`تمت استعادة النسخة المشفرة بأمان (${res.restored} سجل) وحُفظت نسخة أمان تلقائية قبل الاستعادة.`, 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر فك تشفير أو استعادة النسخة الاحتياطية.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmLegacyRestore = async () => {
    if (!pendingLegacy) return;
    const bodyText = JSON.stringify(pendingLegacy);
    const bodyBytes = getUtf8ByteLength(bodyText);
    if (bodyBytes > RESTORE_MAX_BYTES) {
      ctx.notify(formatRestoreTooLargeMessage(bodyBytes), 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<BackupRestoreResponse>('/api/backup/restore', {
        method: 'POST',
        body: bodyText,
      });
      setPendingLegacy(null);
      await ctx.refreshAll();
      onRestored?.();
      if (res.warning) {
        ctx.notify(res.warning, 'warn');
      } else {
        ctx.notify(`تمت الاستعادة (${res.restored} سجل) وحُفظت نسخة أمان تلقائية قبل الاستعادة.`, 'ok');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر استعادة النسخة الاحتياطية.', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${cardCls} p-3.5 space-y-3`}>
      <div className="space-y-1">
        <div className="font-bold text-sm flex items-center gap-2 text-[var(--text)]">
          <ShieldCheck className="w-4 h-4 text-[var(--income)]" />
          <span>النسخ الاحتياطي المشفّر (AES-256-GCM)</span>
        </div>
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          تُشفَّر بيانات المنشأة بكلمة مرور تختارها أنت مع فحص سلامة وتوافق إصدار المخطط. قبل أي استعادة تُحفظ نسخة أمان تلقائية ولا تتغير البيانات إذا فشلت الاستعادة.
        </p>
      </div>

      <div className="rounded-[var(--r-tile)] border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-2.5 flex items-start gap-2 text-xs text-[var(--text)] leading-relaxed">
        <AlertTriangle className="w-4 h-4 text-[var(--wa)] shrink-0 mt-0.5" />
        <span>
          <strong>تنبيه مهم:</strong> كلمة المرور لا تُحفظ مع الملف ولا في الخادم ولا في السجلات. نسيانها يعني <strong>فقدان النسخة الاحتياطية نهائياً</strong> وعدم إمكانية استعادتها.
        </span>
      </div>

      {!exportOpen ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => setExportOpen(true)}
          className={`${btnPrimary} w-full`}
        >
          <Lock className="w-4 h-4" />
          <span>تنزيل نسخة احتياطية مشفرة</span>
        </button>
      ) : (
        <div className="space-y-2.5 p-3 rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]">
          <div>
            <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
              كلمة مرور النسخة الاحتياطية (8 أحرف على الأقل)
            </label>
            <input
              type="password"
              autoComplete="new-password"
              className={inputCls}
              value={exportPassword}
              onChange={(e) => setExportPassword(e.target.value)}
              placeholder="أدخل كلمة مرور قوية..."
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">تأكيد كلمة المرور</label>
            <input
              type="password"
              autoComplete="new-password"
              className={inputCls}
              value={exportPasswordConfirm}
              onChange={(e) => setExportPasswordConfirm(e.target.value)}
              placeholder="أعد إدخال كلمة المرور..."
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleExportEncrypted}
              className={`${btnPrimary} flex-1 text-xs`}
            >
              <Download className="w-4 h-4" />
              <span>{busy ? 'جاري التشفير...' : 'تشفير وتنزيل الآن'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={resetExportForm}
              className={`${btnSecondary} text-xs`}
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {allowRestore && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                await handleFileSelected(file);
              } finally {
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className={`${btnSecondary} w-full`}
          >
            <Upload className="w-4 h-4" />
            <span>استعادة من ملف (مشفّر أو نسخة قديمة · حتى {RESTORE_MAX_MB} ميجابايت)</span>
          </button>
        </>
      )}

      {showLegacyExport && (
        <button
          type="button"
          disabled={busy}
          onClick={handleExportPlainLegacy}
          className={`${btnSecondary} w-full text-xs opacity-85`}
        >
          <Download className="w-3.5 h-3.5" />
          <span>تنزيل نسخة JSON غير مشفرة (غير مستحسن)</span>
        </button>
      )}

      {pendingEncrypted && (
        <div className="space-y-2.5 p-3 rounded-[var(--r-tile)] border border-[var(--brand)] bg-[var(--surface-2)]">
          <div className="text-xs font-bold text-[var(--text)] flex items-center gap-1.5">
            <Lock className="w-4 h-4 text-[var(--brand)]" />
            <span>تم اختيار نسخة مشفرة — أدخل كلمة المرور للاستعادة</span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            سيتم التحقق من السلامة وإصدار المخطط وأخذ نسخة أمان تلقائية قبل الاستعادة.
          </div>
          <input
            type="password"
            autoComplete="off"
            className={inputCls}
            value={restorePassword}
            onChange={(e) => setRestorePassword(e.target.value)}
            placeholder="كلمة مرور النسخة الاحتياطية..."
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirmEncryptedRestore}
              className={`${btnPrimary} flex-1 text-xs`}
            >
              {busy ? 'جاري التحقق والاستعادة...' : 'فك التشفير والاستعادة'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRestorePassword('');
                setPendingEncrypted(null);
              }}
              className={`${btnSecondary} text-xs`}
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      <ConfirmSheet
        open={Boolean(pendingLegacy)}
        title="تنبيه: نسخة احتياطية قديمة غير مشفرة"
        message="هذا الملف غير مشفّر. ستُطبّق عليه نفس فحوص عزل المنشآت والفترات المقفلة وتُؤخذ نسخة أمان تلقائية قبل الاستعادة. ننصح بإنشاء نسخة مشفرة فور الانتهاء. هل تريد المتابعة؟"
        confirmLabel="متابعة الاستعادة"
        cancelLabel="إلغاء"
        tone="warning"
        busy={busy}
        onConfirm={handleConfirmLegacyRestore}
        onCancel={() => setPendingLegacy(null)}
      />
    </div>
  );
}
