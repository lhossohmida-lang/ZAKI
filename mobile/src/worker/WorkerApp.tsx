// «shop عامل»: the worker's phone app. Paired from the PC (QR). Sells and adds products;
// every operation becomes, on the PC, a real sale / product under this worker's name and permissions.
// Works offline: Firestore queues the writes and sends them when the connection comes back.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { doc, getDoc, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import { CheckCircle2, Clock, LogOut, Minus, PackagePlus, Plus, Printer, QrCode, ReceiptText, ScanBarcode, ShoppingCart, Trash2, XCircle } from 'lucide-react';
import type { CloudProduct, InboxDoc, InboxSaleDoc, PairingPayload } from '../../../shared/cloudConfig';
import { formatMoneyPlain, normalizeBarcode, normalizeSearch } from '../../../shared/text';
import { auth, errText, shopCol, shopDoc } from '../firebase';
import { todayIso } from '../data';
import { cx, Empty, ErrorBox, Header, Spinner } from '../ui';
import { CameraScanner } from './Scanner';

const PAIR_KEY = 'shop.worker.pair';
interface Pair {
  shop: string;
  shopName: string;
  worker: string;
}
const readPair = (): Pair | null => {
  try {
    return JSON.parse(localStorage.getItem(PAIR_KEY) ?? 'null') as Pair | null;
  } catch {
    return null;
  }
};

function decodePairing(text: string): PairingPayload {
  const t = text.trim();
  if (!t.startsWith('SHOPPOS1:')) throw new Error('هذا ليس رمز ربط من برنامج الحاسوب');
  const b64 = t.slice(9).replace(/-/g, '+').replace(/_/g, '/');
  const json = decodeURIComponent(
    Array.from(atob(b64))
      .map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'))
      .join(''),
  );
  const p = JSON.parse(json) as PairingPayload;
  if (p.v !== 1 || !p.s || !p.e || !p.p) throw new Error('رمز ربط غير صالح');
  return p;
}

// ───────────── pairing ─────────────
function PairScreen({ onPaired }: { onPaired: (p: Pair) => void }) {
  const [scan, setScan] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pairWith = useCallback(
    async (code: string) => {
      setScan(false);
      setBusy(true);
      setErr('');
      try {
        const p = decodePairing(code);
        await signInWithEmailAndPassword(auth, p.e, p.p);
        const pair = { shop: p.s, shopName: p.n, worker: p.w };
        localStorage.setItem(PAIR_KEY, JSON.stringify(pair));
        onPaired(pair);
      } catch (e) {
        setErr(errText(e));
      } finally {
        setBusy(false);
      }
    },
    [onPaired],
  );
  return (
    <div className="flex min-h-full flex-col justify-center gap-5 p-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="clay-bubble h-20 w-20 rounded-[28px] bg-clay-butter text-amber-900">
          <ShoppingCart size={38} />
        </div>
        <h1 className="text-2xl font-bold">shop — تطبيق العامل</h1>
        <p className="text-sm text-slate-500">اطلب من المدير «ربط هاتف» في برنامج الحاسوب (الإعدادات ← السحابة ← هواتف العمال) ثم امسح الرمز.</p>
      </div>
      <button className="btn btn-primary w-full py-4 text-base" onClick={() => setScan(true)} disabled={busy}>
        {busy ? <Spinner /> : <QrCode size={22} />} مسح رمز الربط
      </button>
      <form
        className="card space-y-2 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void pairWith(text);
        }}
      >
        <label className="label">أو الصق رمز الربط النصي</label>
        <textarea className="input h-20 text-[11px]" dir="ltr" value={text} onChange={(e) => setText(e.target.value)} placeholder="SHOPPOS1:…" data-test="pair-text" />
        <button className="btn btn-outline w-full" disabled={busy || !text.trim()}>
          ربط
        </button>
      </form>
      <ErrorBox text={err} />
      {scan && <CameraScanner title="امسح رمز الربط" onCode={pairWith} onClose={() => setScan(false)} />}
    </div>
  );
}

// ───────────── data ─────────────
interface Info {
  shopName: string;
  currency: string;
  decimals: number;
}
type MyDoc = (InboxSaleDoc | (InboxDoc & { by: string; day: string; byName: string })) & { id: string; printStatus?: InboxDoc['printStatus']; printResult?: string };

