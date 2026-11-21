import { useEffect, useRef, useState } from 'react';
import { Modal } from '../../components/Modal';
import { Spinner } from '../../components/ui';

/** Camera barcode reader (ZXing, loaded only when opened). USB scanners need nothing: they type. */
export function CameraScanner({ open, onClose, onCode }: { open: boolean; onClose: () => void; onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const cb = useRef(onCode);
  cb.current = onCode;

  useEffect(() => {
    if (!open) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    let last = '';
    let lastAt = 0;
    setError('');
    setReady(false);
    (async () => {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (cancelled || !video.current) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromVideoDevice(undefined, video.current, (result) => {
          if (!result) return;
          const code = result.getText();
          const now = Date.now();
          if (code === last && now - lastAt < 2000) return; // same code held in front of the camera
          last = code;
          lastAt = now;
          cb.current(code);
        });
        stop = () => controls.stop();
        if (cancelled) stop();
        else setReady(true);
      } catch (e) {
        setError('تعذّر تشغيل الكاميرا: ' + (e instanceof Error ? e.message : String(e)));
      }
    })();
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [open]);

  return (
    <Modal open={open} title="مسح الباركود بالكاميرا" onClose={onClose} width="max-w-xl">
      {error ? (
        <p className="text-sm text-red-600">{error}</p>
      ) : (
        <div className="relative overflow-hidden rounded-lg bg-black">
          <video ref={video} className="aspect-video w-full object-cover" muted playsInline />
          {!ready && (
            <div className="absolute inset-0 grid place-items-center text-white">
              <Spinner />
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-10 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">ضع الباركود أمام الكاميرا. كل قراءة تُضاف للسلة مباشرة.</p>
    </Modal>
  );
}
