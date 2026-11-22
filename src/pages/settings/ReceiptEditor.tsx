import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eye,
  EyeOff,
  ImagePlus,
  Minus as DividerIcon,
  Printer,
  RotateCcw,
  Save,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ReceiptElement, ReceiptTemplate } from '../../../shared/types';
import { ELEMENT_LABELS, RECEIPT_FONT, defaultTemplate, elementInner, fixReceiptLayout, mmToPx, renderReceiptHtml, sampleReceiptData, sideMarginMm } from '../../../shared/receipt';
import { api } from '../../lib/api';
import { useShop } from '../../context/ShopContext';
import { useFeedback } from '../../components/Feedback';
import { Modal } from '../../components/Modal';
import { Field, NumberInput, Spinner, Toggle, cx, toNum } from '../../components/ui';

const FIXED_HEIGHT: ReceiptElement['type'][] = ['logo', 'barcode', 'divider'];
const REMOVABLE: ReceiptElement['type'][] = ['text', 'logo', 'divider'];
const uid = () => Math.random().toString(36).slice(2, 9);

/** Downscale an uploaded image (thermal printers don't need more than ~400px) → PNG data URL. */
function loadImage(file: File, maxW = 400): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('تعذّر قراءة الصورة'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('صيغة صورة غير مدعومة'));
      img.onload = () => {
        const scale = Math.min(1, maxW / img.width);
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/png'));
      };
      img.src = String(fr.result);
    };
    fr.readAsDataURL(file);
  });
}

