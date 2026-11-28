// Barcode scanning: Google Code Scanner (auto zoom) first on Android, then
// ML Kit with an in-app camera. Browsers use BarcodeDetector + its WASM polyfill.
import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { BarcodeFormat, BarcodeScanner, LensFacing, Resolution } from '@capacitor-mlkit/barcode-scanning';
import { X } from 'lucide-react';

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
];

type DetectedCode = { rawValue?: string };
type BrowserDetector = { detect(source: HTMLVideoElement): Promise<DetectedCode[]> };
type BrowserDetectorConstructor = new (options?: { formats?: string[] }) => BrowserDetector;

export function CameraScanner({ onCode, onClose, title }: { onCode: (code: string) => void; onClose: () => void; title: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let done = false;
    let raf = 0;
    let stream: MediaStream | null = null;
    let barcodeListener: { remove(): Promise<void> } | null = null;
    let errorListener: { remove(): Promise<void> } | null = null;
    const finish = (value: string) => {
      if (done || !value) return;
      done = true;
      navigator.vibrate?.(60);
      onCode(value);
    };

    const scanWithMlKit = async () => {
      const { camera } = await BarcodeScanner.checkPermissions();
      const status = camera === 'granted' ? camera : (await BarcodeScanner.requestPermissions()).camera;
      if (status !== 'granted') throw new Error('لم تسمح باستعمال الكاميرا. وافق على رسالة الإذن أو فعّل الكاميرا من إعدادات التطبيق.');

      document.body.classList.add('barcode-scanner-active');
      barcodeListener = await BarcodeScanner.addListener('barcodesScanned', ({ barcodes }) => {
        const value = barcodes.find((item) => item.rawValue)?.rawValue;
        if (value) finish(value);
      });
      errorListener = await BarcodeScanner.addListener('scanError', ({ message }) => {
        if (!done) setErr(message || 'تعذّر تشغيل ماسح ML Kit.');
      });
      await BarcodeScanner.startScan({
        formats: FORMATS,
        lensFacing: LensFacing.Back,
        resolution: Resolution['1920x1080'],
      });
    };

    const scanWithBrowser = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('المتصفح لا يتيح الكاميرا. افتح الرابط عبر HTTPS أو استعمل Chrome حديثاً.');
      const Detector = (window as unknown as { BarcodeDetector?: BrowserDetectorConstructor }).BarcodeDetector;
      if (!Detector) throw new Error('ماسح الباركود غير مدعوم في هذا المتصفح. حدّث Chrome ثم أعد المحاولة.');
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      const target = video.current;
      if (!target) return;
      target.srcObject = stream;
      await target.play();
      const detector = new Detector({ formats: ['code_39', 'code_93', 'code_128', 'ean_8', 'ean_13', 'itf', 'qr_code', 'upc_a', 'upc_e', 'data_matrix'] });
      let lastScan = 0;
      const frame = async (time: number) => {
        if (done || !target) return;
        if (time - lastScan > 120) {
          lastScan = time;
          try {
            const values = await detector.detect(target);
            const value = values.find((item) => item.rawValue)?.rawValue;
            if (value) finish(value);
          } catch {
            // Camera frames can be temporarily unreadable while autofocus is settling.
          }
        }
        if (!done) raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      const track = stream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.() as MediaTrackCapabilities & { focusMode?: string[] };
      if (caps?.focusMode?.includes('continuous')) {
        void track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined);
      }
    };

    const start = async () => {
      try {
        if (Capacitor.isNativePlatform()) {
          try {
            const supported = await BarcodeScanner.isSupported();
            if (!supported.supported) throw new Error('Google Code Scanner غير متاح على هذا الهاتف.');
            const { barcodes } = await BarcodeScanner.scan({ formats: FORMATS, autoZoom: true });
            const value = barcodes.find((item) => item.rawValue)?.rawValue;
            if (value) return finish(value);
            onClose();
            return;
          } catch (nativeError) {
            if (done) return;
            // Fall through to the ML Kit camera view if Play Services scanner is unavailable.
            try {
              await scanWithMlKit();
            } catch (mlKitError) {
              throw new Error(mlKitError instanceof Error ? mlKitError.message : String(nativeError));
            }
            return;
          }
          if (!done) await scanWithMlKit();
        } else {
          await scanWithBrowser();
        }
      } catch (e) {
        if (!done) setErr(e instanceof Error ? e.message : 'تعذّر تشغيل الكاميرا أو الماسح.');
      }
    };

    void start();
    return () => {
      done = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((track) => track.stop());
      void barcodeListener?.remove();
      void errorListener?.remove();
      document.body.classList.remove('barcode-scanner-active');
      void BarcodeScanner.stopScan().catch(() => undefined);
    };
  }, [onCode]);

  return (
    <div className="barcode-scanner-overlay fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="safe-top flex items-center justify-between p-4">
        <div><b>{title}</b><p className="mt-1 text-xs text-white/75">قرّب الكود من الكاميرا، ويمكن مسحه مائلاً أو مقلوباً</p></div>
        <button className="grid h-10 w-10 place-items-center rounded-2xl bg-white/15" onClick={onClose} aria-label="إغلاق ماسح الباركود"><X size={20} /></button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} className="h-full w-full object-cover" muted playsInline />
        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-40 -translate-y-1/2 rounded-3xl border-4 border-white/80 shadow-[0_0_0_999px_rgba(0,0,0,.18)]" />
        {err && <div className="absolute inset-x-4 bottom-4 rounded-2xl bg-white p-4 text-sm font-bold text-red-800">{err}</div>}
      </div>
    </div>
  );
}
