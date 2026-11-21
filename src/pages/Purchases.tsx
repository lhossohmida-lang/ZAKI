import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Truck } from 'lucide-react';
import type { Product, PurchaseDetail, PurchaseSummary } from '../../shared/types';
import { round2 } from '../../shared/text';
import { api } from '../lib/api';
import { useDebounced, usePaged } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { ProductSearch } from '../components/ProductSearch';
import { DateRangeBar, Field, Input, NumberInput, PageHeader, SearchBox, Spinner, Toggle, initialRange, numStr, toNum } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';

interface Line {
  p: Product;
  cartons: string;
  units: string;
  cost: string; // carton cost for carton products, unit cost otherwise
  sell: string;
}

function NewPurchase({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const { money } = useShop();
  const fb = useFeedback();
  const [supplier, setSupplier] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [payFromCash, setPay] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setSupplier('');
      setNote('');
      setLines([]);
      setPay(false);
    }
  }, [open]);

  const add = (p: Product) => {
    if (lines.some((l) => l.p.id === p.id)) return fb.info('المنتج موجود في القائمة');
    setLines((ls) => [
      ...ls,
      { p, cartons: p.type === 'carton' ? '1' : '', units: p.type === 'carton' ? '' : '1', cost: numStr(round2((p.type === 'carton' ? p.cartonPrice : p.purchasePrice) ?? 0)), sell: '' },
    ]);
  };
  const upd = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const calc = (l: Line) => {
    const qty = (l.p.type === 'carton' ? toNum(l.cartons) * l.p.unitsPerCarton : 0) + toNum(l.units);
    const unitCost = l.p.type === 'carton' ? toNum(l.cost) / l.p.unitsPerCarton : toNum(l.cost);
    return { qty, unitCost, total: round2(qty * unitCost) };
  };
  const total = round2(lines.reduce((s, l) => s + calc(l).total, 0));

  const save = async () => {
    setBusy(true);
    try {
      await api('purchases:create', {
        supplier,
        note,
        payFromCash,
        items: lines.map((l) => {
          const c = calc(l);
          return { productId: l.p.id, cartons: l.p.type === 'carton' ? toNum(l.cartons) : 0, units: toNum(l.units), unitCost: c.unitCost, newSellingPrice: l.sell === '' ? null : toNum(l.sell) };
        }),
      });
      fb.success('تم استلام البضاعة وتحديث المخزون والأسعار');
      onSaved();
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="استلام بضاعة (شراء)"
      width="max-w-5xl"
      footer={
        <>
          <Toggle checked={payFromCash} onChange={setPay} label="الدفع من صندوق النقود" />
          <span className="mx-auto" />
          <span className="text-sm">
            الإجمالي: <b className="num text-lg">{money(total)}</b>
          </span>
          <button className="btn btn-outline" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !lines.length}>
            {busy && <Spinner size={14} />} حفظ الاستلام
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="المورّد">
            <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} autoFocus />
          </Field>
          <Field label="ملاحظة">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <ProductSearch onPick={add} />
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="p-2 text-right">المنتج</th>
              <th className="p-2">كراتين</th>
              <th className="p-2">وحدات</th>
              <th className="p-2">سعر الشراء</th>
              <th className="p-2">سعر البيع الجديد</th>
              <th className="p-2">المجموع</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-slate-400">
                  ابحث عن منتج لإضافته
                </td>
              </tr>
            )}
            {lines.map((l, i) => {
              const c = calc(l);
              return (
                <tr key={l.p.id} className="border-b border-slate-100">
                  <td className="p-2">
                    <div className="font-semibold">{l.p.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {l.p.type === 'carton' ? `كرتونة × ${l.p.unitsPerCarton}` : 'وحدة'} · مخزون {numStr(l.p.stock)} · = {numStr(c.qty)} وحدة
                    </div>
                  </td>
                  <td className="p-1">{l.p.type === 'carton' ? <NumberInput value={l.cartons} onChange={(v) => upd(i, { cartons: v })} className="w-20 px-2 py-1" /> : <span className="block text-center text-slate-300">—</span>}</td>
                  <td className="p-1">
                    <NumberInput value={l.units} onChange={(v) => upd(i, { units: v })} className="w-20 px-2 py-1" />
                  </td>
                  <td className="p-1">
                    <NumberInput value={l.cost} onChange={(v) => upd(i, { cost: v })} className="w-28 px-2 py-1" />
                    <div className="text-center text-[10px] text-slate-400">{l.p.type === 'carton' ? `للكرتونة · الوحدة ${money(c.unitCost)}` : 'للوحدة'}</div>
                  </td>
                  <td className="p-1">
                    <NumberInput value={l.sell} onChange={(v) => upd(i, { sell: v })} className="w-28 px-2 py-1" placeholder={numStr(l.p.sellingPrice)} />
                  </td>
                  <td className="num p-2 text-center font-semibold">{money(c.total)}</td>
                  <td className="p-1">
                    <button className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs text-slate-500">سعر الشراء يُحدَّث بالمتوسط المرجّح: (المخزون القديم × السعر القديم + الكمية الجديدة × السعر الجديد) ÷ المجموع.</p>
      </div>
    </Modal>
  );
}

function PurchaseView({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { money } = useShop();
  const [d, setD] = useState<PurchaseDetail | null>(null);
  useEffect(() => {
    setD(null);
    if (id) api('purchases:get', { id }).then(setD).catch(() => undefined);
  }, [id]);
  return (
    <Modal open={!!id} onClose={onClose} title={d ? `شراء #${d.id} — ${d.supplier || 'بدون مورّد'}` : '…'} width="max-w-2xl">
      {d && (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="p-2 text-right">المنتج</th>
              <th className="p-2">كراتين</th>
              <th className="p-2">وحدات</th>
              <th className="p-2">تكلفة الوحدة</th>
              <th className="p-2">المجموع</th>
            </tr>
          </thead>
          <tbody>
            {d.items.map((i, k) => (
              <tr key={k} className="border-b border-slate-100">
                <td className="p-2">{i.name}</td>
                <td className="num p-2 text-center">{i.cartons ? numStr(i.cartons) : '—'}</td>
                <td className="num p-2 text-center">{numStr(i.units)}</td>
                <td className="num p-2 text-center">{money(i.unitCost)}</td>
                <td className="num p-2 text-center font-semibold">{money(i.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4} className="p-2 text-left font-bold">
                الإجمالي
              </td>
              <td className="num p-2 text-center font-bold">{money(d.total)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </Modal>
  );
}

export default function Purchases() {
  const { money } = useShop();
  const [range, setRange] = useState(initialRange('month'));
  const [search, setSearch] = useState('');
  const ds = useDebounced(search, 250);
  const [newOpen, setNewOpen] = useState(false);
  const [view, setView] = useState<number | null>(null);
  const paged = usePaged((cursor) => api('purchases:list', { from: range.from, to: range.to, search: ds, cursor, limit: 60 }), [range.from, range.to, ds]);
  const cols = useMemo<Column<PurchaseSummary>[]>(
    () => [
      { key: 'id', title: '#', width: '70px', render: (p) => <span className="num">{p.id}</span> },
      { key: 'd', title: 'التاريخ', width: '150px', render: (p) => <span className="num text-xs">{p.createdAt}</span> },
      { key: 's', title: 'المورّد', width: '1.5fr', render: (p) => p.supplier || <span className="text-slate-400">—</span> },
      { key: 'n', title: 'أسطر', width: '70px', render: (p) => <span className="num">{p.itemsCount}</span> },
      { key: 't', title: 'الإجمالي', width: '130px', render: (p) => <span className="num font-bold">{money(p.total)}</span> },
      { key: 'u', title: 'بواسطة', width: '1fr', render: (p) => p.userName },
      { key: 'note', title: 'ملاحظة', width: '1.5fr', render: (p) => <span className="text-xs text-slate-500">{p.note}</span> },
    ],
    [money],
  );
  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="المشتريات"
        icon={<Truck size={20} />}
        sub="استلام البضاعة يزيد المخزون ويحدّث سعر الشراء بالمتوسط المرجّح"
        actions={
          <button className="btn btn-primary" onClick={() => setNewOpen(true)}>
            <Plus size={16} /> استلام بضاعة
          </button>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <DateRangeBar value={range} onChange={setRange} />
        <SearchBox value={search} onChange={setSearch} placeholder="المورّد أو الملاحظة" className="min-w-[220px] flex-1" />
      </div>
      <VirtualTable columns={cols} rows={paged.rows} rowKey={(p) => p.id} hasMore={paged.hasMore} loading={paged.loading} loadMore={paged.loadMore} error={paged.error} onRowClick={(p) => setView(p.id)} emptyText="لا مشتريات في هذه الفترة" />
      <NewPurchase
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onSaved={() => {
          setNewOpen(false);
          paged.reload();
        }}
      />
      <PurchaseView id={view} onClose={() => setView(null)} />
    </div>
  );
}
