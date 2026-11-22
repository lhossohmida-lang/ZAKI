import { useEffect, useState, type FormEvent } from 'react';
import { Barcode, Boxes, Package, Sparkles, X } from 'lucide-react';
import type { Product, ProductInput } from '../../../shared/types';
import { round2 } from '../../../shared/text';
import { Modal } from '../../components/Modal';
import { useFeedback } from '../../components/Feedback';
import { Field, Input, NumberInput, Spinner, Toggle, cx, numStr, toNum } from '../../components/ui';
import { api } from '../../lib/api';
import { useShop } from '../../context/ShopContext';

interface Form {
  name: string;
  category: string;
  type: 'carton' | 'unit';
  barcodes: string[];
  upc: string;
  cartonPrice: string;
  purchasePrice: string;
  sellingPrice: string;
  margin: string;
  initCartons: string;
  initUnits: string;
  minStock: string;
  expiry: string;
  isQuick: boolean;
}

const empty: Form = {
  name: '',
  category: '',
  type: 'unit',
  barcodes: [],
  upc: '12',
  cartonPrice: '',
  purchasePrice: '',
  sellingPrice: '',
  margin: '',
  initCartons: '',
  initUnits: '',
  minStock: '0',
  expiry: '',
  isQuick: false,
};

function fromProduct(p: Product): Form {
  const cost = p.purchasePrice ?? 0;
  return {
    name: p.name,
    category: p.category,
    type: p.type,
    barcodes: p.barcodes,
    upc: String(p.unitsPerCarton),
    cartonPrice: numStr(p.cartonPrice ?? 0),
    purchasePrice: numStr(round2(cost)),
    sellingPrice: numStr(p.sellingPrice),
    margin: cost > 0 ? numStr(round2(((p.sellingPrice - cost) / cost) * 100)) : '',
    initCartons: '',
    initUnits: '',
    minStock: numStr(p.minStock),
    expiry: p.expiry ?? '',
    isQuick: p.isQuick,
  };
}

