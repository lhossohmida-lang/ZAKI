import { LogOut, RefreshCw } from 'lucide-react';
import { useData } from '../data';
import { ErrorBox, Header, Spinner, Stat } from '../ui';
import FactoryReset from './FactoryReset';

export default function Home({ onLogout, go }: { onLogout: () => void; go: (t: 'reports' | 'workers' | 'stock' | 'ai') => void }) {
  const { dash, dashError, money, email, uid } = useData();
  const max = Math.max(1, ...(dash?.last7.map((d) => d.total) ?? [1]));
  return (
    <>
      <Header
        title={dash?.shopName || 'المحل'}
        sub={dash ? <>آخر تحديث من الحاسوب: <span className="num" dir="ltr">{dash.updatedAt.slice(5, 16)}</span></> : email}
        right={
          <button className="clay-bubble h-10 w-10 rounded-2xl bg-white/15 text-white" onClick={onLogout} title="خروج">
            <LogOut size={18} />
          </button>
        }
      />
      <div className="space-y-4 p-4">
        <ErrorBox text={dashError} />
        {!dash && !dashError && (
          <div className="flex justify-center p-10">
            <Spinner size={28} />
          </div>
        )}
        {dash && (
          <>
            <div className="clay-dark p-5">
              <div className="text-sm text-slate-300">مبيعات اليوم</div>
              <div className="num mt-1 text-3xl font-bold">{money(dash.todayTotal)}</div>
              <div className="mt-2 flex justify-between text-sm text-slate-300">
                <span>
                  <span className="num">{dash.todayCount}</span> عملية
                </span>
                <span>
                  الربح: <b className="num text-emerald-300">{money(dash.todayProfit)}</b>
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Stat label="أمس" value={money(dash.yesterdayTotal)} />
              <Stat label="في الصندوق" value={money(dash.cashExpected)} tone="bg-clay-sky" />
              <Stat label="ديون الزبائن" value={money(dash.totalDebts)} tone="bg-clay-butter" />
              <button className="text-right" onClick={() => go('workers')}>
                <Stat label="العمال الحاضرون" value={`⁦${dash.workersPresent} / ${dash.workersTotal}⁩`} tone="bg-clay-mint" />
              </button>
              <button className="text-right" onClick={() => go('stock')}>
                <Stat label="مخزون منخفض / نافد" value={`⁦${dash.lowStock} / ${dash.outOfStock}⁩`} tone="bg-clay-peach" sub={dash.expiring ? `${dash.expiring} صلاحية قريبة` : undefined} />
              </button>
              <Stat label="قيمة المخزون (بيع)" value={money(dash.stockRetail)} sub={dash.stockCost != null ? <>شراء: {money(dash.stockCost)}</> : undefined} tone="bg-clay-lavender" />
            </div>
            <div className="card p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-bold">آخر 7 أيام</h2>
                <button className="btn btn-ghost btn-sm" onClick={() => go('reports')}>
                  <RefreshCw size={13} /> التقارير
                </button>
              </div>
              <div className="flex h-36 items-end gap-2">
                {dash.last7.map((d) => (
                  <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                    <div className="num text-[9px] text-slate-500">{Math.round(d.total)}</div>
                    <div className="clay-bar w-full rounded-xl" style={{ height: `${Math.max(4, (d.total / max) * 100)}px` }} />
                    <div className="num text-[10px] text-slate-500">{d.day.slice(8)}</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
      <div className="px-4 pb-5">
        <FactoryReset uid={uid} />
      </div>
    </>
  );
}
