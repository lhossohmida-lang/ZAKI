import { useEffect, useMemo, useState } from 'react';
import { Download, Plus, Receipt, Trash2 } from 'lucide-react';
import type { Expense, ExpensePage } from '../../shared/types';
import { api } from '../lib/api';
import { useDebounced, usePaged } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { useFeedback } from '../components/Feedback';
import { DateRangeBar, Field, Input, NumberInput, PageHeader, SearchBox, Spinner, Toggle, initialRange, toNum } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';

export default function Expenses() {
  const { money } = useShop();
  const fb = useFeedback();
  const [range, setRange] = useState(initialRange('month'));
  const [search, setSearch] = useState('');
  const ds = useDebounced(search, 250);
  const [agg, setAgg] = useState({ sum: 0, count: 0 });
  const [cats, setCats] = useState<string[]>([]);
  const [f, setF] = useState({ title: '', category: '', amount: '', note: '', payFromCash: true });
  const [busy, setBusy] = useState(false);

  const paged = usePaged(
    async (cursor) => {
      const p: ExpensePage = await api('expenses:list', { from: range.from, to: range.to, search: ds, cursor, limit: 60 });
      if (!cursor) setAgg({ sum: p.sum, count: p.count });
      return p;
    },
    [range.from, range.to, ds],
  );
  useEffect(() => {
    api('expenses:categories').then(setCats).catch(() => undefined);
  }, []);

  const add = async () => {
    setBusy(true);
    try {
      await api('expenses:create', { ...f, amount: toNum(f.amount) });
      fb.success('تمت إضافة المصروف');
      setF({ ...f, title: '', amount: '', note: '' });
      paged.reload();
      api('expenses:categories').then(setCats).catch(() => undefined);
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  const cols = useMemo<Column<Expense>[]>(
    () => [
      { key: 'd', title: 'التاريخ', width: '140px', render: (e) => <span className="num text-xs">{e.createdAt}</span> },
      { key: 't', title: 'البيان', width: '2fr', render: (e) => <span className="font-semibold">{e.title}</span> },
      { key: 'c', title: 'الفئة', width: '1fr', render: (e) => e.category && <span className="badge bg-slate-100 text-slate-600">{e.category}</span> },
      { key: 'a', title: 'المبلغ', width: '120px', render: (e) => <span className="num font-bold text-red-600">{money(e.amount)}</span> },
      { key: 'n', title: 'ملاحظة', width: '1.5fr', render: (e) => <span className="text-xs text-slate-500">{e.note}</span> },
      { key: 'u', title: 'بواسطة', width: '1fr', render: (e) => e.userName },
      {
        key: 'x',
        title: '',
        width: '50px',
        render: (e) => (
          <button
            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
            onClick={async () => {
              if (!(await fb.confirm({ title: 'حذف مصروف', message: `حذف «${e.title}» (${money(e.amount)})؟`, danger: true }))) return;
              api('expenses:delete', { id: e.id })
                .then(() => (fb.success('تم الحذف'), paged.reload()))
                .catch(fb.error);
            }}
          >
            <Trash2 size={15} />
          </button>
        ),
      },
    ],
    [money, fb, paged],
  );

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="المصاريف"
        icon={<Receipt size={20} />}
        actions={
          <button className="btn btn-outline" onClick={() => api('reports:exportCsv', { kind: 'expenses', from: range.from, to: range.to }).then((r) => r && fb.success(`تم تصدير ${r.rows} سطر`)).catch(fb.error)}>
            <Download size={16} /> CSV
          </button>
        }
      />
      <form
        className="card mb-3 grid grid-cols-12 items-end gap-2 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Field label="البيان" className="col-span-3">
          <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="كهرباء، كراء، نقل…" />
        </Field>
        <Field label="الفئة" className="col-span-2">
          <Input list="exp-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
          <datalist id="exp-cats">
            {cats.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field label="المبلغ" className="col-span-2">
          <NumberInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
        </Field>
        <Field label="ملاحظة" className="col-span-2">
          <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        <div className="col-span-2 pb-2">
          <Toggle checked={f.payFromCash} onChange={(v) => setF({ ...f, payFromCash: v })} label="من الصندوق" />
        </div>
        <button className="btn btn-primary col-span-1" disabled={busy || !f.title || !f.amount}>
          {busy ? <Spinner size={14} /> : <Plus size={16} />}
        </button>
      </form>
      <div className="mb-3 flex flex-wrap gap-2">
        <DateRangeBar value={range} onChange={setRange} />
        <SearchBox value={search} onChange={setSearch} className="min-w-[200px] flex-1" />
      </div>
      <VirtualTable
        columns={cols}
        rows={paged.rows}
        rowKey={(e) => e.id}
        hasMore={paged.hasMore}
        loading={paged.loading}
        loadMore={paged.loadMore}
        error={paged.error}
        emptyText="لا مصاريف في هذه الفترة"
        footer={
          <span>
            العدد: <b className="num">{agg.count}</b> — المجموع: <b className="num text-red-600">{money(agg.sum)}</b>
          </span>
        }
      />
    </div>
  );
}
