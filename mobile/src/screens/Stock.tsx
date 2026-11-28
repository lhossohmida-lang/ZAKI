// Stock: browse products, enter stock by hand or from an invoice photo (Gemini), follow the requests.
// Entries go to shops/{uid}/inbox; the PC turns each one into a real purchase (stock + weighted cost).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera as CameraIcon, CheckCircle2, Clock, Plus, Printer, ScanBarcode, Search, Send, Trash2, XCircle } from 'lucide-react';
import { addDoc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import type { CloudProduct, InboxDoc, InboxStockLine } from '../../../shared/cloudConfig';
import { normalizeSearch } from '../../../shared/text';
import { errText, shopCol } from '../firebase';
import { useData } from '../data';
import { imageToBase64, matchProduct, readInvoice, suggestProducts } from '../gemini';
import { cx, Empty, ErrorBox, Header, Spinner } from '../ui';

type View = 'list' | 'entry' | 'requests';
interface Line extends InboxStockLine {
  key: string;
  fromInvoice?: string; // name as written on the invoice
}
const key = () => Math.random().toString(36).slice(2, 9);
const num = (s: string) => Number(String(s).replace(',', '.')) || 0;

function ProductPicker({ products, onPick, placeholder }: { products: CloudProduct[]; onPick: (p: CloudProduct | null, typed: string) => void; placeholder: string }) {
  const [q, setQ] = useState('');
  const hits = useMemo(() => {
    const n = normalizeSearch(q);
    if (!n) return [];
    return products.filter((p) => normalizeSearch(`${p.name} ${p.barcode} ${p.barcodes?.join(' ')}`).includes(n)).slice(0, 8);
  }, [q, products]);
  return (
    <div className="relative">
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute right-3 top-3 text-slate-400" />
        <input className="input pr-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} />
      </div>
      {q && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-2xl bg-clay-surface p-1 shadow-clay">
          {hits.map((p) => (
            <button key={p.id} className="flex w-full justify-between rounded-xl px-3 py-2 text-right text-sm hover:bg-clay-mint" onClick={() => (onPick(p, q), setQ(''))}>
              <span className="truncate">{p.name}</span>
              <span className="num text-xs text-slate-500">مخزون {p.stock}</span>
            </button>
          ))}
          <button className="w-full rounded-xl px-3 py-2 text-right text-sm text-brand-700 hover:bg-clay-mint" onClick={() => (onPick(null, q), setQ(''))}>
            <Plus size={13} className="inline" /> منتج جديد: «{q}»
          </button>
        </div>
      )}
    </div>
  );
}

