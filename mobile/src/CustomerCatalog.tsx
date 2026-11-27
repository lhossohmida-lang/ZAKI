import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, RefreshCw, ScanBarcode, Search, Store } from 'lucide-react';
import type { CustomerCatalogInfo, CustomerCatalogProduct } from '../../shared/cloudConfig';
import { formatMoneyPlain, normalizeBarcode, normalizeSearch } from '../../shared/text';
import { shopCol, shopDoc } from './firebase';
import { CameraScanner } from './worker/Scanner';
import { cx, Empty, ErrorBox, Header, Spinner } from './ui';
import { getDoc, getDocs } from 'firebase/firestore';

const shopFromUrl = () => new URLSearchParams(location.search).get('shop')?.trim() ?? '';

function catalogError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (code === 'permission-denied') return 'تعذّر فتح قائمة الأسعار. تأكد من نشر قواعد Firestore ومن تفعيل كتالوج هذا المحل.';
  if (code === 'unavailable') return 'لا يوجد اتصال بالإنترنت. أعد المحاولة عند توفره.';
  return e instanceof Error ? e.message : String(e);
}

export default function CustomerCatalog() {
  const shop = useMemo(shopFromUrl, []);
  const [info, setInfo] = useState<CustomerCatalogInfo | null>(null);
  const [products, setProducts] = useState<CustomerCatalogProduct[] | null>(null);
  const [q, setQ] = useState('');
  const [scan, setScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [visible, setVisible] = useState(40);

  const load = useCallback(async () => {
    if (!shop) {
      setError('امسح رمز QR الخاص بالمحل لفتح قائمة الأسعار.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const meta = await getDoc(shopDoc(shop, 'publicCatalog', 'info'));
      if (!meta.exists() || meta.data().enabled !== true) {
        setInfo(null);
        setProducts([]);
        setError('كتالوج الأسعار غير متاح حالياً. اطلب من صاحب المحل تفعيله.');
        return;
      }
      const catalog = meta.data() as CustomerCatalogInfo;
      const items = await getDocs(shopCol(shop, 'publicCatalog', 'info', 'items'));
      setInfo(catalog);
      setProducts(items.docs.map((d) => d.data() as CustomerCatalogProduct).sort((a, b) => a.name.localeCompare(b.name, 'ar')));
    } catch (e) {
      setInfo(null);
      setProducts([]);
      setError(catalogError(e));
    } finally {
      setBusy(false);
    }
  }, [shop]);

  useEffect(() => void load(), [load]);

  const matchesBarcode = (p: CustomerCatalogProduct, code: string) =>
    [p.barcode, ...(p.barcodes ?? [])].some((b) => normalizeBarcode(b) === code);

  const onCode = useCallback(
    (raw: string) => {
      setScan(false);
      const code = normalizeBarcode(raw);
      setQ(code);
      setVisible(40);
      setError('');
      setNotice(products?.some((p) => matchesBarcode(p, code)) ? `تم العثور على المنتج بالباركود ${code}` : `لا يوجد منتج بهذا الباركود: ${code}`);
    },
    [products],
  );

  const filtered = useMemo(() => {
    const list = products ?? [];
    const search = normalizeSearch(q);
    const code = normalizeBarcode(q);
    if (!q.trim()) return list;
    return list.filter((p) =>
      matchesBarcode(p, code) || normalizeSearch(`${p.name} ${p.category} ${p.barcode} ${(p.barcodes ?? []).join(' ')}`).includes(search),
    );
  }, [products, q]);

  const money = (n: number) =>
    '⁦' + formatMoneyPlain(n, info?.decimals ?? 2, info?.currency ?? 'DA') + '⁩';

  return (
    <div className="flex min-h-full flex-col">
      <Header
        title={info?.shopName || 'أسعار المنتجات'}
        sub={info ? 'امسح باركود المنتج أو ابحث باسمه لمعرفة سعر البيع' : 'قائمة أسعار المحل'}
        right={
          <button className="clay-bubble h-10 w-10 rounded-2xl bg-white/15 text-white" onClick={() => setScan(true)} disabled={!products} title="مسح باركود المنتج">
            <ScanBarcode size={20} />
          </button>
        }
      />

      <main className="mx-auto w-full max-w-2xl flex-1 space-y-3 p-4">
        <div className="flex gap-2">
          <label className="relative min-w-0 flex-1">
            <Search size={17} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              className="input pr-10"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setVisible(40);
                setNotice('');
              }}
              placeholder="ابحث عن اسم المنتج أو امسح باركوده"
              autoComplete="off"
              dir="auto"
            />
          </label>
          <button className="btn btn-outline px-3" onClick={() => void load()} disabled={busy} title="تحديث الأسعار">
            {busy ? <Spinner size={17} /> : <RefreshCw size={17} />}
          </button>
        </div>

        {info && products && (
          <div className="flex items-center justify-between gap-2 px-1 text-xs text-slate-500">
            <span>{filtered.length} منتج</span>
            <span>{info.updatedAt ? `آخر تحديث ${info.updatedAt}` : ''}</span>
          </div>
        )}
        {notice && <div className="rounded-2xl bg-clay-sky px-4 py-2.5 text-sm">{notice}</div>}
        {error && <ErrorBox text={error} />}

        {products === null && !error ? (
          <div className="card flex items-center justify-center gap-3 p-8 text-slate-500"><Spinner /> جارٍ تحميل الأسعار…</div>
        ) : products && products.length === 0 && !error ? (
          <Empty text="لا توجد منتجات منشورة حالياً" />
        ) : filtered.length === 0 && !error ? (
          <Empty text="لم نعثر على منتج بهذا الاسم أو الباركود" />
        ) : (
          <div className="space-y-2">
            {filtered.slice(0, visible).map((p) => (
              <article key={p.id} className="card flex items-center gap-3 p-3.5">
                <div className="clay-bubble h-11 w-11 rounded-2xl bg-clay-mint text-brand-800"><Store size={19} /></div>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-bold">{p.name}</h2>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-slate-500">
                    {p.category && <span>{p.category}</span>}
                    {p.barcode && <span className="num" dir="ltr">{p.barcode}</span>}
                  </div>
                </div>
                <strong className="num whitespace-nowrap text-lg text-brand-800">{money(p.price)}</strong>
              </article>
            ))}
            {filtered.length > visible && (
              <button className="btn btn-outline w-full" onClick={() => setVisible((n) => n + 40)}>
                <ChevronDown size={16} /> عرض المزيد ({filtered.length - visible})
              </button>
            )}
          </div>
        )}
      </main>

      {scan && <CameraScanner title="امسح باركود المنتج" onCode={onCode} onClose={() => setScan(false)} />}
      <footer className={cx('pb-3 text-center text-[11px] text-slate-400', !info && 'hidden')}>أسعار البيع المعروضة من المحل</footer>
    </div>
  );
}
