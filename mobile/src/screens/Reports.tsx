// Daily reports pushed by the PC (days/{YYYY-MM-DD}): summary, best sellers, cashiers, receipts.
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getDoc } from 'firebase/firestore';
import type { CloudDay } from '../../../shared/cloudConfig';
import { errText, shopDoc } from '../firebase';
import { todayIso, useData } from '../data';
import { Empty, ErrorBox, Header, Spinner, Stat } from '../ui';

const shift = (day: string, d: number) => {
  const t = new Date(day + 'T12:00:00');
  t.setDate(t.getDate() + d);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};
const METHOD: Record<string, string> = { cash: 'نقدي', credit: 'كريدي', mixed: 'مختلط' };
const LABELS: [string, string][] = [
  ['netSales', 'صافي المبيعات'],
  ['grossProfit', 'الربح الإجمالي'],
  ['netProfit', 'الربح الصافي'],
  ['returns', 'المرتجعات'],
  ['discounts', 'الخصومات'],
  ['expenses', 'المصاريف'],
  ['wages', 'الأجور المدفوعة'],
  ['creditSales', 'بيع بالكريدي'],
  ['creditPayments', 'دفعات الكريدي'],
  ['purchases', 'المشتريات'],
];

export default function Reports() {
  const { uid, money } = useData();
  const [day, setDay] = useState(todayIso());
  const [data, setData] = useState<CloudDay | null | undefined>(undefined);
  const [err, setErr] = useState('');

  useEffect(() => {
    setData(undefined);
    setErr('');
    getDoc(shopDoc(uid, 'days', day))
      .then((s) => setData((s.data() as CloudDay) ?? null))
      .catch((e) => (setErr(errText(e)), setData(null)));
  }, [uid, day]);

  const s = data?.summary ?? {};
  return (
    <>
      <Header title="التقارير اليومية" sub="من برنامج الحاسوب" />
      <div className="space-y-4 p-4">
        <div className="card flex items-center justify-between p-2">
          <button className="btn btn-ghost" onClick={() => setDay(shift(day, -1))}>
            <ChevronRight size={20} />
          </button>
          <input type="date" className="input w-auto text-center" value={day} max={todayIso()} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button className="btn btn-ghost" onClick={() => setDay(shift(day, 1))} disabled={day >= todayIso()}>
            <ChevronLeft size={20} />
          </button>
        </div>
        <ErrorBox text={err} />
        {data === undefined && (
          <div className="flex justify-center p-8">
            <Spinner size={26} />
          </div>
        )}
        {data === null && !err && <Empty text="لا يوجد تقرير لهذا اليوم (لا مبيعات، أو لم يُزامَن بعد — الحاسوب يرفع آخر 30 يوماً ثم كل يوم)" />}
        {data && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Stat label="عدد المبيعات" value={String(s.salesCount ?? 0)} tone="bg-clay-mint" />
              <Stat label="المبيعات" value={money(s.grossSales)} tone="bg-clay-sky" />
            </div>
            <div className="card divide-y divide-slate-200/70 px-4 py-1">
              {LABELS.map(([k, l]) => (
                <div key={k} className="flex justify-between py-2 text-sm">
                  <span className="text-slate-600">{l}</span>
                  <b className="num">{money(s[k] as number | null)}</b>
                </div>
              ))}
            </div>
            {data.topProducts.length > 0 && (
              <div className="card p-4">
                <h2 className="mb-2 font-bold">الأكثر مبيعاً</h2>
                {data.topProducts.map((t, i) => (
                  <div key={i} className="flex justify-between border-b border-slate-200/60 py-1.5 text-sm last:border-0">
                    <span className="truncate">
                      {t.name} <span className="num text-xs text-slate-500">× {t.qty}</span>
                    </span>
                    <b className="num">{money(t.total)}</b>
                  </div>
                ))}
              </div>
            )}
            {data.byCashier.length > 0 && (
              <div className="card p-4">
                <h2 className="mb-2 font-bold">حسب البائع</h2>
                {data.byCashier.map((c, i) => (
                  <div key={i} className="flex justify-between py-1 text-sm">
                    <span>
                      {c.name} <span className="num text-xs text-slate-500">({c.salesCount})</span>
                    </span>
                    <b className="num">{money(c.total)}</b>
                  </div>
                ))}
              </div>
            )}
            {data.sales.length > 0 && (
              <div className="card p-4">
                <h2 className="mb-2 font-bold">
                  الوصولات <span className="num text-sm text-slate-500">({data.sales.length})</span>
                </h2>
                {data.sales.map((v) => (
                  <div key={v.receiptNo} className="flex items-center justify-between border-b border-slate-200/60 py-1.5 text-sm last:border-0">
                    <span className="num">#{v.receiptNo}</span>
                    <span className="num text-xs text-slate-500">{v.time}</span>
                    <span className="badge bg-clay-surface">{METHOD[v.method] ?? v.method}</span>
                    <span className="text-xs text-slate-500">{v.cashier}</span>
                    <b className="num">{money(v.total)}</b>
                  </div>
                ))}
              </div>
            )}
            <p className="text-center text-xs text-slate-400">
              تحديث: <span className="num">{data.updatedAt}</span>
            </p>
          </>
        )}
      </div>
    </>
  );
}
