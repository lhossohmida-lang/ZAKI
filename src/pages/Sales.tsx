import { useEffect, useMemo, useState } from 'react';
import { Printer, ReceiptText, Undo2 } from 'lucide-react';
import type { PaymentMethod, SaleDetail, SaleSummary } from '../../shared/types';
import { api } from '../lib/api';
import { useDebounced, usePaged } from '../lib/hooks';
import { useAuth } from '../auth/AuthContext';
import { useShop } from '../context/ShopContext';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { DateRangeBar, NumberInput, PageHeader, SearchBox, Select, Spinner, cx, initialRange, numStr, toNum } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';

const METHOD: Record<PaymentMethod, string> = { cash: 'نقدي', credit: 'كريدي', mixed: 'مختلط' };
const STATUS: Record<SaleSummary['status'], [string, string]> = {
  completed: ['مكتمل', 'bg-emerald-50 text-emerald-700'],
  partial_return: ['إرجاع جزئي', 'bg-amber-50 text-amber-700'],
  returned: ['مُرجع', 'bg-red-50 text-red-700'],
};

function SaleModal({ saleId, onClose, onChanged }: { saleId: number | null; onClose: () => void; onChanged: (s: SaleDetail) => void }) {
  const { money } = useShop();
  const { can } = useAuth();
  const fb = useFeedback();
  const [s, setS] = useState<SaleDetail | null>(null);
  const [ret, setRet] = useState<Record<number, string> | null>(null);
  const [method, setMethod] = useState<'cash' | 'credit'>('cash');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setS(null);
    setRet(null);
    if (saleId) api('sales:get', { id: saleId }).then(setS).catch(fb.error);
  }, [saleId, fb]);

  const startReturn = () => {
    if (!s) return;
    setRet(Object.fromEntries(s.items.map((i) => [i.id, ''])));
    setMethod(s.customerId && s.paymentMethod !== 'cash' ? 'credit' : 'cash');
  };
  const ratio = s && s.subtotal > 0 ? s.total / s.subtotal : 1;
  const refund = s && ret ? s.items.reduce((sum, i) => sum + toNum(ret[i.id]) * i.unitPrice * ratio, 0) : 0;

  const doReturn = async () => {
    if (!s || !ret) return;
    const items = s.items.map((i) => ({ saleItemId: i.id, qty: toNum(ret[i.id]) })).filter((x) => x.qty > 0);
    if (!items.length) return fb.error('حدد كمية للإرجاع');
    setBusy(true);
    try {
      const upd = await api('sales:return', { saleId: s.id, items, refundMethod: method });
      setS(upd);
      setRet(null);
      onChanged(upd);
      fb.success('تم الإرجاع وأُعيدت الكمية للمخزون');
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  const returnRemaining = async (item: SaleDetail['items'][number]) => {
    if (!s) return;
    const qty = item.qty - item.returnedQty;
    if (qty <= 0) return;
    const refundMethod = s.customerId && s.paymentMethod !== 'cash' ? 'credit' : 'cash';
    setBusy(true);
    try {
      const upd = await api('sales:return', { saleId: s.id, items: [{ saleItemId: item.id, qty }], refundMethod });
      setS(upd);
      setRet(null);
      onChanged(upd);
      fb.success(`تم إرجاع ${item.name} بالكامل وإعادة الكمية للمخزون`);
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!saleId}
      onClose={onClose}
      width="max-w-3xl"
      title={s ? `وصل رقم ${s.receiptNo}` : 'تحميل…'}
      footer={
        s && (
          <>
            {ret ? (
              <>
                <button className="btn btn-outline" onClick={() => setRet(null)}>
                  إلغاء الإرجاع
                </button>
                <button className="btn btn-danger" onClick={doReturn} disabled={busy || refund <= 0}>
                  {busy && <Spinner size={14} />} تأكيد إرجاع {money(refund)}
                </button>
              </>
            ) : (
              <>
                <button className="btn btn-outline" onClick={() => api('print:receipt', { saleId: s.id }).then(() => fb.success('أُرسل للطابعة')).catch(fb.error)}>
                  <Printer size={15} /> إعادة طباعة
                </button>
                {can('sales.return') && s.status !== 'returned' && (
                  <button className="btn btn-danger" onClick={startReturn} data-test="start-return">
                    <Undo2 size={15} /> إرجاع
                  </button>
                )}
              </>
            )}
          </>
        )
      }
    >
      {!s ? (
        <div className="flex justify-center p-8">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-4 gap-3 text-sm">
            <div>
              <div className="text-xs text-slate-500">التاريخ</div>
              <div className="num">{s.createdAt}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">البائع</div>
              <div>{s.cashierName}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">الدفع</div>
              <div>
                {METHOD[s.paymentMethod]}
                {s.customerName && ` — ${s.customerName}`}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">الحالة</div>
              <span className={cx('badge', STATUS[s.status][1])}>{STATUS[s.status][0]}</span>
            </div>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="p-2 text-right">الصنف</th>
                <th className="p-2">الكمية</th>
                <th className="p-2">السعر</th>
                <th className="p-2">المجموع</th>
                <th className="p-2">مُرجع</th>
                {ret && <th className="p-2">إرجاع</th>}
              </tr>
            </thead>
            <tbody>
              {s.items.map((i) => (
                <tr key={i.id} className="border-b border-slate-100">
                  <td className="p-2">
                    <div>{i.name}</div>
                    {!ret && can('sales.return') && s.status !== 'returned' && i.qty - i.returnedQty > 0 && (
                      <button type="button" className="mt-1 text-[11px] font-bold text-red-700 hover:underline disabled:opacity-50" onClick={() => void returnRemaining(i)} disabled={busy}>
                        <Undo2 size={12} className="ml-1 inline" /> إرجاع الباقي بضغطة
                      </button>
                    )}
                  </td>
                  <td className="num p-2 text-center">{numStr(i.qty)}</td>
                  <td className="num p-2 text-center">{money(i.unitPrice)}</td>
                  <td className="num p-2 text-center font-semibold">{money(i.lineTotal)}</td>
                  <td className="num p-2 text-center text-red-600">{i.returnedQty ? numStr(i.returnedQty) : ''}</td>
                  {ret && (
                    <td className="p-2">
                      <div className="flex items-center gap-1">
                        <NumberInput value={ret[i.id] ?? ''} onChange={(v) => setRet({ ...ret, [i.id]: v })} className="w-20 px-2 py-1" disabled={i.qty - i.returnedQty <= 0} placeholder="0" />
                        <button type="button" className="text-[11px] text-brand-700 hover:underline" onClick={() => setRet({ ...ret, [i.id]: numStr(i.qty - i.returnedQty) })}>
                          الكل
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {ret && (
            <div className="flex items-center gap-4 rounded-lg bg-red-50 p-3 text-sm">
              <span className="font-semibold">طريقة الإرجاع:</span>
              <label className="flex items-center gap-1">
                <input type="radio" checked={method === 'cash'} onChange={() => setMethod('cash')} className="accent-brand-600" /> نقداً من الصندوق
              </label>
              <label className={cx('flex items-center gap-1', !s.customerId && 'opacity-40')}>
                <input type="radio" disabled={!s.customerId} checked={method === 'credit'} onChange={() => setMethod('credit')} className="accent-brand-600" /> خصم من دين الزبون
              </label>
            </div>
          )}
          <div className="mr-auto w-72 space-y-1 text-sm">
            <Row k="المجموع" v={money(s.subtotal)} />
            {s.discount > 0 && <Row k="الخصم" v={'- ' + money(s.discount)} />}
            <Row k="الإجمالي" v={money(s.total)} bold />
            <Row k="المدفوع" v={money(s.paid)} />
            {s.changeGiven > 0 && <Row k="الباقي" v={money(s.changeGiven)} />}
            {s.returnedTotal > 0 && <Row k="المُرجع" v={money(s.returnedTotal)} red />}
            {s.profit != null && <Row k="الربح الصافي" v={money(s.profit)} />}
          </div>
          {s.returns.length > 0 && (
            <div className="rounded-lg border border-slate-200 p-3 text-xs">
              <div className="mb-1 font-bold">سجل الإرجاع</div>
              {s.returns.map((r) => (
                <div key={r.id} className="border-b border-slate-100 py-1.5 last:border-0">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="num">{r.createdAt}</span>
                    <span>{r.userName}</span>
                    <span>{r.refundMethod === 'cash' ? 'نقداً' : 'من الدين'}</span>
                    <b className="num">{money(r.amount)}</b>
                  </div>
                  {r.items.length > 0 && <div className="mt-1 text-slate-600">المنتجات: {r.items.map((i) => `${i.name} × ${numStr(i.qty)}`).join('، ')}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

const Row = ({ k, v, bold, red }: { k: string; v: string; bold?: boolean; red?: boolean }) => (
  <div className={cx('flex justify-between', bold && 'text-base font-bold', red && 'text-red-600')}>
    <span>{k}</span>
    <span className="num">{v}</span>
  </div>
);

export default function Sales() {
  const { money } = useShop();
  const { can } = useAuth();
  const [range, setRange] = useState(initialRange('today'));
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [search, setSearch] = useState('');
  const ds = useDebounced(search, 250);
  const [open, setOpen] = useState<number | null>(null);
  const paged = usePaged((cursor) => api('sales:list', { from: range.from, to: range.to, method, search: ds, cursor, limit: 60 }), [range.from, range.to, method, ds]);
  const showProfit = can('profits.view');

  const cols = useMemo<Column<SaleSummary>[]>(() => {
    const c: Column<SaleSummary>[] = [
      { key: 'no', title: 'الوصل', width: '90px', render: (s) => <span className="num font-semibold">#{s.receiptNo}</span> },
      { key: 'd', title: 'التاريخ', width: '140px', render: (s) => <span className="num text-xs">{s.createdAt}</span> },
      { key: 'c', title: 'البائع', width: '1fr', render: (s) => s.cashierName },
      { key: 'm', title: 'الدفع', width: '1.2fr', render: (s) => <span>{METHOD[s.paymentMethod]}{s.customerName && <span className="text-xs text-slate-500"> — {s.customerName}</span>}</span> },
      { key: 'n', title: 'أصناف', width: '60px', render: (s) => <span className="num">{s.itemsCount}</span> },
      { key: 't', title: 'الإجمالي', width: '120px', render: (s) => <span className="num font-bold">{money(s.total)}</span> },
    ];
    if (showProfit) c.push({ key: 'p', title: 'الربح', width: '110px', render: (s) => <span className="num text-emerald-700">{money(s.profit)}</span> });
    c.push({ key: 's', title: 'الحالة', width: '100px', render: (s) => <span className={cx('badge', STATUS[s.status][1])}>{STATUS[s.status][0]}</span> });
    return c;
  }, [money, showProfit]);

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader title="المبيعات والمرتجعات" icon={<ReceiptText size={20} />} sub={can('reports.view') ? 'كل المبيعات' : 'مبيعاتك فقط'} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <DateRangeBar value={range} onChange={setRange} />
        <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod | '')} className="w-32">
          <option value="">كل الطرق</option>
          <option value="cash">نقدي</option>
          <option value="credit">كريدي</option>
          <option value="mixed">مختلط</option>
        </Select>
        <SearchBox value={search} onChange={setSearch} placeholder="رقم الوصل أو اسم الزبون" className="min-w-[220px] flex-1" />
      </div>
      <VirtualTable
        columns={cols}
        rows={paged.rows}
        rowKey={(s) => s.id}
        hasMore={paged.hasMore}
        loading={paged.loading}
        loadMore={paged.loadMore}
        error={paged.error}
        onRowClick={(s) => setOpen(s.id)}
        emptyText="لا مبيعات في هذه الفترة"
        footer={`معروض: ${paged.rows.length}${paged.hasMore ? '+' : ''}`}
      />
      <SaleModal
        saleId={open}
        onClose={() => setOpen(null)}
        onChanged={(d) => paged.patch((rows) => rows.map((r) => (r.id === d.id ? { ...r, status: d.status, returnedTotal: d.returnedTotal, profit: d.profit } : r)))}
      />
    </div>
  );
}
