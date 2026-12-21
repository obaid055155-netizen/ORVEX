import React, { useEffect, useState } from 'react';
import { Copy, ExternalLink, MessageCircle, Share2 } from 'lucide-react';
import { buildWhatsAppUrl, inferCountryDialCode } from '../lib/whatsapp';
import { BottomSheet, btnEmerald, btnSecondary, inputCls } from './UiPrimitives';

export function WhatsAppShareSheet({
  open,
  title = 'مشاركة عبر واتساب',
  defaultPhone = '',
  defaultMessage = '',
  countryCode = 'SA',
  onNotify,
  onClose,
}: {
  open: boolean;
  title?: string;
  defaultPhone?: string;
  defaultMessage?: string;
  countryCode?: string;
  onNotify?: (msg: string, tone?: 'ok' | 'err' | 'warn') => void;
  onClose: () => void;
}) {
  const [phone, setPhone] = useState(defaultPhone);
  const [message, setMessage] = useState(defaultMessage);

  useEffect(() => {
    if (open) {
      setPhone(defaultPhone || '');
      setMessage(defaultMessage || '');
    }
  }, [open, defaultPhone, defaultMessage]);

  const dial = inferCountryDialCode(countryCode);
  const waHref = buildWhatsAppUrl(phone, message, dial);
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      onNotify?.('تم نسخ نص الرسالة بنجاح', 'ok');
    } catch {
      onNotify?.('تعذر النسخ التلقائي — حدد النص وانسخه يدوياً', 'warn');
    }
  };

  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({ title, text: message });
    } catch {
      // User dismissed native share sheet
    }
  };

  return (
    <BottomSheet
      open={open}
      title={title}
      subtitle="راجع النص ورقم الجوال قبل الإرسال عبر واتساب"
      onClose={onClose}
      footer={
        <div className="w-full space-y-2">
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onClose()}
            className={`${btnEmerald} w-full no-underline`}
          >
            <MessageCircle className="w-4 h-4" />
            <span>إرسال عبر واتساب</span>
            <ExternalLink className="w-3.5 h-3.5 opacity-80" />
          </a>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={handleCopy} className={`${btnSecondary} w-full text-xs`}>
              <Copy className="w-4 h-4 text-[var(--brand)]" />
              <span>نسخ الرسالة</span>
            </button>
            {canNativeShare ? (
              <button type="button" onClick={handleNativeShare} className={`${btnSecondary} w-full text-xs`}>
                <Share2 className="w-4 h-4 text-[var(--brand)]" />
                <span>مشاركة أخرى</span>
              </button>
            ) : (
              <button type="button" onClick={onClose} className={`${btnSecondary} w-full text-xs`}>
                <span>إغلاق</span>
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <label className="block space-y-1 text-xs">
          <span className="font-semibold text-[var(--text-muted)]">رقم جوال المستلم (مع أو بدون 05)</span>
          <input
            type="tel"
            dir="ltr"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="05XXXXXXXX"
            className={inputCls}
          />
        </label>

        <label className="block space-y-1 text-xs">
          <span className="font-semibold text-[var(--text-muted)]">معاينة وتعديل الرسالة</span>
          <textarea
            rows={7}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className={`${inputCls} min-h-[150px] leading-relaxed`}
          />
        </label>
      </div>
    </BottomSheet>
  );
}
