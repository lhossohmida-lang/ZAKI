import { useEffect, useRef, useState } from 'react';
import type { Product } from '../../shared/types';
import { api } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { SearchBox, Spinner, cx, numStr } from './ui';

/** Search-as-you-type product picker (keyboard friendly, barcode Enter = exact match). */
export function ProductSearch({ onPick, placeholder = 'ابحث عن منتج أو امسح الباركود…', autoFocus }: { onPick: (p: Product) => void; placeholder?: string; autoFocus?: boolean }) {
  const { money } = useShop();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 150);
  const [rows, setRows] = useState<Product[]>([]);
  const [hi, setHi] = useState(0);
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!dq) return setRows([]);
    let alive = true;
    setLoading(true);
    api('products:list', { search: dq, limit: 12 })
      .then((p) => alive && (setRows(p.rows), setHi(0)))
      .catch(() => undefined)
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [dq]);

  const pick = (p: Product) => {
    onPick(p);
    setQ('');
    setRows([]);
    ref.current?.focus();
  };

  return (
    <div className="relative">
      <SearchBox
        inputRef={ref}
        value={q}
        onChange={setQ}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onKeyDown={async (e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setHi((h) => Math.min(h + 1, rows.length - 1)));
          else if (e.key === 'ArrowUp') (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
          else if (e.key === 'Enter') {
            e.preventDefault();
            const text = e.currentTarget.value.trim(); // DOM value: the scanner guard may have just fixed it
            const byCode = text ? await api('products:byBarcode', { barcode: text }).catch(() => null) : null;
            if (byCode) pick(byCode);
            else if (rows[hi]) pick(rows[hi]);
          }
        }}
      />
      {(rows.length > 0 || loading) && q && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {loading && rows.length === 0 && (
            <div className="flex justify-center p-3">
              <Spinner size={16} />
            </div>
          )}
          {rows.map((p, i) => (
            <button
              type="button"
              key={p.id}
              onMouseDown={(e) => (e.preventDefault(), pick(p))}
              className={cx('flex w-full items-center justify-between px-3 py-2 text-right text-sm hover:bg-brand-50', i === hi && 'bg-brand-50')}
            >
              <span>
                <b>{p.name}</b>
                <span className="mr-2 text-xs text-slate-400">{p.type === 'carton' ? `كرتونة×${p.unitsPerCarton}` : 'وحدة'}</span>
              </span>
              <span className="flex gap-3 text-xs">
                <span className="num text-slate-500">مخزون {numStr(p.stock)}</span>
                <span className="num font-semibold">{money(p.sellingPrice)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
