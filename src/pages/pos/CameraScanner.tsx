import { useEffect, useRef, useState } from 'react';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Modal } from '../../components/Modal';
import { Spinner } from '../../components/ui';

const FORMATS = [
  BarcodeFormat.AZTEC,
  BarcodeFormat.CODABAR,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.CODE_128,
  BarcodeFormat.DATA_MATRIX,
  BarcodeFormat.EAN_8,
  BarcodeFormat.EAN_13,
  BarcodeFormat.ITF,
  BarcodeFormat.PDF_417,
  BarcodeFormat.QR_CODE,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
];

type ExtendedTrackCapabilities = MediaTrackCapabilities & { zoom?: number; torch?: boolean };
type ExtendedTrackConstraints = MediaTrackConstraints & { advanced?: Array<MediaTrackConstraintSet & { zoom?: number; torch?: boolean; focusMode?: string }> };

/** Camera barcode reader. USB scanners use the keyboard-wedge path in scanner.ts. */
export function CameraScanner({ open, onClose, onCode }: { open: boolean; onClose: () => void; onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const zoomRef = useRef(1);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [maxZoom, setMaxZoom] = useState(4);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const cb = useRef(onCode);
  cb.current = onCode;

  useEffect(() => {
    if (!open) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    let cropTimer = 0;
    let autoZoomTimer = 0;
    let last = '';
    let lastAt = 0;
    let lastReadAt = Date.now();
    let contrast = false;
    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = 1280;
    cropCanvas.height = 720;
    const cropContext = cropCanvas.getContext('2d', { willReadFrequently: true });

    setError('');
    setReady(false);
    setZoom(1);
    setMaxZoom(4);
    setTorchAvailable(false);
    setTorchOn(false);
    zoomRef.current = 1;

    const accept = (code: string) => {
      const now = Date.now();
      lastReadAt = now;
      if (code === last && now - lastAt < 1600) return;
      last = code;
      lastAt = now;
      cb.current(code);
    };

    const start = async () => {
      try {
        const hints = new Map<DecodeHintType, unknown>([
          [DecodeHintType.POSSIBLE_FORMATS, FORMATS],
          [DecodeHintType.TRY_HARDER, true],
        ]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 140, delayBetweenScanSuccess: 180 });
        readerRef.current = reader;
        if (cancelled || !video.current) return;
        const constraints = {
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            advanced: [{ focusMode: 'continuous' }],
          },
        } as unknown as MediaStreamConstraints;
        const controls = await reader.decodeFromConstraints(constraints, video.current, (result) => {
          if (result) accept(result.getText());
        });
        stop = () => controls.stop();
        controlsRef.current = controls;
        if (cancelled) {
          stop();
          return;
        }
        const stream = video.current?.srcObject as MediaStream | null;
        const track = stream?.getVideoTracks()[0] ?? null;
        trackRef.current = track;
        if (track) {
          const capabilities = track.getCapabilities() as ExtendedTrackCapabilities;
          const supportedMax = Number(capabilities.zoom ?? 1);
          if (Number.isFinite(supportedMax) && supportedMax > 1) setMaxZoom(Math.max(4, Math.min(supportedMax, 5)));
          setTorchAvailable(Boolean(capabilities.torch));
        }
        setReady(true);

        // A second pass enlarges the center of the image and boosts contrast. This helps
        // small labels without replacing the normal full-frame decoder.
        cropTimer = window.setInterval(() => {
          const source = video.current;
          if (!source || source.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !cropContext || !source.videoWidth) return;
          const zoomFactor = Math.max(1, zoomRef.current);
          const sourceWidth = source.videoWidth * (0.78 / zoomFactor);
          const sourceHeight = source.videoHeight * (0.68 / zoomFactor);
          const sx = Math.max(0, (source.videoWidth - sourceWidth) / 2);
          const sy = Math.max(0, (source.videoHeight - sourceHeight) / 2);
          cropContext.save();
          cropContext.filter = contrast ? 'grayscale(1) contrast(1.7)' : 'none';
          cropContext.drawImage(source, sx, sy, sourceWidth, sourceHeight, 0, 0, cropCanvas.width, cropCanvas.height);
          cropContext.restore();
          contrast = !contrast;
          try {
            accept(reader.decodeFromCanvas(cropCanvas).getText());
          } catch {
            // A frame without a valid code is expected while the camera is moving.
          }
        }, 850);

        // Step the optical zoom slowly if the camera supports it and nothing has been read.
        autoZoomTimer = window.setInterval(() => {
          const currentTrack = trackRef.current;
          if (!currentTrack || Date.now() - lastReadAt < 4500) return;
          const capabilities = currentTrack.getCapabilities() as ExtendedTrackCapabilities;
          const opticalMax = Number(capabilities.zoom ?? 1);
          const limit = Math.max(4, Math.min(Number.isFinite(opticalMax) ? opticalMax : 1, 5));
          if (zoomRef.current >= limit - 0.1) return;
          const next = Math.min(limit, zoomRef.current + 0.35);
          if (opticalMax > 1) void currentTrack.applyConstraints({ advanced: [{ zoom: next }] } as ExtendedTrackConstraints).catch(() => undefined);
          zoomRef.current = next;
          setZoom(next);
          lastReadAt = Date.now();
        }, 4500);
      } catch (e) {
        if (cancelled) return;
        const message = e instanceof Error ? e.message : String(e);
        if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError')) {
          setError('اسمح للمتصفح باستخدام الكاميرا من رسالة الإذن أو إعدادات الموقع، ثم أعد فتح الماسح.');
        } else {
          setError('تعذّر تشغيل الكاميرا: ' + message);
        }
      }
    };
    void start();
    return () => {
      cancelled = true;
      window.clearInterval(cropTimer);
      window.clearInterval(autoZoomTimer);
      stop?.();
      controlsRef.current?.stop();
      controlsRef.current = null;
      trackRef.current?.stop();
      trackRef.current = null;
      readerRef.current = null;
    };
  }, [open]);

  const adjustZoom = async (step: number) => {
    const next = Math.max(1, Math.min(maxZoom, zoomRef.current + step));
    zoomRef.current = next;
    setZoom(next);
    const track = trackRef.current;
    if (track && maxZoom > 1) {
      try { await track.applyConstraints({ advanced: [{ zoom: next }] } as ExtendedTrackConstraints); } catch { /* crop enlargement remains available */ }
    }
  };

  const toggleTorch = async () => {
    const track = trackRef.current;
    if (!track || !torchAvailable) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] } as ExtendedTrackConstraints);
      setTorchOn(next);
    } catch {
      setError('هذا الجهاز لا يدعم تشغيل ضوء الكاميرا من المتصفح.');
    }
  };

  return (
    <Modal open={open} title="مسح الباركود بالكاميرا" onClose={onClose} width="max-w-xl">
      {error ? (
        <p className="text-sm text-red-600">{error}</p>
      ) : (
        <div className="relative overflow-hidden rounded-lg bg-black">
          <video ref={video} className="aspect-video w-full object-cover transition-transform duration-200" style={{ transform: `scale(${zoom})` }} muted playsInline />
          {!ready && (
            <div className="absolute inset-0 grid place-items-center text-white">
              <Spinner />
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-10 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />
          {ready && (
            <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2">
              <button type="button" className="rounded bg-black/70 px-3 py-2 text-sm text-white disabled:opacity-40" onClick={() => void adjustZoom(-0.35)} disabled={zoom <= 1}>−</button>
              <span className="rounded bg-black/70 px-3 py-2 text-xs text-white">تكبير {zoom.toFixed(1)}×</span>
              <button type="button" className="rounded bg-black/70 px-3 py-2 text-sm text-white" onClick={() => void adjustZoom(0.35)}>+</button>
              {torchAvailable && <button type="button" className="rounded bg-black/70 px-3 py-2 text-xs text-white" onClick={() => void toggleTorch()}>{torchOn ? 'إطفاء الضوء' : 'تشغيل الضوء'}</button>}
            </div>
          )}
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">قرّب الباركود داخل الإطار، حرّك المنتج ببطء، واستعمل التكبير أو الضوء عند الحاجة. كل قراءة تُضاف للسلة مباشرة.</p>
    </Modal>
  );
}
