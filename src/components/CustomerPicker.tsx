import { useEffect, useState } from 'react';
import { UserPlus, Check } from 'lucide-react';
import type { Customer } from '../../shared/types';
import { api } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { useFeedback } from './Feedback';
import { Input, SearchBox, Spinner, cx } from './ui';

export function CustomerPicker({ value, onChange }: { value: Customer | null; onChange: (c: Customer | null) => void }) {
  const { money } = useShop();
  const fb = useFeedback();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 200);
  const [list, setList] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [nc, setNc] = useState({ name: '', phone: '' });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api('customers:search', { search: dq })
      .then((r) => alive && setList(r))
      .catch((e) => fb.error(e))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [dq, fb]);

  const create = async () => {
    try {
      const c = await api('customers:save', { name: nc.name, phone: nc.phone, note: '', creditLimit: 0 });
      onChange(c);
      setAdding(false);
      setNc({ name: '', phone: '' });
    } catch (e) {
      fb.error(e);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <SearchBox value={q} onChange={setQ} placeholder="ابحث عن زبون بالاسم أو الهاتف" className="flex-1" />
        <button type="button" className="btn btn-outline" onClick={() => setAdding((a) => !a)}>
          <UserPlus size={16} /> جديد
        </button>
      </div>
      {adding && (
        <div className="flex gap-2 rounded-lg bg-slate-50 p-2">
          <Input placeholder="اسم الزبون" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} autoFocus />
          <Input placeholder="الهاتف" value={nc.phone} onChange={(e) => setNc({ ...nc, phone: e.target.value })} className="w-40" />
          <button type="button" className="btn btn-primary" onClick={create} disabled={nc.name.trim().length < 2}>
            إضافة
          </button>
        </div>
      )}
      <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200">
        {loading && list.length === 0 && (
          <div className="flex justify-center p-4">
            <Spinner />
          </div>
        )}
        {!loading && list.length === 0 && <p className="p-4 text-center text-sm text-slate-400">لا يوجد زبائن</p>}
        {list.map((c) => {
          const over = c.creditLimit > 0 && c.totalDebt >= c.creditLimit;
          return (
            <button
              type="button"
              key={c.id}
              onClick={() => onChange(c)}
              className={cx('flex w-full items-center justify-between border-b border-slate-100 px-3 py-2 text-right text-sm last:border-0 hover:bg-brand-50', value?.id === c.id && 'bg-brand-50')}
            >
              <span className="flex items-center gap-2">
                {value?.id === c.id && <Check size={14} className="text-brand-600" />}
                <b>{c.name}</b>
                <span className="num text-xs text-slate-500">{c.phone}</span>
              </span>
              <span className={cx('num text-xs', c.totalDebt > 0 ? 'font-semibold text-amber-700' : 'text-slate-400', over && 'text-red-600')}>
                {money(c.totalDebt)}
                {c.creditLimit > 0 && ` / ${money(c.creditLimit)}`}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