function Entry({ products, onSent }: { products: CloudProduct[]; onSent: () => void }) {
  const { uid, money } = useData();
  const [lines, setLines] = useState<Line[]>([]);
  const [supplier, setSupplier] = useState('');
  const [source, setSource] = useState<'manual' | 'invoice'>('manual');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const add = (p: CloudProduct | null, typed: string) =>
    setLines((l) => [
      ...l,
      p
        ? { key: key(), productId: p.id, name: p.name, barcode: p.barcode, category: p.category, qty: 1, unitCost: p.cost, sellPrice: null }
        : { key: key(), productId: null, name: typed.trim(), barcode: '', category: '', qty: 1, unitCost: 0, sellPrice: 0 },
    ]);
  const upd = (k: string, patch: Partial<Line>) => setLines((l) => l.map((x) => (x.key === k ? { ...x, ...patch } : x)));

  const productSuggestions = useMemo(
    () => new Map(lines.filter((line) => line.fromInvoice && !line.productId).map((line) => [line.key, suggestProducts({ name: line.name }, products)])),
    [lines, products],
  );

  const fromImage = async (b64: string) => {
    setBusy('read');
    setErr('');
    try {
      const inv = await readInvoice(uid, b64);
      if (!inv.lines.length) throw new Error('لم أجد أسطر منتجات في الصورة');
      setSupplier(inv.supplier);
      setSource('invoice');
      setLines(
        inv.lines.map((l) => {
          const p = matchProduct(l, products);
          return p
            ? { key: key(), productId: p.id, name: p.name, barcode: p.barcode, category: p.category, qty: l.qty, unitCost: l.unitPrice, sellPrice: null, fromInvoice: l.name }
            : { key: key(), productId: null, name: l.name, barcode: l.barcode, category: '', qty: l.qty, unitCost: l.unitPrice, sellPrice: Math.round(l.unitPrice * 1.2), fromInvoice: l.name };
        }),
      );
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };
  const photo = async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        const p = await Camera.getPhoto({ resultType: CameraResultType.DataUrl, source: CameraSource.Prompt, quality: 80, width: 1600, promptLabelHeader: 'صورة الفاتورة', promptLabelPhoto: 'من المعرض', promptLabelPicture: 'التقاط صورة', promptLabelCancel: 'إلغاء' });
        if (p.dataUrl) await fromImage(p.dataUrl.split(',')[1]);
      } catch (e) {
        if (!/cancel/i.test(String(e))) setErr(errText(e));
      }
    } else fileRef.current?.click();
  };

  const send = async (printLabels = false) => {
    setErr('');
    const bad = lines.find((l) => !l.name || l.qty <= 0);
    if (bad) return setErr(`تحقق من السطر «${bad.name || 'بدون اسم'}»: الكمية مطلوبة`);
    setBusy('send');
    try {
      const doc: InboxDoc = {
        type: 'stock_in',
        status: 'pending',
        source,
        supplier: supplier.trim(),
        note: '',
        createdAt: new Date().toISOString(),
        items: lines.map(({ productId, name, barcode, category, qty, unitCost, sellPrice }) => ({ productId, name, barcode, category, qty, unitCost, sellPrice: sellPrice || null })),
        printLabels,
      };
      await addDoc(shopCol(uid, 'inbox'), doc);
      setLines([]);
      setSupplier('');
      setSource('manual');
      onSent();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };

  const total = lines.reduce((s, l) => s + l.qty * l.unitCost, 0);
  return (
    <div className="space-y-3">
      <button className="btn btn-butter w-full py-3 text-base" onClick={photo} disabled={!!busy} data-test="invoice-photo">
        {busy === 'read' ? <Spinner /> : <CameraIcon size={20} />} {busy === 'read' ? 'Gemini يقرأ الفاتورة…' : 'تصوير فاتورة وإدخالها تلقائياً'}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) await fromImage(await imageToBase64(f));
        }}
      />
      <ProductPicker products={products} onPick={add} placeholder="أو أضف منتجاً يدوياً: اكتب الاسم أو الباركود" />
      <ErrorBox text={err} />
      {lines.length === 0 ? (
        <Empty text="لا أسطر بعد. صوّر فاتورة المورد أو أضف المنتجات يدوياً." />
      ) : (
        <>
          <input className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="اسم المورد (اختياري)" />
          {lines.map((l) => (
            <div key={l.key} className={cx('card space-y-2 p-3', !l.productId && 'ring-2 ring-amber-300')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  {l.productId ? (
                    <div className="truncate font-bold">{l.name}</div>
                  ) : (
                    <>
                      <span className="badge bg-clay-butter">منتج جديد</span>
                      <input className="input mt-1" value={l.name} onChange={(e) => upd(l.key, { name: e.target.value })} />
                    </>
                  )}
                  {l.fromInvoice && l.fromInvoice !== l.name && <div className="text-[11px] text-slate-500">في الفاتورة: {l.fromInvoice}</div>}
                </div>
                <button className="p-1 text-slate-400" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}>
                  <Trash2 size={16} />
                </button>
              </div>
              {l.fromInvoice && !l.productId && (productSuggestions.get(l.key)?.length ?? 0) > 0 && (
                <div className="rounded-2xl bg-clay-sky/70 p-2.5">
                  <div className="mb-1 text-xs font-bold text-brand-900">منتجات مشابهة في المخزون — اختر المطابق</div>
                  <div className="space-y-1">
                    {productSuggestions.get(l.key)!.map(({ product: p, score }) => (
                      <button
                        key={p.id}
                        type="button"
                        className="flex w-full items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2 text-right text-xs hover:bg-white"
                        onClick={() => upd(l.key, { productId: p.id, name: p.name, category: p.category, barcode: l.barcode || p.barcode || '', sellPrice: null })}
                      >
                        <span className="min-w-0 flex-1 truncate font-semibold">{p.name}<span className="mr-1 font-normal text-slate-500">({Math.round(score * 100)}٪)</span></span>
                        <span className="num whitespace-nowrap text-slate-500">مخزون {p.stock} · {money(p.price)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {l.fromInvoice && (
                <ProductPicker products={products} placeholder="ليس هذا المنتج؟ ابحث عن الصحيح" onPick={(p, typed) => upd(l.key, p ? { productId: p.id, name: p.name, category: p.category, barcode: l.barcode || p.barcode || '' } : { productId: null, name: typed })} />
              )}
              <label className="block text-[11px] text-slate-500">
                <span className="flex items-center gap-1"><ScanBarcode size={13} /> باركود المنتج (من الوصل أو أدخله هنا)</span>
                <input className="input num mt-0.5" dir="ltr" value={l.barcode} onChange={(e) => upd(l.key, { barcode: e.target.value })} placeholder="اكتب أو الصق الباركود" />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-[11px] text-slate-500">
                  الكمية (وحدات)
                  <input className="input num mt-0.5" inputMode="decimal" value={String(l.qty)} onChange={(e) => upd(l.key, { qty: num(e.target.value) })} />
                </label>
                <label className="text-[11px] text-slate-500">
                  سعر الشراء
                  <input className="input num mt-0.5" inputMode="decimal" value={String(l.unitCost)} onChange={(e) => upd(l.key, { unitCost: num(e.target.value) })} />
                </label>
                <label className="text-[11px] text-slate-500">
                  سعر البيع {l.productId ? '(اختياري)' : ''}
                  <input className="input num mt-0.5" inputMode="decimal" value={l.sellPrice == null ? '' : String(l.sellPrice)} onChange={(e) => upd(l.key, { sellPrice: e.target.value === '' ? null : num(e.target.value) })} />
                </label>
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between px-1 text-sm">
            <span className="text-slate-500">
              <span className="num">{lines.length}</span> سطر
            </span>
            <b className="num">المجموع: {money(total)}</b>
          </div>
          <button className="btn btn-primary w-full py-3 text-base" onClick={() => void send(false)} disabled={!!busy} data-test="send-stock">
            {busy === 'send' ? <Spinner /> : <Send size={18} />} إرسال إلى الحاسوب
          </button>
          <button className="btn btn-outline w-full py-3" onClick={() => void send(true)} disabled={!!busy} data-test="send-stock-print">
            {busy === 'send' ? <Spinner /> : <Printer size={18} />} إرسال وطباعة ملصقات المنتجات
          </button>
          <p className="text-center text-[11px] text-slate-500">تصل الملصقات للحاسوب المتصل والمفتوح، ويطبعها من الطابعة المحددة فيه: ملصق سعر/باركود واحد لكل منتج.</p>
        </>
      )}
    </div>
  );
}

function Requests() {
  const { uid } = useData();
  const [rows, setRows] = useState<(InboxDoc & { id: string })[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(
    () =>
      onSnapshot(
        query(shopCol(uid, 'inbox'), orderBy('createdAt', 'desc'), limit(30)),
        (s) => setRows(s.docs.map((d) => ({ id: d.id, ...(d.data() as InboxDoc) }))),
        (e) => setErr(errText(e)),
      ),
    [uid],
  );
  if (err) return <ErrorBox text={err} />;
  if (!rows) return <Spinner />;
  if (!rows.length) return <Empty text="لم ترسل أي إدخال بعد" />;
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.id} className="card p-3 text-sm">
          <div className="flex items-center justify-between">
            <b>{(r as { type: string }).type === 'sale' ? `بيع من الهاتف — ${(r as { byName?: string }).byName ?? ''}` : r.supplier || (r.source === 'invoice' ? 'فاتورة مصوّرة' : 'إدخال يدوي')}{(r as { byName?: string }).byName && (r as { type: string }).type !== 'sale' ? ` — ${(r as { byName?: string }).byName}` : ''}</b>
            {r.status === 'pending' && (
              <span className="badge bg-clay-butter">
                <Clock size={12} /> في انتظار الحاسوب
              </span>
            )}
            {r.status === 'done' && (
              <span className="badge bg-emerald-50 text-emerald-700">
                <CheckCircle2 size={12} /> تم
              </span>
            )}
            {r.status === 'error' && (
              <span className="badge bg-red-50 text-red-700">
                <XCircle size={12} /> خطأ
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            <span className="num" dir="ltr">{new Date(r.createdAt).toLocaleString('fr-DZ', { dateStyle: 'short', timeStyle: 'short' })}</span> · <span className="num">{r.items.length}</span> سطر
          </div>
          {r.result && <div className={cx('mt-1 text-xs', r.status === 'error' ? 'text-red-700' : 'text-emerald-700')}>{r.result}</div>}
          {r.printStatus === 'pending' && <div className="mt-1 text-xs text-amber-800">أُضيفت المنتجات؛ ينتظر أمر الطباعة الحاسوب.</div>}
          {r.printStatus === 'printed' && <div className="mt-1 text-xs text-emerald-700">{r.printResult || 'أرسل الحاسوب الملصقات إلى الطابعة.'}</div>}
          {r.printStatus === 'error' && <div className="mt-1 text-xs text-red-700">تعذرت الطباعة: {r.printResult || 'تحقق من الطابعة في الحاسوب.'}</div>}
        </div>
      ))}
    </div>
  );
}

export default function Stock() {
  const { products, reloadProducts, money } = useData();
  const [view, setView] = useState<View>('list');
  const [list, setList] = useState<CloudProduct[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'low' | 'out'>('all');

  useEffect(() => {
    products()
      .then(setList)
      .catch((e) => setErr(errText(e)));
  }, [products]);

  const shown = useMemo(() => {
    const n = normalizeSearch(q);
    return (list ?? [])
      .filter((p) => (!n || normalizeSearch(`${p.name} ${p.category} ${p.barcode}`).includes(n)) && (filter === 'out' ? p.stock <= 0 : filter === 'low' ? p.stock > 0 && p.stock <= p.minStock : true))
      .slice(0, 300);
  }, [list, q, filter]);

  return (
    <>
      <Header title="المخزون" sub={list ? `${list.length} منتج` : undefined} />
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-clay-sunken p-1 shadow-clay-inset">
          {(
            [
              ['list', 'المنتجات'],
              ['entry', 'إدخال مخزون'],
              ['requests', 'الطلبات'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} onClick={() => setView(v)} className={cx('rounded-xl py-2 text-sm font-bold', view === v ? 'bg-clay-surface shadow-clay-sm' : 'text-slate-500')}>
              {l}
            </button>
          ))}
        </div>
        <ErrorBox text={err} />
        {view === 'list' && (
          <>
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث بالاسم أو الفئة أو الباركود" />
            <div className="flex gap-2">
              {(
                [
                  ['all', 'الكل'],
                  ['low', 'منخفض'],
                  ['out', 'نافد'],
                ] as const
              ).map(([f, l]) => (
                <button key={f} className={cx('btn btn-sm flex-1', filter === f ? 'btn-primary' : 'btn-outline')} onClick={() => setFilter(f)}>
                  {l}
                </button>
              ))}
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  reloadProducts();
                  setList(null);
                  products().then(setList).catch((e) => setErr(errText(e)));
                }}
              >
                تحديث
              </button>
            </div>
            {!list && !err && <Spinner />}
            {list?.length === 0 && <Empty text="لا منتجات بعد (الحاسوب يرفعها عند أول مزامنة)" />}
            {shown.map((p) => (
              <div key={p.id} className="card flex items-center justify-between p-3">
                <div className="min-w-0">
                  <div className="truncate font-semibold">{p.name}</div>
                  <div className="num text-xs text-slate-500">
                    {money(p.price)} · {p.category}
                  </div>
                </div>
                <span className={cx('badge num', p.stock <= 0 ? 'bg-red-50 text-red-700' : p.stock <= p.minStock ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700')}>{p.stock}</span>
              </div>
            ))}
          </>
        )}
        {view === 'entry' && (list ? <Entry products={list} onSent={() => setView('requests')} /> : <Spinner />)}
        {view === 'requests' && <Requests />}
      </div>
    </>
  );
}
