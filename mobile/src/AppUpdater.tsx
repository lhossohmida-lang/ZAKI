import { useEffect, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Download, RefreshCw, X } from 'lucide-react';

type ReleaseAsset = { name: string; browser_download_url: string };
type Release = { assets?: ReleaseAsset[] };
type MobileUpdate = { version: string; url: string };
interface AppUpdaterPlugin {
  installApkFromUrl(options: { url: string }): Promise<{ needsPermission?: boolean; started?: boolean }>;
}

const updater = registerPlugin<AppUpdaterPlugin>('AppUpdater');
const KIND = import.meta.env.MODE === 'worker' ? 'Worker' : 'Manager';
const CURRENT_VERSION = KIND === 'Worker' ? '0.2.6' : '0.2.7';
const RELEASES_API = 'https://api.github.com/repos/lhossohmida-lang/ZAKI/releases/latest';

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] || 0) - (right[i] || 0);
    if (difference) return difference;
  }
  return 0;
}

async function findUpdate(): Promise<MobileUpdate | null> {
  const response = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
  if (!response.ok) throw new Error(`GitHub ${response.status}`);
  const release = await response.json() as Release;
  const prefix = `ShopPOS-${KIND}-Android-`;
  const asset = release.assets?.find((item) => item.name.startsWith(prefix) && item.name.endsWith('.apk'));
  const version = asset?.name.slice(prefix.length, -4) ?? '';
  if (!asset || !/^\d+\.\d+\.\d+$/.test(version) || compareVersions(version, CURRENT_VERSION) <= 0) return null;
  if (!asset.browser_download_url.startsWith('https://github.com/lhossohmida-lang/ZAKI/releases/download/')) return null;
  return { version, url: asset.browser_download_url };
}

export default function AppUpdaterNotice() {
  const [update, setUpdate] = useState<MobileUpdate | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android' || import.meta.env.MODE === 'customer') return;
    let active = true;
    let timer: number | undefined;
    const check = async () => {
      try {
        const found = await findUpdate();
        if (active) setUpdate(found);
      } catch {
        // Offline or rate-limited checks are retried later without interrupting work.
      }
    };
    timer = window.setTimeout(() => void check(), 8000);
    const interval = window.setInterval(() => void check(), 6 * 60 * 60 * 1000);
    return () => {
      active = false;
      if (timer != null) window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, []);

  const install = async () => {
    if (!update || busy) return;
    setBusy(true);
    setStatus('جارٍ تنزيل التحديث…');
    try {
      const result = await updater.installApkFromUrl({ url: update.url });
      setStatus(result.needsPermission
        ? 'اسمح لهذا التطبيق بتثبيت التطبيقات من إعدادات Android، ثم اضغط «تثبيت الآن» مرة أخرى.'
        : 'أكد تثبيت التحديث في نافذة Android.');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'تعذّر تنزيل التحديث. أعد المحاولة عند توفر الإنترنت.');
    } finally {
      setBusy(false);
    }
  };

  if (!update) return null;
  return (
    <aside className="fixed inset-x-3 top-3 z-[100] mx-auto max-w-lg rounded-2xl bg-slate-900 p-4 text-white shadow-2xl" dir="rtl" role="status">
      <div className="flex items-start gap-3">
        <RefreshCw className="mt-1 shrink-0 text-emerald-300" size={19} />
        <div className="min-w-0 flex-1">
          <b>تحديث جديد لتطبيق {KIND === 'Worker' ? 'العامل' : 'المدير'} · {update.version}</b>
          <p className="mt-1 text-xs text-white/75">{status || 'اضغط لتثبيت النسخة الجديدة. سيطلب Android تأكيد التثبيت.'}</p>
          <button className="mt-3 inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-3 py-2 text-sm font-bold text-slate-900 disabled:opacity-50" onClick={() => void install()} disabled={busy}>
            <Download size={15} /> {busy ? 'جارٍ التنزيل…' : 'تثبيت الآن'}
          </button>
        </div>
        <button className="rounded-lg p-1 text-white/60 hover:bg-white/10 hover:text-white" onClick={() => setUpdate(null)} aria-label="إخفاء إشعار التحديث"><X size={17} /></button>
      </div>
    </aside>
  );
}
