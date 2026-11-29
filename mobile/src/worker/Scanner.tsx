import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { BarcodeFormat, BarcodeScanner, LensFacing, Resolution } from '@capacitor-mlkit/barcode-scanning';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat as ZxingFormat, DecodeHintType } from '@zxing/library';
import { Flashlight, FlashlightOff, Minus, Plus, X } from 'lucide-react';

const FORMATS = [
  BarcodeFormat.Code39,
  BarcodeFormat.Code93,
  BarcodeFormat.Code128,
  BarcodeFormat.Ean8,
  BarcodeFormat.Ean13,
  BarcodeFormat.Itf,
  BarcodeFormat.QrCode,
  BarcodeFormat.UpcA,
  BarcodeFormat.UpcE,
  BarcodeFormat.DataMatrix,
  BarcodeFormat.Pdf417,
  BarcodeFormat.Aztec,
  BarcodeFormat.Codabar,
];

const ZXING_FORMATS = [
  ZxingFormat.AZTEC,
  ZxingFormat.CODABAR,
  ZxingFormat.CODE_39,
  ZxingFormat.CODE_93,
  ZxingFormat.CODE_128,
  ZxingFormat.DATA_MATRIX,
  ZxingFormat.EAN_8,
  ZxingFormat.EAN_13,
  ZxingFormat.ITF,
  ZxingFormat.PDF_417,
  ZxingFormat.QR_CODE,
  ZxingFormat.UPC_A,
  ZxingFormat.UPC_E,
];

type ExtendedTrackCapabilities = MediaTrackCapabilities & { zoom?: number; torch?: boolean };
type ExtendedTrackConstraints = MediaTrackConstraints & { advanced?: Array<MediaTrackConstraintSet & { zoom?: number; torch?: boolean; focusMode?: string }> };

