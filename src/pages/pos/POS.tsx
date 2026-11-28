import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, Camera, HandCoins, Minus, Package, Plus, Printer, ShoppingCart, Trash2, X, Zap } from 'lucide-react';
import type { Product, SaleDetail } from '../../../shared/types';
import { round2 } from '../../../shared/text';
import { api } from '../../lib/api';
import { useBarcodeScanner, useDebounced, useHotkeys } from '../../lib/hooks';
import { useAuth } from '../../auth/AuthContext';
import { useShop } from '../../context/ShopContext';
import { useFeedback } from '../../components/Feedback';
import { NumberInput, SearchBox, Spinner, toNum, numStr, cx } from '../../components/ui';
import { PaymentModal, type PaymentResult } from './PaymentModal';
import { CameraScanner } from './CameraScanner';

interface Line {
  productId: number;
  name: string;
  qty: string;
  price: string;
  basePrice: number;
  stock: number;
}

const CART_KEY = 'shoppos.cart';
const TILE_TONES = [
  'bg-clay-mint text-brand-800',
  'bg-clay-peach text-orange-800',
  'bg-clay-butter text-amber-800',
  'bg-clay-lavender text-violet-800',
  'bg-clay-sky text-sky-800',
];

export function POS() {
  const { can } = useAuth();
  const { money, shop } = useShop();
  const fb = useFeedback();
  const canDiscount = can('sell.discount');
  const canCredit = can('sell.credit');

  const [lines, setLines] = useState<Line[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(CART_KEY) ?? '[]') as Line[];
    } catch {
      return [];
    }
  });
  const [discount, setDiscount] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 150);
  const [results, setResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [hi, setHi] = useState(0);
  const [quick, setQuick] = useState<Product[]>([]);
  const [payMode, setPayMode] = useState<'cash' | 'credit' | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<SaleDetail | null>(null);
  const [camera, setCamera] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const discountRef = useRef<HTMLInputElement>(null);
  const qtyRefs = useRef<Record<number, HTMLInputElement | null>>({});

  useEffect(() => {
    try {
      sessionStorage.setItem(CART_KEY, JSON.stringify(lines));
    } catch {
      /* ignore */
    }
  }, [lines]);

  useEffect(() => {
    api('products:quick').then(setQuick).catch(() => undefined);
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!dq) {
      setResults([]);
      return;
    }
    let alive = true;
    setSearching(true);
    api('products:list', { search: dq, limit: 30 })
      .then((p) => {
        if (alive) {
          setResults(p.rows);
          setHi(0);
        }
      })
      .catch((e) => fb.error(e))
      .finally(() => alive && setSearching(false));
    return () => {
      alive = false;
    };
  }, [dq, fb]);

  const add = useCallback(
    (p: Product, qty = 1) => {
      if (p.stock <= 0 && !shop.allowNegativeStock) {
        fb.error(`«${p.name}» نافد من المخزون`);
        return;
      }
      setLines((ls) => {
        const i = ls.findIndex((l) => l.productId === p.id);
        if (i >= 0) {
          const copy = [...ls];
          copy[i] = { ...copy[i], qty: numStr(toNum(copy[i].qty) + qty) };
          // move to bottom so the last touched line is visible
          const [moved] = copy.splice(i, 1);
          return [...copy, moved];
        }
        return [...ls, { productId: p.id, name: p.name, qty: numStr(qty), price: String(p.sellingPrice), basePrice: p.sellingPrice, stock: p.stock }];
      });
    },
    [fb, shop.allowNegativeStock],
  );

  const scan = useCallback(
    async (code: string) => {
      try {
        const p = await api('products:byBarcode', { barcode: code });
        if (p) add(p);
        else fb.error(`باركود غير معروف: ${code}`);
      } catch (e) {
        fb.error(e);
      }
    },
    [add, fb],
  );
  useBarcodeScanner(scan);

  const onSearchKey = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHi((h) => Math.min(h + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHi((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Escape') {
      setQ('');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const text = e.currentTarget.value.trim(); // DOM value: the scanner guard may have just fixed it
      if (!text) {
        openPay('cash');
        return;
      }
      // qty*code shortcut: "3*6130000001" adds 3
      const m = /^(\d+(?:\.\d+)?)\*(.+)$/.exec(text);
      const qty = m ? parseFloat(m[1]) : 1;
      const code = m ? m[2] : text;
      const byCode = await api('products:byBarcode', { barcode: code }).catch(() => null);
      if (byCode) {
        add(byCode, qty);
        setQ('');
        return;
      }
      const pick = results[hi] ?? (results.length === 1 ? results[0] : null);
      if (pick && dq === text) {
        add(pick, qty);
        setQ('');
      } else if (dq === text && results.length === 0) {
        fb.error('لا يوجد منتج مطابق');
      }
    }
  };

  const subtotal = useMemo(() => round2(lines.reduce((s, l) => s + round2(toNum(l.qty) * toNum(l.price)), 0)), [lines]);
  const disc = Math.min(toNum(discount), subtotal);
  const total = round2(subtotal - disc);
  const count = lines.reduce((s, l) => s + toNum(l.qty), 0);

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLine = (i: number) => setLines((ls) => ls.filter((_, j) => j !== i));

  const clear = async (ask = true) => {
    if (ask && lines.length && !(await fb.confirm({ title: 'إفراغ السلة', message: 'حذف كل الأصناف من السلة؟', danger: true, confirmText: 'إفراغ' }))) return;
    setLines([]);
    setDiscount('');
    searchRef.current?.focus();
  };

  const openPay = (mode: 'cash' | 'credit') => {
    if (!lines.length) return fb.info('السلة فارغة');
    if (lines.some((l) => toNum(l.qty) <= 0)) return fb.error('توجد كمية غير صالحة في السلة');
    if (mode === 'credit' && !canCredit) return fb.error('ليست لديك صلاحية البيع بالكريدي');
    setPayMode(mode);
  };

  const confirmSale = async (r: PaymentResult) => {
    setBusy(true);
    try {
      const sale = await api('sales:create', {
        items: lines.map((l) => ({ productId: l.productId, qty: toNum(l.qty), unitPrice: toNum(l.price) })),
        discount: disc,
        method: r.method,
        cashReceived: r.cashReceived,
        customerId: r.customer?.id ?? null,
      });
      setPayMode(null);
      setLast(sale);
      setLines([]);
      setDiscount('');
      fb.success(`تم البيع — وصل رقم ${sale.receiptNo}`);
      api('products:quick').then(setQuick).catch(() => undefined);
      const printer = (await api('settings:get', { key: 'printer' }).catch(() => null)) as { autoPrint?: boolean } | null;
      if (printer?.autoPrint !== false) {
        api('print:receipt', { saleId: sale.id }).catch((e) => fb.error(`البيع مسجّل لكن الطباعة فشلت: ${(e as Error).message}`));
      }
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
      setTimeout(() => searchRef.current?.focus(), 50);
    }
  };

  useHotkeys({
    F1: () => searchRef.current?.focus(),
    F2: () => {
      const lastLine = lines[lines.length - 1];
      if (lastLine) qtyRefs.current[lastLine.productId]?.focus();
    },
    F4: () => canDiscount && discountRef.current?.focus(),
    Enter: (e) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('input, textarea, select, button, [contenteditable="true"]') && !payMode) openPay('cash');
    },
    F10: () => !payMode && openPay('credit'),
    F8: () => !payMode && void clear(),
    F6: () => setCamera(true),
  });

  const list = dq ? results : quick;

  return (
    <div className="flex h-full min-h-0">
      {/* products side */}
      <section className="flex min-w-0 flex-1 flex-col p-4">
        <div className="mb-3 flex gap-2">
          <SearchBox
            inputRef={searchRef}
            value={q}
            onChange={setQ}
            onKeyDown={onSearchKey}
            placeholder="ابحث بالاسم أو امسح الباركود… (F1)   مثال: 3*باركود"
            className="flex-1"
          />
          <button className="btn btn-outline" onClick={() => setCamera(true)} title="كاميرا (F6)">
            <Camera size={18} />
          </button>
        </div>
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-500">
          {dq ? (
            <>
              {searching && <Spinner size={12} />} نتائج البحث ({results.length})
            </>
          ) : (
            <>
              <Zap size={13} /> أزرار سريعة
            </>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {list.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-400">
              <Package size={36} />
              <p className="text-sm">{dq ? 'لا نتائج' : 'ابحث عن منتج أو امسح الباركود. فعّل «زر سريع» للمنتجات الأكثر بيعاً.'}</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 p-1 lg:grid-cols-3 2xl:grid-cols-4">
              {list.map((p, i) => (
                <button
                  key={p.id}
                  onClick={() => {
                    add(p);
                    searchRef.current?.focus();
                  }}
                  className={cx(
                    'card flex flex-col items-start gap-1 rounded-3xl p-4 text-right transition hover:-translate-y-0.5 active:translate-y-0.5 active:shadow-clay-pressed',
                    dq && i === hi && 'ring-2 ring-brand-400/70',
                  )}
                >
                  <span className={cx('clay-bubble mb-1 h-10 w-10 rounded-xl', TILE_TONES[p.id % TILE_TONES.length])}>
                    <Package size={19} />
                  </span>
                  <span className="line-clamp-2 text-sm font-semibold leading-snug">{p.name}</span>
                  <span className="num text-base font-bold text-brand-700">{money(p.sellingPrice)}</span>
                  <span className={cx('text-[11px]', p.stock <= 0 ? 'text-red-600' : p.stock <= p.minStock ? 'text-amber-600' : 'text-slate-400')}>
                    المخزون: <span className="num">{numStr(p.stock)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-500">
          <span><span className="kbd">F1</span> بحث</span>
          <span><span className="kbd">F2</span> كمية آخر صنف</span>
          {canDiscount && <span><span className="kbd">F4</span> خصم</span>}
          <span><span className="kbd">Enter</span> تأكيد البيع</span>
          {canCredit && <span><span className="kbd">F10</span> كريدي</span>}
          <span><span className="kbd">F8</span> إفراغ</span>
          <span><span className="kbd">F6</span> كاميرا</span>
        </div>
      </section>

      {/* cart side */}
      <aside className="my-3 me-3 flex w-[440px] shrink-0 flex-col overflow-hidden rounded-clay bg-clay-surface shadow-clay">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="flex items-center gap-2 font-bold">
            <ShoppingCart size={18} /> السلة
            <span className="badge bg-brand-50 text-brand-700">{numStr(count)}</span>
          </h2>
          {lines.length > 0 && (
            <button className="btn btn-ghost btn-sm text-red-600" onClick={() => clear()}>
              <Trash2 size={14} /> إفراغ
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto" data-test="cart">
          {lines.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-300">
              <ShoppingCart size={48} />
              <span className="text-sm text-slate-400">السلة فارغة</span>
            </div>
          ) : (
            lines.map((l, i) => {
              const lineTotal = round2(toNum(l.qty) * toNum(l.price));
              const short = toNum(l.qty) > l.stock;
              return (
                <div key={l.productId} className="border-b border-slate-100 px-4 py-2.5">
                  <div className="mb-1.5 flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold leading-snug">{l.name}</span>
                    <button className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => removeLine(i)}>
                      <X size={15} />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center">
                      <button className="btn btn-outline btn-sm h-8 w-8 rounded-full p-0" onClick={() => setLine(i, { qty: numStr(Math.max(0, toNum(l.qty) - 1)) })}>
                        <Minus size={13} />
                      </button>
                      <NumberInput
                        ref={(el) => (qtyRefs.current[l.productId] = el)}
                        value={l.qty}
                        onChange={(v) => setLine(i, { qty: v })}
                        onKeyDown={(e) => e.key === 'Enter' && searchRef.current?.focus()}
                        className="mx-1 w-14 px-1 py-1 text-center"
                      />
                      <button className="btn btn-outline btn-sm h-8 w-8 rounded-full p-0" onClick={() => setLine(i, { qty: numStr(toNum(l.qty) + 1) })}>
                        <Plus size={13} />
                      </button>
                    </div>
                    <span className="text-xs text-slate-400">×</span>
                    {canDiscount ? (
                      <NumberInput value={l.price} onChange={(v) => setLine(i, { price: v })} className={cx('w-24 px-2 py-1', toNum(l.price) !== l.basePrice && 'border-amber-400 bg-amber-50')} />
                    ) : (
                      <span className="num w-24 text-sm">{money(toNum(l.price))}</span>
                    )}
                    <span className="num mr-auto text-sm font-bold">{money(lineTotal)}</span>
                  </div>
                  {short && <div className="mt-1 text-[11px] text-amber-600">تنبيه: المخزون المسجّل {numStr(l.stock)} فقط</div>}
                </div>
              );
            })
          )}
        </div>

        <div className="space-y-2 border-t border-slate-200 bg-slate-50 p-4">
          <div className="flex justify-between text-sm">
            <span className="text-slate-500">المجموع</span>
            <span className="num font-semibold">{money(subtotal)}</span>
          </div>
          {canDiscount && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-slate-500">الخصم (F4)</span>
              <NumberInput ref={discountRef} value={discount} onChange={setDiscount} className="w-32 px-2 py-1" placeholder="0" />
            </div>
          )}
          <div className="clay-dark flex items-end justify-between px-5 py-4">
            <span className="text-sm">الإجمالي</span>
            <span className="num text-3xl font-bold" data-test="cart-total">
              {money(total)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn btn-primary col-span-1 py-3 text-base" onClick={() => openPay('cash')} disabled={!lines.length} data-test="pay-cash">
              <Banknote size={18} /> نقدي <span className="kbd bg-white/20 text-white">Enter</span>
            </button>
            <button className="btn btn-butter col-span-1 py-3 text-base" onClick={() => openPay('credit')} disabled={!lines.length || !canCredit}>
              <HandCoins size={18} /> كريدي <span className="kbd bg-white/20 text-white">F10</span>
            </button>
          </div>
          {last && (
            <div className="flex items-center justify-between rounded-2xl bg-clay-mint px-3 py-2 text-xs text-emerald-900 shadow-clay-sm">
              <span>
                آخر بيع <b className="num">#{last.receiptNo}</b> — {money(last.total)}
                {last.changeGiven > 0 && (
                  <>
                    {' '}
                    · الباقي <b className="num">{money(last.changeGiven)}</b>
                  </>
                )}
              </span>
              <button className="btn btn-sm btn-outline" onClick={() => api('print:receipt', { saleId: last.id }).then(() => fb.success('أُرسل للطابعة')).catch(fb.error)}>
                <Printer size={13} /> طباعة
              </button>
            </div>
          )}
        </div>
      </aside>

      <PaymentModal open={!!payMode} mode={payMode ?? 'cash'} total={total} busy={busy} onClose={() => setPayMode(null)} onConfirm={confirmSale} />
      <CameraScanner open={camera} onClose={() => setCamera(false)} onCode={scan} />
    </div>
  );
}