export function ReceiptEditor({ paperWidthMm, bottomFeedMm }: { paperWidthMm: number; bottomFeedMm: number }) {
  const { shop } = useShop();
  const fb = useFeedback();
  const [tpl, setTpl] = useState<ReceiptTemplate | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1.25);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  const drag = useRef<{ id: string; sx: number; sy: number; ox: number; oy: number; mode: 'move' | 'resize'; ow: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const data = sampleReceiptData();
  const ctx = { shop, data };

  useEffect(() => {
    api('settings:get', { key: 'receipt_template' })
      .then((t) => setTpl(t as ReceiptTemplate))
      .catch(fb.error);
  }, [fb]);

  const update = useCallback((id: string, patch: Partial<ReceiptElement>, markDirty = true) => {
    setTpl((t) => (t ? { ...t, elements: t.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) } : t));
    if (markDirty) setDirty(true);
  }, []);

  // measure real heights (same HTML as the printout) so footer offsets are exact
  useLayoutEffect(() => {
    if (!tpl) return;
    for (const e of tpl.elements) {
      if (FIXED_HEIGHT.includes(e.type)) continue;
      const el = refs.current[e.id];
      if (!el) continue;
      const h = Math.max(4, Math.ceil(el.offsetHeight));
      if (Math.abs(h - e.height) > 1) update(e.id, { height: h }, false);
    }
  });

  // drag / resize with the mouse
  useEffect(() => {
    const move = (ev: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = (ev.clientX - d.sx) / zoom;
      const dy = (ev.clientY - d.sy) / zoom;
      if (d.mode === 'move') update(d.id, { x: Math.round(d.ox + dx), y: Math.max(0, Math.round(d.oy + dy)) });
      else update(d.id, { width: Math.max(20, Math.round(d.ow - dx)), x: Math.round(d.ox + dx) });
    };
    const up = () => (drag.current = null);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [zoom, update]);

  // arrow keys nudge, Delete removes
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!sel || !tpl) return;
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return;
      const el = tpl.elements.find((x) => x.id === sel);
      if (!el) return;
      const step = e.shiftKey ? 10 : 1;
      const moves: Record<string, [number, number]> = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] };
      if (moves[e.key]) {
        e.preventDefault();
        update(el.id, { x: el.x + moves[e.key][0], y: Math.max(0, el.y + moves[e.key][1]) });
      } else if (e.key === 'Delete' && REMOVABLE.includes(el.type)) {
        remove(el.id);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  if (!tpl) {
    return (
      <div className="flex justify-center p-10">
        <Spinner />
      </div>
    );
  }

  const W = mmToPx(tpl.paperWidthMm);
  const pad = mmToPx(sideMarginMm(tpl.paperWidthMm));
  const H = Math.max(300, ...tpl.elements.filter((e) => e.visible).map((e) => e.y + e.height)) + 30;
  const cur = tpl.elements.find((e) => e.id === sel) ?? null;

  const add = (type: ReceiptElement['type'], extra: Partial<ReceiptElement> = {}) => {
    const id = uid();
    const y = H - 20;
    setTpl({
      ...tpl,
      elements: [
        ...tpl.elements,
        { id, type, x: pad, y, width: W - pad * 2, height: type === 'divider' ? 8 : 20, color: '#000000', fontSize: 12, bold: false, align: 'center', visible: true, ...extra },
      ],
    });
    setSel(id);
    setDirty(true);
  };
  function remove(id: string) {
    setTpl((t) => (t ? { ...t, elements: t.elements.filter((e) => e.id !== id) } : t));
    setSel(null);
    setDirty(true);
  }

  const onImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      const url = await loadImage(file);
      const img = new Image();
      img.src = url;
      await img.decode();
      const width = Math.min(W - pad * 2, 120);
      const height = Math.round((img.height / img.width) * width);
      const target = cur?.type === 'logo' ? cur : tpl.elements.find((e) => e.id === 'logo');
      if (target) update(target.id, { imageData: url, visible: true, width, height });
      else add('logo', { imageData: url, width, height, x: Math.round((W - width) / 2) });
    } catch (e) {
      fb.error(e);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await api('settings:set', { key: 'receipt_template', value: tpl });
      setDirty(false);
      fb.success('تم حفظ قالب الوصل');
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  const html = () => renderReceiptHtml(tpl, ctx, bottomFeedMm);

  return (
    <div className="flex min-h-0 flex-1 gap-4">
      {/* canvas */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <button className="btn btn-outline btn-sm" onClick={() => add('text', { text: 'نص جديد' })}>
            <Type size={14} /> نص
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => fileRef.current?.click()}>
            <ImagePlus size={14} /> صورة / لوغو
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => add('divider')}>
            <DividerIcon size={14} /> خط فاصل
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onImage(e.target.files?.[0])} />
          <span className="mx-1 h-5 w-px bg-slate-300" />
          <button className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.max(0.6, z - 0.15))}>
            <ZoomOut size={14} />
          </button>
          <span className="num text-xs">{Math.round(zoom * 100)}%</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.min(2.5, z + 0.15))}>
            <ZoomIn size={14} />
          </button>
          <span className="mx-auto" />
          <button
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              if (await fb.confirm({ title: 'إعادة القالب الافتراضي', message: `سيُستبدل التصميم الحالي بالقالب الافتراضي لورق ${paperWidthMm}mm.`, danger: true })) {
                setTpl(defaultTemplate(paperWidthMm));
                setSel(null);
                setDirty(true);
              }
            }}
          >
            <RotateCcw size={14} /> افتراضي
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => setPreview(html())}>
            <Eye size={14} /> معاينة
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => api('print:test', { template: tpl }).then(() => fb.success('أُرسلت طباعة تجريبية')).catch(fb.error)}>
            <Printer size={14} /> طباعة تجريبية
          </button>
          <button className="btn btn-primary btn-sm" onClick={save} disabled={busy || !dirty}>
            {busy ? <Spinner size={13} /> : <Save size={14} />} حفظ القالب
          </button>
        </div>
        {tpl.paperWidthMm !== paperWidthMm && (
          <div className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            القالب مصمم لورق {tpl.paperWidthMm}mm بينما الطابعة مضبوطة على {paperWidthMm}mm — اضغط «افتراضي» لإعادة التصميم على المقاس الجديد.
          </div>
        )}
        <div className="clay-inset min-h-0 flex-1 overflow-auto rounded-clay p-6" onMouseDown={() => setSel(null)}>
          <div style={{ width: W * zoom, height: H * zoom }} className="mx-auto">
            <div
              dir="rtl"
              className="relative bg-white shadow-lg"
              style={{ width: W, height: H, transform: `scale(${zoom})`, transformOrigin: 'top left', fontFamily: RECEIPT_FONT, color: '#000' }}
            >
              {/* printable-area guides */}
              <div className="pointer-events-none absolute inset-y-0 border-l border-dashed border-sky-300" style={{ left: pad }} />
              <div className="pointer-events-none absolute inset-y-0 border-l border-dashed border-sky-300" style={{ left: W - pad }} />
              {tpl.elements.map((e) => {
                const selected = e.id === sel;
                const inner = elementInner(e, ctx);
                if (!e.visible && !inner && !selected) return null; // hidden empty logo etc.
                return (
                  <div
                    key={e.id}
                    data-el={e.id}
                    onMouseDown={(ev) => {
                      ev.stopPropagation();
                      ev.preventDefault();
                      setSel(e.id);
                      drag.current = { id: e.id, sx: ev.clientX, sy: ev.clientY, ox: e.x, oy: e.y, mode: 'move', ow: e.width };
                    }}
                    className={cx('absolute cursor-move', selected ? 'outline outline-2 outline-brand-500' : 'hover:outline hover:outline-1 hover:outline-sky-400', !e.visible && 'opacity-25')}
                    style={{ left: e.x, top: e.y }}
                  >
                    <div ref={(r) => (refs.current[e.id] = r)}>
                      {inner ? (
                        <div
                          style={{ width: e.width, color: e.color, fontSize: e.fontSize, fontWeight: e.bold ? 'bold' : 'normal', textAlign: e.align, lineHeight: 1.35, boxSizing: 'border-box', overflowWrap: 'anywhere' }}
                          dangerouslySetInnerHTML={{ __html: inner }}
                        />
                      ) : (
                        <div className="grid place-items-center border border-dashed border-slate-300 text-[10px] text-slate-400" style={{ width: e.width, height: e.type === 'logo' ? e.height : 18 }}>
                          {ELEMENT_LABELS[e.type]}
                        </div>
                      )}
                    </div>
                    {selected && (
                      <div
                        title="اسحب لتغيير العرض"
                        onMouseDown={(ev) => {
                          ev.stopPropagation();
                          ev.preventDefault();
                          drag.current = { id: e.id, sx: ev.clientX, sy: ev.clientY, ox: e.x, oy: e.y, mode: 'resize', ow: e.width };
                        }}
                        className="absolute -left-1.5 top-1/2 h-6 w-3 -translate-y-1/2 cursor-ew-resize rounded bg-brand-500"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          اسحب أي عنصر بالفأرة · الأسهم للتحريك الدقيق (Shift = 10px) · المقبض الأزرق لتغيير العرض · الخطوط الزرقاء = حدود الطباعة. الجدول يطول حسب عدد الأصناف وما تحته ينزل معه.
        </p>
      </div>

      {/* properties */}
      <aside className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto">
        <div className="card p-3">
          <h3 className="mb-2 text-sm font-bold">العناصر</h3>
          <ul className="space-y-0.5">
            {tpl.elements.map((e) => (
              <li key={e.id} className={cx('flex items-center gap-2 rounded px-2 py-1 text-sm', e.id === sel ? 'bg-brand-50 font-semibold' : 'hover:bg-slate-50')}>
                <button className="text-slate-400 hover:text-slate-700" onClick={() => update(e.id, { visible: !e.visible })} title={e.visible ? 'إخفاء' : 'إظهار'}>
                  {e.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                <button className="flex-1 truncate text-right" onClick={() => setSel(e.id)}>
                  {e.type === 'text' ? (e.text || 'نص').split('\n')[0].slice(0, 24) : ELEMENT_LABELS[e.type]}
                </button>
              </li>
            ))}
          </ul>
        </div>

        {cur ? (
          <div className="card space-y-3 p-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">{ELEMENT_LABELS[cur.type]}</h3>
              {REMOVABLE.includes(cur.type) && (
                <button className="btn btn-ghost btn-sm text-red-600" onClick={() => remove(cur.id)}>
                  <Trash2 size={13} /> حذف
                </button>
              )}
            </div>
            <Toggle checked={cur.visible} onChange={(v) => update(cur.id, { visible: v })} label="ظاهر في الوصل" />
            {cur.type === 'text' && (
              <Field label="النص" hint="متغيرات: {shop.name} {shop.phone} {shop.address}">
                <textarea className="input min-h-[70px]" value={cur.text ?? ''} onChange={(e) => update(cur.id, { text: e.target.value })} />
              </Field>
            )}
            {cur.type === 'logo' && (
              <div className="flex gap-2">
                <button className="btn btn-outline btn-sm flex-1" onClick={() => fileRef.current?.click()}>
                  <ImagePlus size={13} /> {cur.imageData ? 'تغيير الصورة' : 'رفع صورة'}
                </button>
                {cur.imageData && (
                  <button className="btn btn-ghost btn-sm text-red-600" onClick={() => update(cur.id, { imageData: undefined, visible: false })}>
                    إزالة
                  </button>
                )}
              </div>
            )}
            {!['logo', 'divider', 'barcode'].includes(cur.type) && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="حجم الخط">
                    <NumberInput value={String(cur.fontSize)} onChange={(v) => update(cur.id, { fontSize: Math.max(6, Math.min(72, toNum(v) || 6)) })} />
                  </Field>
                  <Field label="اللون">
                    <input type="color" className="h-[38px] w-full cursor-pointer rounded-lg border border-slate-300" value={cur.color} onChange={(e) => update(cur.id, { color: e.target.value })} />
                  </Field>
                </div>
                <div className="flex gap-1">
                  <button className={cx('btn btn-sm flex-1', cur.bold ? 'btn-primary' : 'btn-outline')} onClick={() => update(cur.id, { bold: !cur.bold })}>
                    <Bold size={14} />
                  </button>
                  {(
                    [
                      ['right', AlignRight],
                      ['center', AlignCenter],
                      ['left', AlignLeft],
                    ] as const
                  ).map(([a, Icon]) => (
                    <button key={a} className={cx('btn btn-sm flex-1', cur.align === a ? 'btn-primary' : 'btn-outline')} onClick={() => update(cur.id, { align: a })}>
                      <Icon size={14} />
                    </button>
                  ))}
                </div>
              </>
            )}
            {(cur.type === 'divider' || cur.type === 'barcode') && (
              <Field label="اللون">
                <input type="color" className="h-[38px] w-full cursor-pointer rounded-lg border border-slate-300" value={cur.color} onChange={(e) => update(cur.id, { color: e.target.value })} />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Field label="X (يسار)">
                <NumberInput value={String(cur.x)} onChange={(v) => update(cur.id, { x: Math.round(toNum(v)) })} />
              </Field>
              <Field label="Y (أعلى)">
                <NumberInput value={String(cur.y)} onChange={(v) => update(cur.id, { y: Math.max(0, Math.round(toNum(v))) })} />
              </Field>
              <Field label="العرض">
                <NumberInput value={String(cur.width)} onChange={(v) => update(cur.id, { width: Math.max(20, Math.round(toNum(v))) })} />
              </Field>
              {FIXED_HEIGHT.includes(cur.type) && (
                <Field label="الارتفاع">
                  <NumberInput value={String(cur.height)} onChange={(v) => update(cur.id, { height: Math.max(4, Math.round(toNum(v))) })} />
                </Field>
              )}
            </div>
            <button className="btn btn-outline btn-sm w-full" onClick={() => update(cur.id, { x: Math.round((W - cur.width) / 2) })}>
              توسيط أفقي
            </button>
          </div>
        ) : (
          <div className="card p-3 text-sm text-slate-500">اضغط على عنصر في الوصل لتعديله.</div>
        )}
      </aside>

      <Modal open={preview != null} onClose={() => setPreview(null)} title="معاينة الوصل (كما سيُطبع)" width="max-w-md">
        {preview && <PreviewFrame html={preview} width={W} />}
      </Modal>
    </div>
  );
}

export function PreviewFrame({ html, width }: { html: string; width: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(400);
  return (
    <div className="flex justify-center rounded-lg bg-slate-200 p-4">
      <iframe
        ref={ref}
        title="receipt-preview"
        srcDoc={html}
        sandbox="allow-same-origin"
        style={{ width, height: h }}
        className="bg-white shadow"
        onLoad={() => {
          const doc = ref.current?.contentDocument;
          if (doc) setH(fixReceiptLayout(doc));
        }}
      />
    </div>
  );
}