export function CameraScanner({ onCode, onClose, title }: { onCode: (code: string) => void; onClose: () => void; title: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const codeCallback = useRef(onCode);
  const closeCallback = useRef(onClose);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const nativeCameraRef = useRef(false);
  const zoomRef = useRef(1);
  const maxZoomRef = useRef(4);
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  codeCallback.current = onCode;
  closeCallback.current = onClose;

  const finish = useCallback((value: string) => {
    if (!value) return;
    navigator.vibrate?.(60);
    codeCallback.current(value);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let done = false;
    let barcodeListener: { remove(): Promise<void> } | null = null;
    let errorListener: { remove(): Promise<void> } | null = null;
    let cropTimer = 0;
    let autoZoomTimer = 0;
    let lastCode = '';
    let lastCodeAt = 0;
    let lastReadAt = Date.now();
    let useContrast = false;
    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = 1280;
    cropCanvas.height = 720;
    const cropContext = cropCanvas.getContext('2d', { willReadFrequently: true });

    setErr('');
    setReady(false);
    setZoom(1);
    setTorchAvailable(false);
    setTorchOn(false);
    zoomRef.current = 1;
    maxZoomRef.current = 4;

    const accept = (value: string) => {
      const now = Date.now();
      lastReadAt = now;
      if (value === lastCode && now - lastCodeAt < 1600) return;
      lastCode = value;
      lastCodeAt = now;
      finish(value);
    };

    const startBrowser = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('هذا المتصفح لا يتيح الكاميرا. افتح الموقع عبر HTTPS أو حدّث المتصفح.');
      const target = video.current;
      if (!target) throw new Error('تعذّر تجهيز نافذة الكاميرا. أغلق الماسح ثم أعد فتحه.');
      const hints = new Map<DecodeHintType, unknown>([
        [DecodeHintType.POSSIBLE_FORMATS, ZXING_FORMATS],
        [DecodeHintType.TRY_HARDER, true],
      ]);
      const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 140, delayBetweenScanSuccess: 180 });
      readerRef.current = reader;
      const controls = await reader.decodeFromConstraints({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          advanced: [{ focusMode: 'continuous' }],
        } as unknown as MediaTrackConstraints,
      }, target, (result) => {
        if (result && !done) accept(result.getText());
      });
      controlsRef.current = controls;
      if (cancelled) {
        controls.stop();
        return;
      }
      const stream = target.srcObject as MediaStream | null;
      const track = stream?.getVideoTracks()[0] ?? null;
      trackRef.current = track;
      const caps = track?.getCapabilities() as ExtendedTrackCapabilities | undefined;
      setTorchAvailable(Boolean(caps?.torch));
      setReady(true);

      // Enlarge the center and alternate normal and high-contrast frames for small labels.
      cropTimer = window.setInterval(() => {
        if (!target.videoWidth || target.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !cropContext) return;
        const cropWidth = target.videoWidth * (0.78 / Math.max(1, zoomRef.current));
        const cropHeight = target.videoHeight * (0.68 / Math.max(1, zoomRef.current));
        const sx = Math.max(0, (target.videoWidth - cropWidth) / 2);
        const sy = Math.max(0, (target.videoHeight - cropHeight) / 2);
        cropContext.save();
        cropContext.filter = useContrast ? 'grayscale(1) contrast(1.7)' : 'none';
        cropContext.imageSmoothingEnabled = false;
        cropContext.drawImage(target, sx, sy, cropWidth, cropHeight, 0, 0, cropCanvas.width, cropCanvas.height);
        cropContext.restore();
        useContrast = !useContrast;
        try { if (!done) accept(reader.decodeFromCanvas(cropCanvas).getText()); } catch { /* no code in this frame */ }
      }, 850);

      autoZoomTimer = window.setInterval(() => {
        if (done || Date.now() - lastReadAt < 4500) return;
        const capabilities = track?.getCapabilities() as ExtendedTrackCapabilities | undefined;
        const opticalMax = Number(capabilities?.zoom ?? 1);
        const limit = Math.max(4, Math.min(Number.isFinite(opticalMax) ? opticalMax : 1, 6));
        if (zoomRef.current >= limit) return;
        const next = Math.min(limit, zoomRef.current + 0.35);
        zoomRef.current = next;
        maxZoomRef.current = limit;
        setZoom(next);
        if (track && opticalMax > 1) void track.applyConstraints({ advanced: [{ zoom: next }] } as ExtendedTrackConstraints).catch(() => undefined);
        lastReadAt = Date.now();
      }, 4500);
    };

    const startMlKitCamera = async () => {
      const { camera } = await BarcodeScanner.checkPermissions();
      const status = camera === 'granted' ? camera : (await BarcodeScanner.requestPermissions()).camera;
      if (status !== 'granted') throw new Error('لم تسمح باستعمال الكاميرا. وافق على رسالة الإذن أو فعّل الكاميرا من إعدادات التطبيق.');

      document.body.classList.add('barcode-scanner-active');
      nativeCameraRef.current = true;
      barcodeListener = await BarcodeScanner.addListener('barcodesScanned', ({ barcodes }) => {
        const value = barcodes.find((item) => item.rawValue)?.rawValue;
        if (value && !done) accept(value);
      });
      errorListener = await BarcodeScanner.addListener('scanError', ({ message }) => {
        if (!done) setErr(message || 'تعذّر تشغيل ماسح ML Kit.');
      });
      try {
        await BarcodeScanner.startScan({
          formats: FORMATS,
          lensFacing: LensFacing.Back,
          resolution: Resolution['1920x1080'],
        });
      } catch (error) {
        document.body.classList.remove('barcode-scanner-active');
        nativeCameraRef.current = false;
        await barcodeListener?.remove();
        await errorListener?.remove();
        barcodeListener = null;
        errorListener = null;
        throw error;
      }
      if (cancelled) return;
      setReady(true);
      try {
        const max = (await BarcodeScanner.getMaxZoomRatio()).zoomRatio;
        maxZoomRef.current = Math.max(4, Math.min(max, 8));
        const current = (await BarcodeScanner.getZoomRatio()).zoomRatio;
        zoomRef.current = current;
        setZoom(current);
      } catch { /* zoom controls can be unsupported by some camera hardware */ }
      try { setTorchAvailable((await BarcodeScanner.isTorchAvailable()).available); } catch { setTorchAvailable(false); }

      // The built-in Google scanner has autoZoom. This gradual fallback helps on devices
      // where Play Services is unavailable and the ML Kit camera is used instead.
      autoZoomTimer = window.setInterval(() => {
        if (done || Date.now() - lastReadAt < 4500 || zoomRef.current >= maxZoomRef.current) return;
        const next = Math.min(maxZoomRef.current, zoomRef.current + 0.35);
        zoomRef.current = next;
        setZoom(next);
        void BarcodeScanner.setZoomRatio({ zoomRatio: next }).catch(() => undefined);
        lastReadAt = Date.now();
      }, 4500);
    };

    const start = async () => {
      try {
        if (Capacitor.isNativePlatform()) {
          try {
            const module = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
            if (module.available) {
              const { barcodes } = await BarcodeScanner.scan({ formats: FORMATS, autoZoom: true });
              if (cancelled) return;
              const value = barcodes.find((item) => item.rawValue)?.rawValue;
              if (value) return accept(value);
              closeCallback.current();
              return;
            }
          } catch {
            // If the ready-made Google scanner isn't installed/available, use the ML Kit camera.
          }
          if (!cancelled && !done) await startMlKitCamera();
        } else {
          await startBrowser();
        }
      } catch (e) {
        if (cancelled || done) return;
        if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError')) {
          setErr('لم تسمح باستعمال الكاميرا. وافق على رسالة المتصفح أو فعّل الكاميرا من إعدادات الموقع.');
        } else {
          setErr(e instanceof Error ? e.message : 'تعذّر تشغيل الكاميرا أو الماسح.');
        }
      }
    };

    void start();
    return () => {
      cancelled = true;
      done = true;
      window.clearInterval(cropTimer);
      window.clearInterval(autoZoomTimer);
      void barcodeListener?.remove();
      void errorListener?.remove();
      document.body.classList.remove('barcode-scanner-active');
      void BarcodeScanner.stopScan().catch(() => undefined);
      controlsRef.current?.stop();
      controlsRef.current = null;
      readerRef.current = null;
      trackRef.current?.stop();
      trackRef.current = null;
      nativeCameraRef.current = false;
    };
  }, [finish]);

  const adjustZoom = async (step: number) => {
    const next = Math.max(1, Math.min(maxZoomRef.current, zoomRef.current + step));
    zoomRef.current = next;
    setZoom(next);
    if (nativeCameraRef.current) {
      try { await BarcodeScanner.setZoomRatio({ zoomRatio: next }); } catch { /* crop zoom remains available on web */ }
      return;
    }
    const track = trackRef.current;
    const caps = track?.getCapabilities() as ExtendedTrackCapabilities | undefined;
    if (track && Number(caps?.zoom ?? 1) > 1) {
      try { await track.applyConstraints({ advanced: [{ zoom: next }] } as ExtendedTrackConstraints); } catch { /* the decoder also zooms by enlarging a center crop */ }
    }
  };

  const toggleTorch = async () => {
    const next = !torchOn;
    try {
      if (nativeCameraRef.current) {
        await BarcodeScanner.toggleTorch();
      } else {
        const track = trackRef.current;
        if (!track) return;
        await track.applyConstraints({ advanced: [{ torch: next }] } as ExtendedTrackConstraints);
      }
      setTorchOn(next);
    } catch {
      setErr('تعذّر تشغيل ضوء الكاميرا على هذا الجهاز.');
    }
  };

  const openCameraSettings = () => {
    if (Capacitor.isNativePlatform()) void BarcodeScanner.openSettings().catch(() => undefined);
  };

  return (
    <div className="barcode-scanner-overlay fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="safe-top flex items-center justify-between gap-3 p-4">
        <div><b>{title}</b><p className="mt-1 text-xs text-white/75">حرّك المنتج ببطء؛ يدعم القراءة المائلة والمقلوبة والتكبير</p></div>
        <button className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-white/15" onClick={() => closeCallback.current()} aria-label="إغلاق ماسح الباركود"><X size={20} /></button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} className="h-full w-full object-cover transition-transform duration-200" style={{ transform: nativeCameraRef.current ? undefined : `scale(${zoom})` }} muted playsInline />
        <div className="pointer-events-none absolute inset-x-5 top-1/2 h-40 -translate-y-1/2 rounded-3xl border-4 border-white/80 shadow-[0_0_0_999px_rgba(0,0,0,.18)]" />
        {ready && <div className="absolute inset-x-4 bottom-5 flex items-center justify-center gap-3">
          <button className="grid h-12 w-12 place-items-center rounded-full bg-black/70" onClick={() => void adjustZoom(-0.5)} disabled={zoom <= 1} aria-label="تصغير"><Minus /></button>
          <span className="min-w-16 rounded-full bg-black/70 px-3 py-2 text-center text-sm">{zoom.toFixed(1)}×</span>
          <button className="grid h-12 w-12 place-items-center rounded-full bg-black/70" onClick={() => void adjustZoom(0.5)} aria-label="تكبير"><Plus /></button>
          {torchAvailable && <button className="grid h-12 w-12 place-items-center rounded-full bg-black/70" onClick={() => void toggleTorch()} aria-label={torchOn ? 'إطفاء الضوء' : 'تشغيل الضوء'}>{torchOn ? <FlashlightOff /> : <Flashlight />}</button>}
        </div>}
        {err && <div className="absolute inset-x-4 bottom-4 rounded-2xl bg-white p-4 text-sm font-bold text-red-800">
          {err}
          {(err.includes('لم تسمح') || err.includes('إذن')) && (Capacitor.isNativePlatform()
            ? <button className="mt-2 block rounded-lg bg-red-800 px-3 py-2 text-white" onClick={openCameraSettings}>فتح إعدادات الكاميرا</button>
            : <span className="mt-2 block font-normal">افتح إعدادات الموقع من رمز الإعدادات بجانب عنوان الصفحة واسمح بالكاميرا.</span>)}
        </div>}
      </div>
    </div>
  );
}