export function ProductForm({ open, product, onClose, onSaved }: { open: boolean; product: Product | null; onClose: () => void; onSaved: (p: Product) => void }) {
  const fb = useFeedback();
  const { money } = useShop();
  const [f, setF] = useState<Form>(empty);
  const [bc, setBc] = useState('');
  const [cats, setCats] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setF(product ? fromProduct(product) : empty);
    setBc('');
    api('products:categories').then(setCats).catch(() => undefined);
  }, [open, product]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const upc = Math.max(1, Math.floor(toNum(f.upc)) || 1);
  const unitCost = f.type === 'carton' ? toNum(f.cartonPrice) / upc : toNum(f.purchasePrice);
  const sell = toNum(f.sellingPrice);
  const profit = sell - unitCost;

  const setSell = (v: string) => setF((x) => ({ ...x, sellingPrice: v, margin: unitCost > 0 ? numStr(round2(((toNum(v) - unitCost) / unitCost) * 100)) : x.margin }));
  const setMargin = (v: string) => setF((x) => ({ ...x, margin: v, sellingPrice: unitCost > 0 ? numStr(round2(unitCost * (1 + toNum(v) / 100))) : x.sellingPrice }));

  const addBarcode = (code = bc) => {
    const c = code.trim();
    if (!c) return;
    if (!f.barcodes.includes(c)) set('barcodes', [...f.barcodes, c]);
    setBc('');
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const initial = f.type === 'carton' ? toNum(f.initCartons) * upc + toNum(f.initUnits) : toNum(f.initUnits);
      const input: ProductInput = {
        id: product?.id,
        name: f.name,
        category: f.category,
        type: f.type,
        barcodes: bc.trim() ? [...f.barcodes, bc.trim()] : f.barcodes,
        unitsPerCarton: upc,
        cartonPrice: toNum(f.cartonPrice),
        purchasePrice: toNum(f.purchasePrice),
        sellingPrice: sell,
        initialStock: product ? undefined : initial,
        minStock: toNum(f.minStock),
        expiry: f.expiry || null,
        isQuick: f.isQuick,
      };
      const saved = await api('products:save', input);
      fb.success(product ? 'تم حفظ التعديلات' : 'تمت إضافة المنتج');
      onSaved(saved);
    } catch (err) {
      fb.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={product ? `تعديل: ${product.name}` : 'منتج جديد'}
      width="max-w-3xl"
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn btn-primary" onClick={() => submit()} disabled={busy || !f.name.trim()} data-test="save-product">
            {busy && <Spinner size={14} />} حفظ
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="اسم المنتج *" className="col-span-2">
            <Input name="name" value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus />
          </Field>
          <Field label="الفئة">
            <Input name="category" list="cat-list" value={f.category} onChange={(e) => set('category', e.target.value)} />
            <datalist id="cat-list">
              {cats.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
        </div>

        <div>
          <label className="label">طريقة الشراء</label>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ['carton', Boxes, 'كرتونة ← وحدة', 'تشتري بالكرتونة وتبيع بالوحدة'],
                ['unit', Package, 'وحدة ← وحدة', 'تشتري وتبيع بالوحدة'],
              ] as const
            ).map(([t, Icon, title, sub]) => (
              <button
                type="button"
                key={t}
                onClick={() => set('type', t)}
                className={cx('flex items-center gap-3 rounded-2xl p-3 text-right transition shadow-clay-sm', f.type === t ? 'bg-clay-mint ring-2 ring-brand-400/60' : 'bg-clay-surface hover:-translate-y-0.5')}
              >
                <Icon className={f.type === t ? 'text-brand-600' : 'text-slate-400'} />
                <div>
                  <div className="text-sm font-bold">{title}</div>
                  <div className="text-xs text-slate-500">{sub}</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-4 gap-3 rounded-lg bg-slate-50 p-3">
          {f.type === 'carton' ? (
            <>
              <Field label="وحدات في الكرتونة">
                <NumberInput value={f.upc} onChange={(v) => set('upc', v)} name="upc" />
              </Field>
              <Field label="سعر شراء الكرتونة" hint={<span>الوحدة: <b className="num">{money(unitCost)}</b></span>}>
                <NumberInput value={f.cartonPrice} onChange={(v) => set('cartonPrice', v)} name="cartonPrice" />
              </Field>
            </>
          ) : (
            <Field label="سعر الشراء (للوحدة)" className="col-span-2">
              <NumberInput value={f.purchasePrice} onChange={(v) => set('purchasePrice', v)} name="purchasePrice" />
            </Field>
          )}
          <Field label="هامش الربح %">
            <NumberInput value={f.margin} onChange={setMargin} name="margin" />
          </Field>
          <Field label="سعر البيع (للوحدة) *" hint={<span className={profit < 0 ? 'text-red-600' : ''}>الربح: <b className="num">{money(profit)}</b></span>}>
            <NumberInput value={f.sellingPrice} onChange={setSell} name="sellingPrice" />
          </Field>
        </div>

        <div>
          <label className="label">الباركود (يمكن أكثر من واحد)</label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Barcode size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                className="input num pr-9 text-left"
                value={bc}
                name="barcode"
                onChange={(e) => setBc(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addBarcode(e.currentTarget.value);
                  }
                }}
                placeholder="امسح أو اكتب ثم Enter"
              />
            </div>
            <button type="button" className="btn btn-outline" onClick={() => addBarcode()}>
              إضافة
            </button>
            <button
              type="button"
              className="btn btn-outline"
              title="توليد باركود داخلي"
              onClick={() =>
                api('products:newBarcode')
                  .then((c) => addBarcode(c))
                  .catch(fb.error)
              }
            >
              <Sparkles size={15} /> توليد
            </button>
          </div>
          {f.barcodes.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {f.barcodes.map((b, i) => (
                <span key={b} className={cx('badge num py-1 text-xs', i === 0 ? 'bg-brand-100 text-brand-800' : 'bg-slate-100 text-slate-700')}>
                  {b}
                  <button type="button" onClick={() => set('barcodes', f.barcodes.filter((x) => x !== b))} className="text-slate-400 hover:text-red-600">
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-4 gap-3">
          {!product &&
            (f.type === 'carton' ? (
              <>
                <Field label="رصيد أولي: كراتين">
                  <NumberInput value={f.initCartons} onChange={(v) => set('initCartons', v)} name="initCartons" />
                </Field>
                <Field label="+ وحدات" hint={<span>المجموع: <b className="num">{numStr(toNum(f.initCartons) * upc + toNum(f.initUnits))}</b> وحدة</span>}>
                  <NumberInput value={f.initUnits} onChange={(v) => set('initUnits', v)} name="initUnits" />
                </Field>
              </>
            ) : (
              <Field label="الكمية الأولية" className="col-span-2">
                <NumberInput value={f.initUnits} onChange={(v) => set('initUnits', v)} name="initUnits" />
              </Field>
            ))}
          <Field label="الحد الأدنى (تنبيه)">
            <NumberInput value={f.minStock} onChange={(v) => set('minStock', v)} name="minStock" />
          </Field>
          <Field label="تاريخ الصلاحية">
            <input type="date" className="input" value={f.expiry} onChange={(e) => set('expiry', e.target.value)} />
          </Field>
        </div>
        <Toggle checked={f.isQuick} onChange={(v) => set('isQuick', v)} label="زر سريع في شاشة البيع" />
        {product && <p className="text-xs text-slate-500">لتغيير الكمية استعمل «تعديل المخزون» في صفحة المخزون (يُسجَّل في السجل).</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
