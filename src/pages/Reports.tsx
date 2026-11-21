import { useMemo, useState } from 'react';
import { ChartColumn, Download, Landmark } from 'lucide-react';
import type { CsvKind, DayRow, TopProductRow } from '../../shared/types';
import { api } from '../lib/api';
import { useAsync, usePaged } from '../lib/hooks';
import { useAuth } from '../auth/AuthContext';
import { useShop } from '../context/ShopContext';
import { useFeedback } from '../components/Feedback';
import { DateRangeBar, PageHeader, Spinner, Tabs, cx, initialRange, numStr } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'green' | 'red' | 'brand' }) {
  return (
    <div className="card p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cx('num text-lg font-bold', tone === 'green' && 'text-emerald-700', tone === 'red' && 'text-red-600', tone === 'brand' && 'text-brand-700')}>{value}</div>
    </div>
  );
}

export default function Reports() {
  const { money } = useShop();
  const { can } = useAuth();
  const fb = useFeedback();
  const profit = can('profits.view');
  const [range, setRange] = useState(initialRange('month'));
  const [tab, setTab] = useState<'days' | 'products' | 'cashiers'>('days');
  const r = { from: range.from, to: range.to };
  const sum = useAsync(() => api('reports:summary', r), [range.from, range.to]);
  const cap = useAsync(() => api('reports:capital'), []);
  const days = usePaged((cursor) => api('reports:byDay', { ...r, cursor, limit: 60 }), [range.from, range.to]);
  const top = usePaged((cursor) => api('reports:topProducts', { ...r, cursor, limit: 60 }), [range.from, range.to]);
  const cashiers = useAsync(() => api('reports:byCashier', r), [range.from, range.to]);

  const exp = (kind: CsvKind) =>
    api('reports:exportCsv', { kind, ...r })
      .then((x) => x && fb.success(`تم تصدير ${x.rows} سطر إلى ${x.path}`))
      .catch(fb.error);

  const dayCols = useMemo<Column<DayRow>[]>(() => {
    const c: Column<DayRow>[] = [
      { key: 'd', title: 'اليوم', width: '1fr', render: (d) => <span className="num font-semibold">{d.day}</span> },
      { key: 'n', title: 'عدد المبيعات', width: '1fr', render: (d) => <span className="num">{d.salesCount}</span> },
      { key: 't', title: 'صافي المبيعات', width: '1fr', render: (d) => <span className="num font-bold">{money(d.total)}</span> },
    ];
    if (profit) c.push({ key: 'p', title: 'الربح', width: '1fr', render: (d) => <span className="num text-emerald-700">{money(d.profit)}</span> });
    return c;
  }, [money, profit]);
  const topCols = useMemo<Column<TopProductRow>[]>(() => {
    const c: Column<TopProductRow>[] = [
      { key: 'i', title: '#', width: '50px', render: (_p, i) => <span className="num text-slate-400">{i + 1}</span> },
      { key: 'n', title: 'المنتج', width: '2fr', render: (p) => <span className="font-semibold">{p.name}</span> },
      { key: 'q', title: 'الكمية', width: '1fr', render: (p) => <span className="num">{numStr(p.qty)}</span> },
      { key: 't', title: 'المبيعات', width: '1fr', render: (p) => <span className="num font-bold">{money(p.total)}</span> },
    ];
    if (profit) c.push({ key: 'p', title: 'الربح', width: '1fr', render: (p) => <span className="num text-emerald-700">{money(p.profit)}</span> });
    return c;
  }, [money, profit]);

  const s = sum.data;
  const c = cap.data;

  return (
    <div className="flex h-full flex-col overflow-y-auto p-5">
      <PageHeader
        title="التقارير"
        icon={<ChartColumn size={20} />}
        sub="كل الأرقام محسوبة مباشرة في قاعدة البيانات"
        actions={
          <>
            <button className="btn btn-outline btn-sm" onClick={() => exp('sales')}>
              <Download size={14} /> المبيعات CSV
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => exp('saleItems')}>
              <Download size={14} /> الأصناف المباعة CSV
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => exp('topProducts')}>
              <Download size={14} /> الأكثر مبيعاً CSV
            </button>
          </>
        }
      />
      <div className="mb-4">
        <DateRangeBar value={range} onChange={setRange} />
      </div>

      {!s ? (
        <div className="flex justify-center p-8">
          <Spinner />
        </div>
      ) : (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
          <Stat label="عدد المبيعات" value={String(s.salesCount)} />
          <Stat label="إجمالي المبيعات" value={money(s.grossSales)} />
          <Stat label="المرتجعات" value={money(s.returns)} tone="red" />
          <Stat label="صافي المبيعات" value={money(s.netSales)} tone="brand" />
          <Stat label="الخصومات" value={money(s.discounts)} />
          {s.cost != null && <Stat label="تكلفة البضاعة المباعة" value={money(s.cost)} />}
          {s.grossProfit != null && <Stat label="الربح الإجمالي" value={money(s.grossProfit)} tone="green" />}
          <Stat label="المصاريف" value={money(s.expenses)} tone="red" />
          <Stat label="أجور العمال" value={money(s.wages)} tone="red" />
          {s.netProfit != null && <Stat label="الربح الصافي" value={money(s.netProfit)} tone={s.netProfit >= 0 ? 'green' : 'red'} />}
          <Stat label="مبيعات بالكريدي" value={money(s.creditSales)} />
          <Stat label="دفعات الكريدي المحصّلة" value={money(s.creditPayments)} tone="green" />
          <Stat label="المحصّل نقداً من المبيعات" value={money(s.cashIn)} />
          <Stat label="المشتريات" value={money(s.purchases)} />
        </div>
      )}

      {c && (
        <div className="card mb-4 p-4">
          <h2 className="mb-3 flex items-center gap-2 font-bold">
            <Landmark size={17} /> رأس المال والفائدة (الآن)
          </h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {c.stockCost != null && <Stat label="قيمة المخزون بسعر الشراء" value={money(c.stockCost)} />}
            <Stat label="قيمة المخزون بسعر البيع" value={money(c.stockRetail)} />
            {c.expectedProfit != null && <Stat label="الفائدة المتوقعة" value={money(c.expectedProfit)} tone="green" />}
            <Stat label="ديون عند الزبائن" value={money(c.totalDebts)} />
            {c.stockCost != null && <Stat label="رأس المال (مخزون + ديون)" value={money(c.stockCost + c.totalDebts)} tone="brand" />}
            <Stat label="منتجات متوفرة" value={`${c.productsInStock} (${numStr(c.unitsInStock)} وحدة)`} />
          </div>
        </div>
      )}

      <div className="mb-3">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'days', label: 'حسب اليوم' },
            { value: 'products', label: 'الأكثر مبيعاً' },
            { value: 'cashiers', label: 'حسب البائع' },
          ]}
        />
      </div>
      <div className="flex min-h-[420px] flex-1 flex-col">
        {tab === 'days' && <VirtualTable columns={dayCols} rows={days.rows} rowKey={(d) => d.day} hasMore={days.hasMore} loading={days.loading} loadMore={days.loadMore} emptyText="لا مبيعات" />}
        {tab === 'products' && <VirtualTable columns={topCols} rows={top.rows} rowKey={(p) => p.productId} hasMore={top.hasMore} loading={top.loading} loadMore={top.loadMore} emptyText="لا مبيعات" />}
        {tab === 'cashiers' && (
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="p-3 text-right">البائع</th>
                  <th className="p-3">عدد المبيعات</th>
                  <th className="p-3">صافي المبيعات</th>
                </tr>
              </thead>
              <tbody>
                {(cashiers.data ?? []).map((x) => (
                  <tr key={x.userId} className="border-b border-slate-100">
                    <td className="p-3 font-semibold">{x.name}</td>
                    <td className="num p-3 text-center">{x.salesCount}</td>
                    <td className="num p-3 text-center font-bold">{money(x.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
