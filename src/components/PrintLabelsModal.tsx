// Print sticky labels (price tags) for one or many products.
// ask = the card shown right after a new product is added ("print its label?").
import { useEffect, useState } from 'react';
import { Printer, Tag, X } from 'lucide-react';
import type { LabelTemplate, Product } from '../../shared/types';
import { labelDataFromProduct } from '../../shared/label';
import { mmToPx } from '../../shared/receipt';
import { api } from '../lib/api';
import { useShop } from '../context/ShopContext';
import { LabelPreview } from '../pages/settings/LabelEditor';
import { useFeedback } from './Feedback';
import { Modal } from './Modal';
import { ProductSearch } from './ProductSearch';
import { NumberInput, Spinner, numStr, toNum } from './ui';

export interface LabelRow {
  product: Product;
  copies: string;
}

export function PrintLabelsModal({ open, initial, ask, onClose }: { open: boolean; initial: Product[]; ask?: boolean; onClose: () => void }) {
  const fb = useFeedback();
  const { money } = useShop();
  const [tpl, setTpl] = useState<LabelTemplate | null>(null);
  const [rows, setRows] = useState<LabelRow[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRows(initial.map((p) => ({ product: p, copies: '1' })));
    api('settings:get', { key: 'label_template' })
      .then((t) => setTpl(t as LabelTemplate))
      .catch(fb.error);
  }, [open, initial, fb]);

  const add = (p: Product) =>
    setRows((r) => (r.some((x) => x.product.id === p.id) ? r.map((x) => (x.product.id === p.id ? { ...x, copies: String(toNum(x.copies) + 1) } : x)) : [...r, { product: p, copies: '1' }]));
  const setCopies = (id: number, copies: string) => setRows((r) => r.map((x) => (x.product.id === id ? { ...x, copies } : x)));
  const total = rows.reduce((s, r) => s + Math.max(0, Math.floor(toNum(r.copies))), 0);

  const print = async () => {
    setBusy(true);
    try {
      const res = await api('print:labels', { items: rows.map((r) => ({ productId: r.product.id, copies: Math.floor(toNum(r.copies)) })) });
      fb.success(`أُرسل ${res.labels} ملصق للطابعة`);
      onClose();
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  const first = rows[0]?.product;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <Tag size={18} /> {ask ? 'طباعة ملصق للمنتج الجديد؟' : 'طباعة ملصقات (تيكت)'}
        </span>
      }
      width={ask ? 'max-w-md' : 'max-w-2xl'}
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose} data-test="labels-cancel">
            {ask ? 'لا، شكراً' : 'إلغاء'}
          </button>
          <button className="btn btn-primary" onClick={print} disabled={busy || total < 1} data-test="labels-print">
            {busy ? <Spinner size={14} /> : <Printer size={16} />} طباعة {total > 0 && <span className="num">({total})</span>}
          </button>
        </>
      }
    >
      <div className="space-y-3" data-test="labels-modal">
        {ask && first && (
          <p className="text-sm text-slate-600">
            تمت إضافة <b>{first.name}</b>. هل تريد طباعة ملصق لاصق بسعره وباركوده الآن؟
          </p>
        )}
        {!ask && <ProductSearch onPick={add} placeholder="ابحث أو امسح باركود منتج لإضافته…" autoFocus />}

        {rows.length === 0 ? (
          <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500">أضف المنتجات التي تريد طباعة ملصقاتها.</p>
        ) : (
          <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            {rows.map((r) => (
              <li key={r.product.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{r.product.name}</div>
                  <div className="text-xs text-slate-500">
                    <span className="num">{money(r.product.sellingPrice)}</span>
                    {' · '}
                    {r.product.barcode ? <span className="num" dir="ltr">{r.product.barcode}</span> : <span className="text-amber-600">بدون باركود</span>}
                  </div>
                </div>
                <button
                  className="btn btn-ghost btn-sm text-xs"
                  title="عدد الملصقات = الكمية في المخزون"
                  onClick={() => setCopies(r.product.id, String(Math.max(1, Math.floor(r.product.stock))))}
                  disabled={r.product.stock < 1}
                >
                  = المخزون (<span className="num">{numStr(Math.floor(r.product.stock))}</span>)
                </button>
                <div className="w-20">
                  <NumberInput value={r.copies} onChange={(v) => setCopies(r.product.id, v)} aria-label="عدد النسخ" data-test="label-copies" />
                </div>
                {!ask && (
                  <button className="btn btn-ghost btn-sm text-slate-400 hover:text-red-600" onClick={() => setRows((x) => x.filter((y) => y.product.id !== r.product.id))} title="إزالة">
                    <X size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {tpl && first && (
          <div className="flex flex-col items-center gap-1 rounded-lg bg-slate-100 p-3">
            <LabelPreview tpl={tpl} data={labelDataFromProduct(first)} scale={Math.min(2.5, 340 / mmToPx(tpl.widthMm), 220 / mmToPx(tpl.heightMm))} />
            <span className="text-xs text-slate-500">
              <span className="num">{tpl.widthMm}×{tpl.heightMm}</span> mm — يُغيَّر الشكل من الإعدادات ← الملصقات
            </span>
          </div>
        )}
      </div>
    </Modal>
  );
}
