// Camera scanner (QR pairing code, product barcodes) inside the WebView. Capacitor asks for the camera permission.
import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { X } from 'lucide-react';
import { requestDevicePermission } from '../nativePermissions';

export function CameraScanner({ onCode, onClose, title }: { onCode: (code: string) => void; onClose: () => void; title: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let controls: IScannerControls | null = null;
    let done = false;
    const start = async () => {
      try {
        const granted = await requestDevicePermission('camera');
        if (done) return;
        if (!granted) {
          setErr('لم يُسمح باستعمال الكاميرا. وافق على رسالة الإذن أو فعّل الكاميرا من إعدادات التطبيق.');
          return;
        }
        const target = video.current;
        if (!target) return;
        const reader = new BrowserMultiFormatReader();
        controls = await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, target, (res) => {
          if (res && !done) {
            done = true;
            controls?.stop();
            navigator.vibrate?.(60);
            onCode(res.getText());
          }
        });
        if (done) controls.stop();
      } catch {
        if (!done) setErr('تعذّر فتح الكاميرا. وافق على رسالة الإذن، أو فعّل الكاميرا من إعدادات التطبيق.');
      }
    };
    void start();
    return () => {
      done = true;
      controls?.stop();
    };
  }, [onCode]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black">
      <div className="safe-top flex items-center justify-between p-4 text-white">
        <b>{title}</b>
        <button className="clay-bubble h-10 w-10 rounded-2xl bg-white/15" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <div className="relative flex-1">
        <video ref={video} className="h-full w-full object-cover" muted playsInline />
        <div className="pointer-events-none absolute inset-x-10 top-1/2 h-40 -translate-y-1/2 rounded-3xl border-4 border-white/80" />
      </div>
      {err && <div className="m-4 rounded-2xl bg-clay-coral p-3 text-sm text-red-900">{err}</div>}
    </div>
  );
}
