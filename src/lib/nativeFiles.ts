import { Capacitor, registerPlugin } from '@capacitor/core';

interface OrvexPrintPluginInterface {
  printHtml(options: { html: string; jobName: string }): Promise<{ started: boolean }>;
  printPdf(options: { uri: string; jobName: string }): Promise<{ started: boolean }>;
}

const OrvexPrint = registerPlugin<OrvexPrintPluginInterface>('OrvexPrint');

export type NativeSaveResult = 'shared' | 'saved' | 'downloaded' | 'cancelled' | 'error';

export function isNativeCapacitor(): boolean {
  try {
    return typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function sanitizeDeviceFilename(raw: string, fallback = 'ORVEX_File'): string {
  const cleaned = String(raw || fallback)
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .trim();
  return cleaned || fallback;
}

export function blobToBase64Raw(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('تعذر تحويل الملف للحفظ أو المشاركة'));
    reader.readAsDataURL(blob);
  });
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBlob(base64: string, mime: string): Blob {
  const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function triggerWebBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

function isCancelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name || '') : '';
  return name === 'AbortError' || /cancel|abort|dismiss/i.test(msg);
}

/**
 * Saves a base64 file using Capacitor Filesystem + Share on Android/iOS.
 * On native platforms, NEVER falls back to <a download>.
 */
export async function saveBase64ToDevice(
  base64Data: string,
  rawFilename: string,
  opts: {
    mime?: string;
    title?: string;
    text?: string;
    shareAfter?: boolean;
  } = {},
): Promise<NativeSaveResult> {
  const filename = sanitizeDeviceFilename(rawFilename);
  const mime = opts.mime || 'application/octet-stream';
  const shareAfter = opts.shareAfter !== false;
  const cleanBase64 = base64Data.includes(',') ? base64Data.slice(base64Data.indexOf(',') + 1) : base64Data;

  if (isNativeCapacitor()) {
    try {
      const [{ Filesystem, Directory }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
      ]);

      if (shareAfter) {
        const written = await Filesystem.writeFile({
          path: filename,
          data: cleanBase64,
          directory: Directory.Cache,
        });
        await Share.share({
          title: opts.title || filename,
          text: opts.text,
          files: [written.uri],
          dialogTitle: opts.title || filename,
        });
        return 'shared';
      }

      await Filesystem.writeFile({
        path: `ORVEX/${filename}`,
        data: cleanBase64,
        directory: Directory.Documents,
        recursive: true,
      });
      return 'saved';
    } catch (err) {
      if (isCancelError(err)) return 'cancelled';
      return 'error';
    }
  }

  // Web browser fallback (outside native Capacitor)
  const blob = base64ToBlob(cleanBase64, mime);
  if (
    shareAfter &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof File === 'function'
  ) {
    try {
      const file = new File([blob], filename, { type: mime });
      const canShare = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : true;
      if (canShare) {
        await navigator.share({
          title: opts.title || filename,
          text: opts.text,
          files: [file],
        });
        return 'shared';
      }
    } catch (err) {
      if (isCancelError(err)) return 'cancelled';
    }
  }

  triggerWebBlobDownload(blob, filename);
  return 'downloaded';
}

/**
 * Saves or shares a Blob file. Routes through Capacitor Filesystem + Share on native.
 */
export async function saveBlobToDevice(
  blob: Blob,
  rawFilename: string,
  opts: {
    title?: string;
    text?: string;
    shareAfter?: boolean;
  } = {},
): Promise<NativeSaveResult> {
  const base64Data = await blobToBase64Raw(blob);
  return saveBase64ToDevice(base64Data, rawFilename, {
    mime: blob.type || 'application/octet-stream',
    title: opts.title,
    text: opts.text,
    shareAfter: opts.shareAfter,
  });
}

/**
 * Saves or shares UTF-8 text files (CSV, JSON, TXT, encrypted backup) using Capacitor on native.
 */
