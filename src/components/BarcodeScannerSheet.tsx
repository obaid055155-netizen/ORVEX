import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Flashlight, Keyboard, RefreshCw, ScanBarcode } from 'lucide-react';
import { BottomSheet, btnPrimary, btnSecondary, inputCls } from './UiPrimitives';

function playBeep(mute?: boolean): void {
  if (mute) return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ac = new AudioCtx();
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1280;
    gain.gain.value = 0.09;
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start();
    osc.stop(ac.currentTime + 0.09);
    setTimeout(() => {
      ac.close().catch(() => undefined);
    }, 200);
  } catch {
    // Ignore audio context blocks
  }
}

export function BarcodeScannerSheet({
  open,
  title = 'ماسح الباركود بالكاميرا',
  subtitle = 'وجّه الكاميرا نحو الباركود أو أدخل الرمز يدوياً',
  muteSound = false,
  onDetected,
  onClose,
}: {
  open: boolean;
  title?: string;
  subtitle?: string;
  muteSound?: boolean;
  onDetected: (code: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null);
  const rafRef = useRef<number | null>(null);
  const detectedOnceRef = useRef(false);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [engineLabel, setEngineLabel] = useState('');
  const [manualCode, setManualCode] = useState('');

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      zxingControlsRef.current?.stop();
    } catch {
      // Ignore stop error
    }
    zxingControlsRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const handleSuccess = useCallback(
    (code: string) => {
      const cleaned = code.trim();
      if (!cleaned || detectedOnceRef.current) return;
      detectedOnceRef.current = true;
      playBeep(muteSound);
      stopCamera();
      onDetected(cleaned);
      onClose();
    },
    [muteSound, onClose, onDetected, stopCamera],
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }
    detectedOnceRef.current = false;
    setCameraError('');
    setManualCode('');
    let active = true;

    const startScanner = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('المتصفح لا يدعم الوصول إلى الكاميرا في هذا الوضع. يمكنك إدخال الرمز يدوياً أدناه.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => undefined);

        // Check hardware torch capability
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
        setTorchSupported(Boolean(caps?.torch));

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => {
              detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
            };
          }
        ).BarcodeDetector;

        if (DetectorCtor) {
          setEngineLabel('محرك المسح السريع (BarcodeDetector)');
          const detector = new DetectorCtor({
            formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'upc_a', 'upc_e', 'itf'],
          });
          const tick = async () => {
            if (!active || !videoRef.current || detectedOnceRef.current) return;
            try {
              if (videoRef.current.readyState >= 2) {
                const results = await detector.detect(videoRef.current);
                if (results?.[0]?.rawValue) {
                  handleSuccess(results[0].rawValue);
                  return;
                }
              }
            } catch {
              // Continue scanning frames
            }
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        } else {
          setEngineLabel('محرك المسح المتوافق (ZXing)');
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          if (!active || detectedOnceRef.current) return;
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromVideoElement(video, (result) => {
            if (!active || detectedOnceRef.current) return;
            const txt = result?.getText?.();
            if (txt) {
              handleSuccess(txt);
            }
          });
          zxingControlsRef.current = controls as { stop: () => void };
        }
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : '';
        setCameraError(
          msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('permission')
            ? 'تم رفض صلاحية الكاميرا. اسمح بالوصول من إعدادات المتصفح أو أدخل الباركود يدوياً.'
            : 'تعذر فتح الكاميرا على هذا الجهاز. أدخل الباركود أو الرمز يدوياً أدناه.',
        );
      }
    };

    startScanner();
    return () => {
      active = false;
      stopCamera();
    };
  }, [open, facingMode, handleSuccess, stopCamera]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      // Ignore unsupported torch constraint at runtime
    }
  };

  return (
    <BottomSheet open={open} title={title} subtitle={subtitle} onClose={onClose}>
      <div className="space-y-3">
        <div className="relative rounded-[var(--r-control)] overflow-hidden border border-[var(--border-strong)] bg-[var(--camera-bg)] aspect-[4/3] flex items-center justify-center">
          <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
          {/* Aim Reticle */}
          {!cameraError && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-[74%] h-[42%] rounded-[var(--r-tile)] border-2 border-[var(--primary)] shadow-[var(--shadow-card)] relative">
                <div className="absolute inset-x-3 top-1/2 h-[2px] bg-[var(--error-solid)]/80" />
              </div>
            </div>
          )}

          {cameraError && (
            <div className="absolute inset-0 bg-[var(--camera-bg)]/90 p-5 flex flex-col items-center justify-center text-center gap-2">
              <Camera className="w-8 h-8 text-[var(--warning)]" />
              <p className="text-xs text-[var(--on-primary)] leading-relaxed">{cameraError}</p>
            </div>
          )}
        </div>

        {/* Camera Controls */}
        <div className="flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
            className={`${btnSecondary} flex-1 text-[13px] font-bold`}
          >
            <RefreshCw className="w-4 h-4 text-[var(--pri)]" />
            <span>تبديل الكاميرا</span>
          </button>
          <button
            type="button"
            disabled={!torchSupported}
            onClick={toggleTorch}
            className={`${btnSecondary} flex-1 text-[13px] font-bold ${torchOn ? 'border-[var(--warning)] text-[var(--warning)]' : ''}`}
          >
            <Flashlight className="w-4 h-4" />
            <span>{torchOn ? 'إطفاء الفلاش' : 'الفلاش'}</span>
          </button>
        </div>

        {engineLabel && (
          <div className="text-[12.5px] font-medium text-center text-[var(--text-muted)]">{engineLabel}</div>
        )}

        {/* Manual Entry Fallback */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!manualCode.trim()) return;
            handleSuccess(manualCode);
          }}
          className="pt-2 border-t border-[var(--border)] space-y-2"
        >
          <label className="text-[13px] font-semibold text-[var(--text-muted)] flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5 text-[var(--brand)]" />
            <span>إدخال يدوي أو قارئ لاسلكي</span>
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              dir="ltr"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="6281000000001"
              className={`${inputCls} flex-1`}
            />
            <button type="submit" disabled={!manualCode.trim()} className={btnPrimary}>
              <ScanBarcode className="w-4 h-4" />
              <span>تطبيق</span>
            </button>
          </div>
        </form>
      </div>
    </BottomSheet>
  );
}