function useWorkerData(shop: string, uid: string) {
  const [products, setProducts] = useState<CloudProduct[] | null>(null);
  const [mine, setMine] = useState<MyDoc[]>([]);
  const [info, setInfo] = useState<Info>({ shopName: '', currency: 'DA', decimals: 2 });
  const [err, setErr] = useState('');
  useEffect(() => {
    getDoc(shopDoc(shop, 'public', 'info'))
      .then((s) => s.exists() && setInfo(s.data() as Info))
      .catch(() => undefined);
    const u1 = onSnapshot(
      shopCol(shop, 'products'),
      (s) => setProducts(s.docs.map((d) => d.data() as CloudProduct).sort((a, b) => a.name.localeCompare(b.name, 'ar'))),
      (e) => setErr(errText(e)),
    );
    // equality filters only → no composite index needed; the rules allow reading only own requests
    const u2 = onSnapshot(
      query(shopCol(shop, 'inbox'), where('by', '==', uid), where('day', '==', todayIso())),
      (s) => setMine(s.docs.map((d) => ({ ...(d.data() as MyDoc), id: d.id })).sort((a, b) => b.createdAt.localeCompare(a.createdAt))),
      (e) => setErr(errText(e)),
    );
    return () => (u1(), u2());
  }, [shop, uid]);
  // stock shown = PC stock − my sales not yet applied by the PC
  const pendingQty = useMemo(() => {
    const m = new Map<number, number>();
    for (const d of mine) if (d.type === 'sale' && d.status === 'pending') for (const i of d.items as InboxSaleDoc['items']) m.set(i.productId, (m.get(i.productId) ?? 0) + i.qty);
    return m;
  }, [mine]);
  const money = (n: number) => '⁦' + formatMoneyPlain(n, info.decimals, info.currency) + '⁩';
  return { products, mine, info, err, pendingQty, money };
}

// ───────────── selling ─────────────
interface CartLine {
  p: CloudProduct;
  qty: number;
}

