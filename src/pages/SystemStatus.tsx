import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Database, HardDrive, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react';
import type { SystemInfo } from '../../shared/ipc';
import { api } from '../lib/api';
import { formatBytes, formatNumber } from '../lib/format';

const TABLE_LABELS: Record<string, string> = {
  users: 'المستخدمون',
  products: 'المنتجات',
  product_barcodes: 'الباركودات',
  credit_customers: 'عملاء الكريدي',
  credit_transactions: 'حركات الكريدي',
  sales: 'المبيعات',
  sale_items: 'أصناف المبيعات',
  sale_returns: 'المرتجعات',
  purchases: 'المشتريات',
  purchase_items: 'أصناف المشتريات',
  expenses: 'المصاريف',
  cash_sessions: 'جلسات الصندوق',
  cash_movements: 'حركات الصندوق',
  employees: 'العمال',
  shifts: 'الورديات',
  employee_payments: 'أجور العمال',
  settings: 'الإعدادات',
  counters: 'العدّادات',
  audit_log: 'سجل النشاط',
};

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-slate-100 py-2 last:border-0">
      <span className="text-slate-500">{k}</span>
      <span className="ltr text-left font-semibold">{v}</span>
    </div>
  );
}

export default function SystemStatus() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setInfo(await api('system:info'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const win7Ok = info && info.electron.startsWith('22.');

  return (
    <div className="mx-auto w-full max-w-6xl overflow-y-auto p-6">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">حالة النظام</h1>
          <p className="text-sm text-slate-500">Electron + قاعدة SQLite محلية — أوفلاين</p>
        </div>
        <button className="btn-ghost" onClick={load} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          تحديث
        </button>
      </header>

      {error && <div className="card mb-4 border-red-200 bg-red-50 p-4 text-red-700">{error}</div>}

      {info && (
        <>
          <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
            <Badge
              ok={!!win7Ok}
              icon={<ShieldCheck size={20} />}
              title="متوافق مع ويندوز 7"
              sub={`Electron ${info.electron} · Chromium ${info.chrome.split('.')[0]}`}
            />
            <Badge ok icon={<WifiOff size={20} />} title="أوفلاين 100%" sub="كل طلبات الشبكة محظورة" />
            <Badge
              ok={info.journalMode === 'wal'}
              icon={<Database size={20} />}
              title="قاعدة البيانات جاهزة"
              sub={`SQLite ${info.sqlite} · مخطط v${info.schemaVersion}`}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="card p-5">
              <h2 className="mb-3 flex items-center gap-2 font-bold">
                <Cpu size={18} className="text-brand-600" /> البيئة
              </h2>
              <Row k="إصدار التطبيق" v={info.appVersion + (info.isDev ? ' (تطوير)' : '')} />
              <Row k="Electron" v={info.electron} />
              <Row k="Chromium" v={info.chrome} />
              <Row k="Node.js" v={info.node} />
              <Row k="النظام" v={`${info.platform} ${info.osRelease}`} />
              <Row k="المعمارية" v={info.arch} />
            </section>

            <section className="card p-5">
              <h2 className="mb-3 flex items-center gap-2 font-bold">
                <HardDrive size={18} className="text-brand-600" /> الملف
              </h2>
              <Row k="المسار" v={<span className="block max-w-[22rem] truncate text-xs">{info.dbPath}</span>} />
              <Row k="الحجم" v={formatBytes(info.dbSizeBytes)} />
              <Row k="وضع السجل" v={info.journalMode.toUpperCase()} />
              <Row k="عدد الجداول" v={info.tables.length} />
              <Row k="عدد الفهارس" v={info.indexCount} />
            </section>
          </div>

          <section className="card mt-4 p-5">
            <h2 className="mb-3 flex items-center gap-2 font-bold">
              <Database size={18} className="text-brand-600" /> الجداول
            </h2>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
              {info.tables.map((t) => (
                <div key={t.name} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{TABLE_LABELS[t.name] ?? t.name}</div>
                    <div className="ltr text-right text-[11px] text-slate-400">{t.name}</div>
                  </div>
                  <span className="ltr text-sm font-bold text-brand-700">{formatNumber(t.rows)}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Badge({ ok, icon, title, sub }: { ok: boolean; icon: ReactNode; title: string; sub: string }) {
  return (
    <div className={`card flex items-center gap-4 p-4 ${ok ? '' : 'border-amber-300 bg-amber-50'}`}>
      <div
        className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg ${ok ? 'bg-brand-50 text-brand-600' : 'bg-amber-100 text-amber-700'}`}
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 font-bold">
          {title}
          {ok && <CheckCircle2 size={16} className="text-brand-500" />}
        </div>
        <div className="ltr truncate text-right text-xs text-slate-500">{sub}</div>
      </div>
    </div>
  );
}
