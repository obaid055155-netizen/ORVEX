export const DEFAULT_JSON_LIMIT_MB = 5;
export const DEFAULT_JSON_LIMIT_BYTES = DEFAULT_JSON_LIMIT_MB * 1024 * 1024;
export const DEFAULT_JSON_LIMIT = `${DEFAULT_JSON_LIMIT_MB}mb`;

export const RESTORE_MAX_MB = 50;
export const RESTORE_MAX_BYTES = RESTORE_MAX_MB * 1024 * 1024;
export const RESTORE_JSON_LIMIT = `${RESTORE_MAX_MB}mb`;

export const BACKUP_SIZE_HEADER = 'X-Orvex-Backup-Bytes';
export const BACKUP_LIMIT_HEADER = 'X-Orvex-Backup-Limit-Bytes';
export const BACKUP_EXCEEDS_LIMIT_HEADER = 'X-Orvex-Backup-Exceeds-Limit';

export function getUtf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function formatBackupSizeMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function formatRestoreTooLargeMessage(bytes?: number): string {
  if (typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0) {
    return `حجم ملف النسخة الاحتياطية (${formatBackupSizeMb(bytes)} ميجابايت) يتجاوز الحد الأقصى المسموح للاستعادة (${RESTORE_MAX_MB} ميجابايت).`;
  }
  return `حجم ملف النسخة الاحتياطية يتجاوز الحد الأقصى المسموح للاستعادة (${RESTORE_MAX_MB} ميجابايت).`;
}

export function formatDefaultPayloadTooLargeMessage(): string {
  return `حجم البيانات المرسلة يتجاوز الحد الأقصى المسموح (${DEFAULT_JSON_LIMIT_MB} ميجابايت).`;
}

export function formatExportExceedsLimitWarning(bytes: number): string {
  return `تنبيه: حجم هذه النسخة الاحتياطية (${formatBackupSizeMb(bytes)} ميجابايت) يتجاوز الحد الأقصى المسموح للاستعادة داخل التطبيق (${RESTORE_MAX_MB} ميجابايت)، ولن يمكن استعادتها مباشرة عبر التطبيق.`;
}
