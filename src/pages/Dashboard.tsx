import { Link } from 'react-router-dom';
import { AlertTriangle, Banknote, CalendarClock, HandCoins, PackageX, RefreshCw, ShoppingCart, TrendingUp, Wallet } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { useAuth } from '../auth/AuthContext';
import { PageHeader, Splash, StatCard, ErrorBox } from '../components/ui';
import { isoDate } from '../../shared/text';

const METHOD: Record<string, string> = { cash: 'نقدي', credit: 'كريدي', mixed: 'مختلط' };

export function Dashboard() {
  const { money, amount } = useShop();
  const { can, user } = useAuth();
  const { data: d, loading, error, reload } = useAsync(() => api('reports:dashboard'), []);

  if (!d) return loading ? <Splash /> : <div className="p-6"><ErrorBox text={error} /></div>;
  // always 7 slots, missing days = 0
  const byDay = new Map(d.last7.map((x) => [x.day, x]));
  const days = Array.from({ length: 7 }, (_, i) => {
    const dt = new Date();
    dt.setDate(dt.getDate() - 6 + i);
    const key = isoDate(dt);
    return byDay.get(key) ?? { day: key, salesCount: 0, total: 0, profit: null };
  });
  const max = Math.max(1, ...days.map((x) => x.total));
  const diff = d.yesterdayTotal > 0 ? Math.round(((d.todayTotal - d.yesterdayTotal) / d.yesterdayTotal) * 100) : null;

  return (
    <div className="h-full overflow-y-auto p-5">
      <PageHeader
        title={`مرحباً ${user?.fullName ?? ''}`}
        sub={can('reports.view') ? 'ملخص نشاط المحل' : 'ملخص مبيعاتك'}
        actions={
          <>
            <button className="btn btn-ghost" onClick={reload}>
              <RefreshCw size={16} /> تحديث
            </button>
            {can('sell') && (
              <Link to="/pos" className="btn btn-primary">
                <ShoppingCart size={16} /> بيع جديد
              </Link>
            )}
          </>
        }
      />
      <ErrorBox text={error} />

      <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="مبيعات اليوم"
          value={<span className="num">{money(d.todayTotal)}</span>}
          sub={`${d.todayCount} عملية${diff != null ? ` · ${diff >= 0 ? '+' : ''}${diff}% عن أمس` : ''}`}
          tone="brand"
          icon={<ShoppingCart size={20} />}
        />
        {d.todayProfit != null && <StatCard label="ربح اليوم" value={<span className="num">{money(d.todayProfit)}</span>} tone="green" icon={<TrendingUp size={20} />} />}
        {d.cashExpected != null && <StatCard label="في الصندوق (متوقع)" value={<span className="num">{money(d.cashExpected)}</span>} tone="blue" icon={<Banknote size={20} />} />}
        {d.totalDebts != null && <StatCard label="ديون الزبائن" value={<span className="num">{money(d.totalDebts)}</span>} tone="amber" icon={<HandCoins size={20} />} />}
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Link to="/inventory?f=low" className="card flex items-center gap-4 p-4 transition hover:-translate-y-0.5">
          <span className="clay-bubble h-12 w-12 bg-clay-butter text-amber-700">
            <AlertTriangle size={22} />
          </span>
          <div>
            <div className="text-lg font-bold">{d.lowStock}</div>
            <div className="text-xs text-slate-500">مخزون منخفض</div>
          </div>
        </Link>
        <Link to="/inventory?f=out" className="card flex items-center gap-4 p-4 transition hover:-translate-y-0.5">
          <span className="clay-bubble h-12 w-12 bg-clay-coral text-red-700">
            <PackageX size={22} />
          </span>
          <div>
            <div className="text-lg font-bold">{d.outOfStock}</div>
            <div className="text-xs text-slate-500">نافد</div>
          </div>
        </Link>
        <Link to="/inventory?f=expiring" className="card flex items-center gap-4 p-4 transition hover:-translate-y-0.5">
          <span className="clay-bubble h-12 w-12 bg-clay-peach text-orange-700">
            <CalendarClock size={22} />
          </span>
          <div>
            <div className="text-lg font-bold">{d.expiring}</div>
            <div className="text-xs text-slate-500">صلاحية قريبة / منتهية</div>
          </div>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <section className="card p-5 xl:col-span-3">
          <h2 className="mb-4 font-bold">آخر 7 أيام</h2>
          <div className="flex h-56 items-end gap-3" dir="ltr">
            {days.map((x) => (
              <div key={x.day} className="flex flex-1 flex-col items-center gap-1">
                <div className="num text-[11px] font-semibold text-slate-600">{x.total ? amount(x.total) : ''}</div>
                <div
                  className={x.total ? 'clay-bar w-full max-w-[56px] rounded-2xl' : 'clay-inset w-full max-w-[56px] rounded-2xl'}
                  style={{ height: `${Math.max(3, (x.total / max) * 170)}px` }}
                  title={`${x.salesCount} عملية`}
                />
                <div className="num text-[11px] text-slate-500">{x.day.slice(5)}</div>
              </div>
            ))}
          </div>
        </section>
        <section className="card p-5 xl:col-span-2">
          <h2 className="mb-3 flex items-center gap-2 font-bold">
            <Wallet size={16} /> آخر المبيعات
          </h2>
          {d.recentSales.length === 0 && <p className="py-10 text-center text-sm text-slate-400">لا مبيعات بعد</p>}
          <ul className="divide-y divide-slate-100">
            {d.recentSales.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <div>
                  <span className="num font-semibold">#{s.receiptNo}</span>
                  <span className="mx-2 text-xs text-slate-400">{s.createdAt.slice(11, 16)}</span>
                  <span className="badge bg-slate-100 text-slate-600">{METHOD[s.paymentMethod]}</span>
                  {s.customerName && <span className="mr-1 text-xs text-slate-500">{s.customerName}</span>}
                </div>
                <span className="num font-bold">{money(s.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
