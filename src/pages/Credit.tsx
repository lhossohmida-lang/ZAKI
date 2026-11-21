import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, HandCoins, Pencil, Plus, Printer, Scale, Trash2, Wallet } from 'lucide-react';
import type { CreditTx, Customer } from '../../shared/types';
import { api } from '../lib/api';
import { useDebounced, usePaged } from '../lib/hooks';
import { useAuth } from '../auth/AuthContext';
import { useShop } from '../context/ShopContext';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { Field, Input, NumberInput, PageHeader, SearchBox, Spinner, Toggle, cx, toNum } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';

const TX: Record<CreditTx['type'], [string, string]> = {
  sale: ['شراء بالكريدي', 'text-red-600'],
  payment: ['دفعة', 'text-emerald-600'],
  return: ['إرجاع', 'text-sky-600'],
  adjust: ['تسوية', 'text-amber-600'],
};

function CustomerForm({ open, customer, onClose, onSaved }: { open: boolean; customer: Customer | null; onClose: () => void; onSaved: (c: Customer) => void }) {
  const fb = useFeedback();
  const [f, setF] = useState({ name: '', phone: '', note: '', creditLimit: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setF(customer ? { name: customer.name, phone: customer.phone, note: customer.note, creditLimit: customer.creditLimit ? String(customer.creditLimit) : '' } : { name: '', phone: '', note: '', creditLimit: '' });
  }, [open, customer]);
  const save = async () => {
    setBusy(true);
    try {
      const c = await api('customers:save', { id: customer?.id, name: f.name, phone: f.phone, note: f.note, creditLimit: toNum(f.creditLimit) });
      fb.success('تم الحفظ');
      onSaved(c);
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
      title={customer ? 'تعديل زبون' : 'زبون جديد'}
      width="max-w-md"
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy || f.name.trim().length < 2}>
            {busy && <Spinner size={14} />} حفظ
          </button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="الاسم">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
        </Field>
        <Field label="الهاتف">
          <Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} className="num text-left" />
        </Field>
        <Field label="حد الكريدي" hint="0 أو فارغ = بدون حد">
          <NumberInput value={f.creditLimit} onChange={(v) => setF({ ...f, creditLimit: v })} />
        </Field>
        <Field label="ملاحظة">
          <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function CustomerPanel({ customer, onChanged, onEdit, onDeleted }: { customer: Customer; onChanged: (c: Customer) => void; onEdit: () => void; onDeleted: () => void }) {
  const { money } = useShop();
  const { isAdmin } = useAuth();
  const fb = useFeedback();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [adjustMode, setAdjustMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statement, setStatement] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const ledger = usePaged((cursor) => api('customers:ledger', { id: customer.id, cursor, limit: 50 }), [customer.id, customer.totalDebt]);

  const submit = async () => {
    setBusy(true);
    try {
      const c = adjustMode
        ? await api('customers:adjust', { id: customer.id, amount: toNum(amount), note })
        : await api('customers:pay', { id: customer.id, amount: toNum(amount), note });
      fb.success(adjustMode ? 'تمت التسوية' : 'تم تسجيل الدفعة');
      setAmount('');
      setNote('');
      onChanged(c);
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  const cols: Column<CreditTx>[] = [
    { key: 'd', title: 'التاريخ', width: '135px', render: (t) => <span className="num text-xs">{t.createdAt}</span> },
    { key: 't', title: 'البيان', width: '1.6fr', render: (t) => <span className={TX[t.type][1]}>{TX[t.type][0]}{t.receiptNo && <span className="text-xs text-slate-500"> #{t.receiptNo}</span>}{t.note && <span className="text-xs text-slate-500"> — {t.note}</span>}</span> },
    { key: 'a', title: 'المبلغ', width: '110px', render: (t) => <span className={cx('num font-semibold', t.amount > 0 ? 'text-red-600' : 'text-emerald-600')}>{t.amount > 0 ? '+' : ''}{money(t.amount)}</span> },
    { key: 'b', title: 'الرصيد', width: '110px', render: (t) => <span className="num">{money(t.balanceAfter)}</span> },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="card flex items-center justify-between p-4">
        <div>
          <h2 className="text-lg font-bold">{customer.name}</h2>
          <div className="num text-sm text-slate-500">{customer.phone}</div>
          {customer.note && <div className="text-xs text-slate-500">{customer.note}</div>}
        </div>
        <div className="text-left">
          <div className="text-xs text-slate-500">الدين الحالي</div>
          <div className={cx('num text-2xl font-bold', customer.totalDebt > 0 ? 'text-red-600' : 'text-emerald-600')} data-test="customer-debt">
            {money(customer.totalDebt)}
          </div>
          {customer.creditLimit > 0 && <div className="num text-xs text-slate-500">الحد: {money(customer.creditLimit)}</div>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-outline btn-sm" onClick={onEdit}>
          <Pencil size={14} /> تعديل
        </button>
        <button className="btn btn-outline btn-sm" onClick={() => api('customers:statementHtml', { id: customer.id }).then(setStatement).catch(fb.error)}>
          <Printer size={14} /> كشف حساب
        </button>
        <button
          className="btn btn-outline btn-sm text-red-600"
          onClick={async () => {
            if (!(await fb.confirm({ title: 'حذف زبون', message: `حذف «${customer.name}»؟`, danger: true }))) return;
            api('customers:delete', { id: customer.id }).then(onDeleted).catch(fb.error);
          }}
        >
          <Trash2 size={14} /> حذف
        </button>
      </div>
      <form
        className="card flex flex-wrap items-end gap-2 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label={adjustMode ? 'مبلغ التسوية (+ يزيد الدين / - ينقص)' : 'مبلغ الدفعة'} className="w-48">
          <NumberInput value={amount} onChange={setAmount} name="payAmount" />
        </Field>
        <Field label="ملاحظة" className="min-w-[160px] flex-1">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <button className={cx('btn', adjustMode ? 'bg-amber-500 text-white hover:bg-amber-600' : 'btn-primary')} disabled={busy || !amount} data-test="pay-debt">
          {adjustMode ? <Scale size={15} /> : <Wallet size={15} />} {adjustMode ? 'تسوية' : 'تسجيل دفعة'}
        </button>
        {customer.totalDebt > 0 && !adjustMode && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAmount(String(customer.totalDebt))}>
            كل الدين
          </button>
        )}
        {isAdmin && <Toggle checked={adjustMode} onChange={setAdjustMode} label="تسوية (مدير)" />}
      </form>
      <VirtualTable columns={cols} rows={ledger.rows} rowKey={(t) => t.id} hasMore={ledger.hasMore} loading={ledger.loading} loadMore={ledger.loadMore} emptyText="لا حركات" />
      <Modal
        open={statement != null}
        onClose={() => setStatement(null)}
        title="كشف حساب"
        width="max-w-4xl"
        footer={
          <button className="btn btn-primary" onClick={() => statement && api('print:html', { html: statement }).catch(fb.error)}>
            <Printer size={15} /> طباعة
          </button>
        }
      >
        {statement && <iframe ref={frame} title="statement" srcDoc={statement} className="h-[65vh] w-full rounded border border-slate-200 bg-white" sandbox="" />}
      </Modal>
    </div>
  );
}

export default function Credit() {
  const { money } = useShop();
  const fb = useFeedback();
  const [search, setSearch] = useState('');
  const ds = useDebounced(search, 200);
  const [onlyDebt, setOnlyDebt] = useState(true);
  const [sel, setSel] = useState<Customer | null>(null);
  const [form, setForm] = useState<{ open: boolean; c: Customer | null }>({ open: false, c: null });
  const paged = usePaged((cursor) => api('customers:list', { search: ds, onlyDebt, cursor, limit: 60 }), [ds, onlyDebt]);
  const cols = useMemo<Column<Customer>[]>(
    () => [
      { key: 'n', title: 'الزبون', width: '1.5fr', render: (c) => <span className="font-semibold">{c.name}</span> },
      { key: 'p', title: 'الهاتف', width: '1fr', render: (c) => <span className="num text-xs">{c.phone}</span> },
      { key: 'd', title: 'الدين', width: '120px', render: (c) => <span className={cx('num font-bold', c.totalDebt > 0 ? 'text-red-600' : 'text-slate-400')}>{money(c.totalDebt)}</span> },
    ],
    [money],
  );
  const update = (c: Customer) => {
    setSel(c);
    paged.patch((rows) => rows.map((r) => (r.id === c.id ? c : r)));
  };

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="الكريديات"
        icon={<HandCoins size={20} />}
        sub="ديون الزبائن، الدفعات، وكشف الحساب"
        actions={
          <>
            <button className="btn btn-outline" onClick={() => api('reports:exportCsv', { kind: 'customers' }).then((r) => r && fb.success(`تم تصدير ${r.rows} زبون`)).catch(fb.error)}>
              <Download size={16} /> CSV
            </button>
            <button className="btn btn-primary" onClick={() => setForm({ open: true, c: null })}>
              <Plus size={16} /> زبون جديد
            </button>
          </>
        }
      />
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="flex w-[420px] shrink-0 flex-col gap-2">
          <SearchBox value={search} onChange={setSearch} placeholder="بحث بالاسم أو الهاتف" />
          <Toggle checked={onlyDebt} onChange={setOnlyDebt} label="عليهم دين فقط" />
          <VirtualTable columns={cols} rows={paged.rows} rowKey={(c) => c.id} hasMore={paged.hasMore} loading={paged.loading} loadMore={paged.loadMore} onRowClick={setSel} selectedKey={sel?.id} emptyText="لا زبائن" />
        </div>
        {sel ? (
          <CustomerPanel
            key={sel.id}
            customer={sel}
            onChanged={update}
            onEdit={() => setForm({ open: true, c: sel })}
            onDeleted={() => {
              fb.success('تم الحذف');
              setSel(null);
              paged.reload();
            }}
          />
        ) : (
          <div className="card grid flex-1 place-items-center text-slate-400">اختر زبوناً لعرض حسابه</div>
        )}
      </div>
      <CustomerForm
        open={form.open}
        customer={form.c}
        onClose={() => setForm({ open: false, c: null })}
        onSaved={(c) => {
          setForm({ open: false, c: null });
          if (form.c) update(c);
          else {
            paged.reload();
            setSel(c);
          }
        }}
      />
    </div>
  );
}