function Sell({ shop, uid, worker, d }: { shop: string; uid: string; worker: string; d: ReturnType<typeof useWorkerData> }) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [q, setQ] = useState('');
  const [scan, setScan] = useState(false);
  const [pay, setPay] = useState(false);
  const [cash, setCash] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const products = d.products ?? [];
  const hits = useMemo(() => {
    const n = normalizeSearch(q);
    return n ? products.filter((p) => normalizeSearch(`${p.name} ${p.barcode} ${p.barcodes?.join(' ')}`).includes(n)).slice(0, 8) : [];
  }, [q, products]);
  const stockOf = (p: CloudProduct) => p.stock - (d.pendingQty.get(p.id) ?? 0);
  const add = (p: CloudProduct) => {
    setCart((c) => (c.some((x) => x.p.id === p.id) ? c.map((x) => (x.p.id === p.id ? { ...x, qty: x.qty + 1 } : x)) : [...c, { p, qty: 1 }]));
    setQ('');
    setMsg('');
    setErr('');
  };
  const onBarcode = useCallback(
    (code: string) => {
      setScan(false);
      if (!d.products) {
        setErr('قائمة المنتجات ما زالت تُحمَّل — انتظر لحظة ثم أعد المسح');
        return;
      }
      setErr('');
      const scanned = normalizeBarcode(code);
      const p = products.find((x) => [x.barcode, ...(x.barcodes ?? [])].some((b) => normalizeBarcode(b) === scanned));
      if (p) add(p);
      else setErr(`لا يوجد منتج بالباركود ${code}`);
    },
    [products], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const total = cart.reduce((s, l) => s + l.qty * l.p.price, 0);
  const received = Number(cash.replace(',', '.')) || 0;

  const confirm = (e?: FormEvent) => {
    e?.preventDefault();
    if (!cart.length) return;
    if (received < total) return setErr('المبلغ المستلم أقل من الإجمالي');
    const ref = doc(shopCol(shop, 'inbox'));
    const sale: InboxSaleDoc = {
      type: 'sale',
      status: 'pending',
      source: 'manual',
      supplier: '',
      note: '',
      createdAt: new Date().toISOString(),
      day: todayIso(),
      by: uid,
      byName: worker,
      items: cart.map((l) => ({ productId: l.p.id, name: l.p.name, qty: l.qty, unitPrice: l.p.price })),
      cashReceived: received,
    };
    // not awaited: offline, Firestore keeps it and sends it later
    setDoc(ref, sale).catch((x) => setErr(errText(x)));
    setMsg(`تم البيع ✔ الباقي للزبون: ${d.money(received - total)}${navigator.onLine ? '' : ' — سيُرسل للحاسوب عند عودة الإنترنت'}`);
    setCart([]);
    setPay(false);
    setCash('');
    setErr('');
  };

  return (
    <div className="space-y-3 p-4">
      <div className="flex gap-2">
        <input className="input flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث عن منتج بالاسم أو الباركود" data-test="sell-search" />
        <button className="btn btn-butter" onClick={() => setScan(true)} title="مسح بالكاميرا" disabled={!d.products}>
          {d.products ? <ScanBarcode size={20} /> : <Spinner size={18} />}
        </button>
      </div>
      {hits.length > 0 && (
        <div className="card divide-y divide-slate-200/60 p-1">
          {hits.map((p) => (
            <button key={p.id} className="flex w-full items-center justify-between px-3 py-2.5 text-right" onClick={() => add(p)}>
              <span className="min-w-0 truncate font-semibold">{p.name}</span>
              <span className="text-xs">
                <b className="num">{d.money(p.price)}</b> <span className={cx('num', stockOf(p) <= 0 ? 'text-red-600' : 'text-slate-500')}>({stockOf(p)})</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {!d.products && <Spinner />}
      <ErrorBox text={err || d.err} />
      {msg && <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800" data-test="sale-msg">{msg}</div>}
      {cart.length === 0 ? (
        <Empty text="السلة فارغة — ابحث عن منتج أو امسح باركوده بالكاميرا" />
      ) : (
        <>
          {cart.map((l) => (
            <div key={l.p.id} className="card flex items-center gap-2 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{l.p.name}</div>
                <div className="num text-xs text-slate-500">{d.money(l.p.price)}</div>
              </div>
              <button className="clay-bubble h-9 w-9 rounded-xl bg-clay-surface" onClick={() => setCart((c) => c.map((x) => (x.p.id === l.p.id ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}>
                <Minus size={16} />
              </button>
              <span className="num w-8 text-center font-bold">{l.qty}</span>
              <button className="clay-bubble h-9 w-9 rounded-xl bg-clay-surface" onClick={() => setCart((c) => c.map((x) => (x.p.id === l.p.id ? { ...x, qty: x.qty + 1 } : x)))}>
                <Plus size={16} />
              </button>
              <button className="p-1 text-slate-400" onClick={() => setCart((c) => c.filter((x) => x.p.id !== l.p.id))}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <div className="clay-dark flex items-center justify-between p-4">
            <span>الإجمالي</span>
            <b className="num text-2xl" data-test="sell-total">{d.money(total)}</b>
          </div>
          {!pay ? (
            <button className="btn btn-primary w-full py-3 text-base" onClick={() => (setPay(true), setCash(String(total)))} data-test="sell-pay">
              <ShoppingCart size={18} /> الدفع نقداً
            </button>
          ) : (
            <form className="card space-y-2 p-4" onSubmit={confirm}>
              <label className="label">المبلغ المستلم من الزبون</label>
              <input className="input num text-lg" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} autoFocus data-test="sell-cash" />
              <div className="flex justify-between text-sm">
                <span>الباقي</span>
                <b className="num">{d.money(Math.max(0, received - total))}</b>
              </div>
              <button className="btn btn-primary w-full py-3" data-test="sell-confirm">
                <CheckCircle2 size={18} /> تأكيد البيع
              </button>
            </form>
          )}
        </>
      )}
      {scan && <CameraScanner title="امسح باركود المنتج" onCode={onBarcode} onClose={() => setScan(false)} />}
    </div>
  );
}

// ───────────── adding products / stock ─────────────
function AddProduct({ shop, uid, worker, d }: { shop: string; uid: string; worker: string; d: ReturnType<typeof useWorkerData> }) {
  const empty = { name: '', barcode: '', category: '', price: '', cost: '', qty: '' };
  const [f, setF] = useState(empty);
  const [existing, setExisting] = useState<CloudProduct | null>(null);
  const [scan, setScan] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const num = (s: string) => Number(s.replace(',', '.')) || 0;
  const onBarcode = useCallback(
    (code: string) => {
      setScan(false);
      if (!d.products) {
        setErr('قائمة المنتجات ما زالت تُحمَّل — انتظر لحظة ثم أعد المسح');
        return;
      }
      setErr('');
      const scanned = normalizeBarcode(code);
      const p = d.products.find((x) => [x.barcode, ...(x.barcodes ?? [])].some((b) => normalizeBarcode(b) === scanned));
      if (p) {
        setExisting(p);
        setF((x) => ({ ...x, name: p.name, barcode: scanned, cost: String(p.cost || ''), price: String(p.price) }));
      } else {
        setExisting(null);
        setF((x) => ({ ...x, barcode: scanned }));
      }
    },
    [d.products],
  );
  const submit = (e?: FormEvent, printLabels = false) => {
    e?.preventDefault();
    setErr('');
    if (!f.name.trim()) return setErr('اسم المنتج مطلوب');
    if (!existing && num(f.price) <= 0) return setErr('سعر البيع مطلوب');
    if (num(f.qty) <= 0) return setErr('الكمية مطلوبة');
    const req = {
      type: 'stock_in' as const,
      status: 'pending' as const,
      source: 'manual' as const,
      supplier: '',
      note: '',
      createdAt: new Date().toISOString(),
      day: todayIso(),
      by: uid,
      byName: worker,
      printLabels,
      items: [
        {
          productId: existing?.id ?? null,
          name: f.name.trim(),
          barcode: f.barcode.trim(),
          category: f.category.trim(),
          qty: num(f.qty),
          unitCost: num(f.cost),
          sellPrice: f.price ? num(f.price) : null,
        },
      ],
    };
    setDoc(doc(shopCol(shop, 'inbox')), req).catch((x) => setErr(errText(x)));
    setMsg(existing ? `أُرسلت إضافة ${f.qty} إلى «${f.name}»` : `أُرسل المنتج الجديد «${f.name}» إلى الحاسوب`);
    setF(empty);
    setExisting(null);
  };
  return (
    <form className="space-y-3 p-4" onSubmit={submit}>
      <button type="button" className="btn btn-butter w-full py-3" onClick={() => setScan(true)} disabled={!d.products}>
        {d.products ? <ScanBarcode size={20} /> : <Spinner size={18} />} مسح باركود المنتج بالكاميرا
      </button>
      {existing && (
        <div className="rounded-2xl bg-clay-sky px-4 py-2.5 text-sm">
          منتج موجود: <b>{existing.name}</b> — المخزون <span className="num">{existing.stock}</span>. ستُضاف الكمية إليه.
          <button type="button" className="ms-2 text-xs underline" onClick={() => (setExisting(null), setF(empty))}>
            إلغاء
          </button>
        </div>
      )}
      <div className="card space-y-3 p-4">
        <label className="block text-xs font-bold text-slate-600">
          اسم المنتج
          <input className="input mt-1" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={!!existing} data-test="add-name" />
        </label>
        <label className="block text-xs font-bold text-slate-600">
          الباركود
          <input className="input num mt-1" dir="ltr" value={f.barcode} onChange={(e) => setF({ ...f, barcode: e.target.value })} data-test="add-barcode" />
        </label>
        {!existing && (
          <label className="block text-xs font-bold text-slate-600">
            الفئة (اختياري)
            <input className="input mt-1" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
          </label>
        )}
        <div className="grid grid-cols-3 gap-2">
          <label className="text-[11px] font-bold text-slate-600">
            الكمية
            <input className="input num mt-1" inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} data-test="add-qty" />
          </label>
          <label className="text-[11px] font-bold text-slate-600">
            سعر الشراء
            <input className="input num mt-1" inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} data-test="add-cost" />
          </label>
          <label className="text-[11px] font-bold text-slate-600">
            سعر البيع
            <input className="input num mt-1" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} data-test="add-price" />
          </label>
        </div>
      </div>
      <ErrorBox text={err} />
      {msg && <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{msg}</div>}
      <button type="submit" className="btn btn-primary w-full py-3 text-base" data-test="add-send">
        <PackagePlus size={18} /> إرسال إلى الحاسوب
      </button>
      <button type="button" className="btn btn-outline w-full py-3" onClick={() => submit(undefined, true)} data-test="add-send-print">
        <Printer size={18} /> إرسال وطباعة ملصق المنتج
      </button>
      <p className="text-center text-[11px] text-slate-500">يطبع الحاسوب ملصق السعر/الباركود عند اتصاله، من الطابعة المحددة فيه.</p>
      {scan && <CameraScanner title="امسح باركود المنتج" onCode={onBarcode} onClose={() => setScan(false)} />}
    </form>
  );
}

function MyActivity({ d }: { d: ReturnType<typeof useWorkerData> }) {
  const sales = d.mine.filter((m) => m.type === 'sale');
  const total = sales.filter((s) => s.status !== 'error').reduce((s, m) => s + (m.items as InboxSaleDoc['items']).reduce((a, i) => a + i.qty * i.unitPrice, 0), 0);
  return (
    <div className="space-y-3 p-4">
      <div className="clay-dark flex items-center justify-between p-4">
        <span>
          مبيعاتي اليوم (<span className="num">{sales.length}</span>)
        </span>
        <b className="num text-xl">{d.money(total)}</b>
      </div>
      {d.mine.length === 0 && <Empty text="لا عمليات اليوم" />}
      {d.mine.map((m) => (
        <div key={m.id} className="card p-3 text-sm" data-test="my-op">
          <div className="flex items-center justify-between">
            <b>{m.type === 'sale' ? 'بيع' : 'إضافة مخزون'}</b>
            {m.status === 'pending' && (
              <span className="badge bg-clay-butter">
                <Clock size={12} /> في الطريق للحاسوب
              </span>
            )}
            {m.status === 'done' && (
              <span className="badge bg-emerald-50 text-emerald-700">
                <CheckCircle2 size={12} /> مسجّل
              </span>
            )}
            {m.status === 'error' && (
              <span className="badge bg-red-50 text-red-700">
                <XCircle size={12} /> مرفوض
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {(m.items as { name: string; qty: number }[]).map((i) => `${i.name} × ${i.qty}`).join('، ')}
          </div>
          {m.result && <div className={cx('mt-1 text-xs', m.status === 'error' ? 'text-red-700' : 'text-emerald-700')}>{m.result}</div>}
          {m.printStatus === 'pending' && <div className="mt-1 text-xs text-amber-800">أُضيف المنتج؛ ينتظر الطباعة من الحاسوب.</div>}
          {m.printStatus === 'printed' && <div className="mt-1 text-xs text-emerald-700">{m.printResult || 'أرسل الحاسوب الملصق إلى الطابعة.'}</div>}
          {m.printStatus === 'error' && <div className="mt-1 text-xs text-red-700">تعذرت الطباعة: {m.printResult || 'تحقق من الطابعة في الحاسوب.'}</div>}
        </div>
      ))}
    </div>
  );
}

// ───────────── app ─────────────
type Tab = 'sell' | 'add' | 'mine';
export default function WorkerApp() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [pair, setPair] = useState<Pair | null>(readPair);
  const [tab, setTab] = useState<Tab>('sell');
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  if (user === undefined)
    return (
      <div className="grid h-full place-items-center">
        <Spinner size={32} />
      </div>
    );
  if (!user || !pair) return <PairScreen onPaired={setPair} />;
  return <Shell user={user} pair={pair} tab={tab} setTab={setTab} />;
}

function Shell({ user, pair, tab, setTab }: { user: User; pair: Pair; tab: Tab; setTab: (t: Tab) => void }) {
  const d = useWorkerData(pair.shop, user.uid);
  const [blocked, setBlocked] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        shopDoc(pair.shop, 'members', user.uid),
        (s) => {
          if (!s.exists() && !s.metadata.fromCache) {
            localStorage.removeItem(PAIR_KEY);
            setBlocked(true);
            void signOut(auth);
            return;
          }
          setBlocked(!s.exists() || s.data()?.active !== true);
        },
        () => undefined,
      ),
    [pair.shop, user.uid],
  );
  const unpair = async () => {
    localStorage.removeItem(PAIR_KEY);
    await signOut(auth);
    location.reload();
  };
  const TABS: { id: Tab; label: string; icon: typeof ShoppingCart }[] = [
    { id: 'sell', label: 'البيع', icon: ShoppingCart },
    { id: 'add', label: 'إضافة منتج', icon: PackagePlus },
    { id: 'mine', label: 'عملياتي', icon: ReceiptText },
  ];
  return (
    <div className="flex h-full flex-col">
      <Header
        title={d.info.shopName || pair.shopName || 'المحل'}
        sub={`العامل: ${pair.worker}`}
        right={
          <button
            className="clay-bubble h-10 w-10 rounded-2xl bg-white/15 text-white"
            onClick={() => {
              if (confirm('فك ربط هذا الهاتف؟ ستحتاج رمز ربط جديد من المدير.')) void unpair();
            }}
          >
            <LogOut size={18} />
          </button>
        }
      />
      {blocked ? (
        <div className="p-4">
          <ErrorBox text="هذا الهاتف موقوف من طرف المدير. اطلب رمز ربط جديد." />
          <button className="btn btn-outline mt-3 w-full" onClick={() => void unpair()}>
            ربط من جديد
          </button>
        </div>
      ) : (
        <main className="min-h-0 flex-1 overflow-y-auto">
          {tab === 'sell' && <Sell shop={pair.shop} uid={user.uid} worker={pair.worker} d={d} />}
          {tab === 'add' && <AddProduct shop={pair.shop} uid={user.uid} worker={pair.worker} d={d} />}
          {tab === 'mine' && <MyActivity d={d} />}
        </main>
      )}
      <nav className="safe-bottom mx-3 mb-3 grid grid-cols-3 rounded-[26px] bg-clay-surface p-1.5 shadow-clay">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={cx('flex flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-semibold', tab === t.id ? 'nav-active' : 'text-slate-500')}>
            <t.icon size={20} />
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