export async function saveTextToDevice(
  rawFilename: string,
  content: string,
  mime = 'text/plain;charset=utf-8',
  opts: { shareAfter?: boolean; title?: string; text?: string } = {},
): Promise<NativeSaveResult> {
  const bytes = new TextEncoder().encode(content);
  const base64 = uint8ToBase64(bytes);
  return saveBase64ToDevice(base64, rawFilename, {
    mime,
    title: opts.title || rawFilename,
    text: opts.text,
    shareAfter: opts.shareAfter,
  });
}

function printHtmlViaHiddenIframe(html: string): Promise<boolean> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    try {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';

      let finished = false;
      const cleanup = (ok: boolean) => {
        if (finished) return;
        finished = true;
        setTimeout(() => {
          iframe.parentNode?.removeChild(iframe);
        }, 1200);
        resolve(ok);
      };

      iframe.onload = () => {
        try {
          const win = iframe.contentWindow;
          if (!win) {
            cleanup(false);
            return;
          }
          setTimeout(() => {
            try {
              win.focus();
              win.print();
              cleanup(true);
            } catch {
              cleanup(false);
            }
          }, 180);
        } catch {
          cleanup(false);
        }
      };

      document.body.appendChild(iframe);
      iframe.srcdoc = html;
      setTimeout(() => cleanup(false), 6000);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Prints standalone Arabic RTL HTML via Android PrintManager on native Capacitor.
 * Never calls window.print() inside native Capacitor.
 */
export async function printHtmlNative(html: string, jobName = 'ORVEX-Document'): Promise<boolean> {
  const safeJob = sanitizeDeviceFilename(jobName, 'ORVEX-Document');
  if (isNativeCapacitor()) {
    try {
      const res = await OrvexPrint.printHtml({ html, jobName: safeJob });
      return Boolean(res?.started);
    } catch {
      return false;
    }
  }
  return printHtmlViaHiddenIframe(html);
}

/**
 * Prints a PDF Blob via Capacitor Filesystem + Android PrintManager on native.
 * If the native print bridge rejects, shares the PDF via OS share sheet instead of window.print().
 */
export async function printPdfBlobNative(
  blob: Blob,
  rawFilename: string,
  jobName?: string,
): Promise<boolean> {
  const filename = sanitizeDeviceFilename(rawFilename, 'ORVEX-Document.pdf');
  const safeJob = sanitizeDeviceFilename(jobName || filename.replace(/\.pdf$/i, ''), 'ORVEX-Document');
  if (isNativeCapacitor()) {
    try {
      const [{ Filesystem, Directory }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
      ]);
      const base64Data = await blobToBase64Raw(blob);
      const written = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });
      try {
        const res = await OrvexPrint.printPdf({ uri: written.uri, jobName: safeJob });
        if (res?.started) return true;
      } catch {
        // Fallback to native Share sheet so the user can pick any printer app
      }
      await Share.share({
        title: safeJob,
        files: [written.uri],
        dialogTitle: safeJob,
      });
      return true;
    } catch {
      return false;
    }
  }

  // Web fallback: save/download
  const res = await saveBlobToDevice(blob, filename, { title: safeJob, shareAfter: false });
  return res !== 'error' && res !== 'cancelled';
}

function extractCurrentViewPrintableHtml(jobName: string): string {
  const main = document.querySelector('main') || document.body;
  const clone = main.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.no-print, script, style, button, input[type="hidden"]').forEach((el) => el.remove());

  const safeTitle = jobName
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "IBM Plex Sans Arabic", "Cairo", system-ui, -apple-system, sans-serif;
      color: #111;
      background: #fff;
      direction: rtl;
      margin: 0;
      padding: 12px;
      line-height: 1.5;
      font-size: 12px;
    }
    table { width: 100%; border-collapse: collapse; margin: 8px 0; }
    th, td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: right; }
    img, svg { max-width: 100%; height: auto; }
  </style>
</head>
<body>${clone.innerHTML}</body>
</html>`;
}

/**
 * Prints the current screen view.
 * Uses Android PrintManager with extracted RTL HTML on native Capacitor;
 * uses window.print() only when running in a standard web browser.
 */
export async function printCurrentViewNative(jobName = 'ORVEX-Print'): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  if (isNativeCapacitor()) {
    const html = extractCurrentViewPrintableHtml(jobName);
    return printHtmlNative(html, jobName);
  }
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
    return true;
  }
  return false;
}
