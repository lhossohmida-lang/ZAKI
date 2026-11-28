// Drag & drop designer for sticky labels (price tags). Same idea as the receipt editor,
// but the label has a fixed size: elements move freely and resize in both directions.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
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
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LabelElement, LabelTemplate, PrinterInfo } from '../../../shared/types';
import { LABEL_ELEMENT_LABELS, LABEL_FONT, LABEL_SIZES, barcodePairLabelTemplate, defaultLabelTemplate, labelBoxStyle, labelElementInner, sampleLabelData } from '../../../shared/label';
import { mmToPx } from '../../../shared/receipt';
import { api } from '../../lib/api';
import { useShop } from '../../context/ShopContext';
import { useFeedback } from '../../components/Feedback';
import { Field, NumberInput, Select, Spinner, Toggle, cx, toNum } from '../../components/ui';

const REMOVABLE: LabelElement['type'][] = ['text', 'logo', 'divider'];
const uid = () => Math.random().toString(36).slice(2, 9);

/** Downscale an uploaded image → PNG data URL (labels are small: 300px is plenty). */
function loadImage(file: File, maxW = 300): Promise<string> {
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
        const g = c.getContext('2d')!;
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/png'));
      };
      img.src = String(fr.result);
    };
    fr.readAsDataURL(file);
  });
}

/** Static label rendering (same HTML as the printout). Used for previews. */
export function LabelPreview({ tpl, data, scale = 2 }: { tpl: LabelTemplate; data?: ReturnType<typeof sampleLabelData>; scale?: number }) {
  const { shop } = useShop();
  const W = mmToPx(tpl.widthMm);
  const H = mmToPx(tpl.heightMm);
  const d = data ?? sampleLabelData();
  return (
    <div dir="ltr" style={{ width: W * scale, height: H * scale }} className="shrink-0">
      <div
        dir="rtl"
        className="relative overflow-hidden rounded-sm bg-white shadow-md ring-1 ring-slate-300"
        style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: 'top left', fontFamily: LABEL_FONT, color: '#000' }}
      >
        {tpl.elements
          .filter((e) => e.visible)
          .map((e) => (
            <div key={e.id} style={{ position: 'absolute', left: e.x, top: e.y }}>
              <div style={styleObj(labelBoxStyle(e))}>
                <div dangerouslySetInnerHTML={{ __html: labelElementInner(e, shop, d) }} />
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}

/** "a:b;c:d" → React style object (keeps one source of truth for the printed CSS). */
export function styleObj(css: string): CSSProperties {
  const o: Record<string, string> = {};
  for (const part of css.split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    o[k] = part.slice(i + 1).trim();
  }
  return o as CSSProperties;
}

type Drag = { id: string; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number; mode: 'move' | 'resize' };

export function LabelEditor() {
  const { shop } = useShop();
  const fb = useFeedback();
  const [tpl, setTpl] = useState<LabelTemplate | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState(3);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printers, setPrinters] = useState<PrinterInfo[] | null>(null);
  const [widthDraft, setWidthDraft] = useState('');
  const [heightDraft, setHeightDraft] = useState('');
  const drag = useRef<Drag | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const data = sampleLabelData();

  const loadPrinters = useCallback(() => {
    setPrinters(null);
    api('printers:list')
      .then(setPrinters)
      .catch(() => setPrinters([]));
  }, []);

  useEffect(() => {
    api('settings:get', { key: 'label_template' })
      .then((t) => setTpl(t as LabelTemplate))
      .catch(fb.error);
    loadPrinters();
  }, [fb, loadPrinters]);

  useEffect(() => {
    if (!tpl) return;
    setWidthDraft(String(tpl.widthMm));
    setHeightDraft(String(tpl.heightMm));
  }, [tpl?.widthMm, tpl?.heightMm]);

  const patchTpl = (patch: Partial<LabelTemplate>) => {
    setTpl((t) => (t ? { ...t, ...patch } : t));
    setDirty(true);
  };
  const update = useCallback((id: string, patch: Partial<LabelElement>) => {
    setTpl((t) => (t ? { ...t, elements: t.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) } : t));
    setDirty(true);
  }, []);

  // drag (move) and corner handle (resize width + height)
  useEffect(() => {
    const move = (ev: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = (ev.clientX - d.sx) / zoom;
      const dy = (ev.clientY - d.sy) / zoom;
      if (d.mode === 'move') update(d.id, { x: Math.round(d.ox + dx), y: Math.round(d.oy + dy) });
      // handle sits on the bottom-left corner (RTL friendly): dragging left widens, down heightens
      else update(d.id, { x: Math.round(d.ox + dx), width: Math.max(8, Math.round(d.ow - dx)), height: Math.max(4, Math.round(d.oh + dy)) });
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
      const step = e.shiftKey ? 5 : 1;
      const moves: Record<string, [number, number]> = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] };
      if (moves[e.key]) {
        e.preventDefault();
        update(el.id, { x: el.x + moves[e.key][0], y: el.y + moves[e.key][1] });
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

  const W = mmToPx(tpl.widthMm);
  const H = mmToPx(tpl.heightMm);
  const cur = tpl.elements.find((e) => e.id === sel) ?? null;
  const sizeKey = `${tpl.widthMm}x${tpl.heightMm}`;
  const preset = LABEL_SIZES.some(([w, h]) => `${w}x${h}` === sizeKey);

  const add = (type: LabelElement['type'], extra: Partial<LabelElement> = {}) => {
    const id = uid();
    setTpl({
      ...tpl,
      elements: [
        ...tpl.elements,
        { id, type, x: 4, y: Math.round(H / 2 - 8), width: W - 8, height: type === 'divider' ? 4 : 16, color: '#000000', fontSize: 10, bold: false, align: 'center', visible: true, ...extra },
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

  const resize = async (w: number, h: number) => {
    if (w === tpl.widthMm && h === tpl.heightMm) return;
    const redo = await fb.confirm({
      title: 'تغيير مقاس الملصق',
      message: `إعادة ترتيب العناصر تلقائياً على مقاس ${w}×${h}mm؟ (اختر «إلغاء» للإبقاء على مواضعها الحالية)`,
      confirmText: 'إعادة الترتيب',
    });
    if (redo || tpl.mode === 'barcode_pair') setTpl(tpl.mode === 'barcode_pair' ? barcodePairLabelTemplate(w, h, tpl) : defaultLabelTemplate(w, h, tpl));
    else setTpl({ ...tpl, widthMm: w, heightMm: h });
    setSel(null);
    setDirty(true);
  };

  const onImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      const url = await loadImage(file);
      const img = new Image();
      img.src = url;
      await img.decode();
      const height = Math.min(Math.round(H / 3), 40);
      const width = Math.min(W - 8, Math.round((img.width / img.height) * height));
      if (cur?.type === 'logo') update(cur.id, { imageData: url, visible: true, width, height });
      else add('logo', { imageData: url, width, height, x: Math.round((W - width) / 2), y: 2 });
    } catch (e) {
      fb.error(e);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await api('settings:set', { key: 'label_template', value: tpl });
      setDirty(false);
      fb.success('تم حفظ قالب الملصق');
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 gap-4" data-test="label-editor">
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
          <button className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.max(1.5, z - 0.5))}>
            <ZoomOut size={14} />
          </button>
          <span className="num text-xs">{Math.round(zoom * 100)}%</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setZoom((z) => Math.min(6, z + 0.5))}>
            <ZoomIn size={14} />
          </button>
          <span className="mx-auto" />
          <button
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              if (await fb.confirm({ title: 'التصميم الافتراضي', message: 'سيُستبدل تصميم الملصق الحالي بالتصميم الافتراضي.', danger: true })) {
                setTpl(defaultLabelTemplate(tpl.widthMm, tpl.heightMm, tpl));
                setSel(null);
                setDirty(true);
              }
            }}
          >
            <RotateCcw size={14} /> افتراضي
          </button>
          <button
            className="btn btn-outline btn-sm"
            onClick={() =>
              api('print:labelTest', { template: tpl })
                .then(() => fb.success('أُرسل ملصق تجريبي للطابعة'))
                .catch(fb.error)
            }
          >
            <Printer size={14} /> طباعة تجريبية
          </button>
          <button className="btn btn-primary btn-sm" onClick={save} disabled={busy || !dirty} data-test="save-label">
            {busy ? <Spinner size={13} /> : <Save size={14} />} حفظ القالب
          </button>
        </div>

        <div className="clay-inset grid min-h-0 flex-1 place-items-center overflow-auto rounded-clay p-6" onMouseDown={() => setSel(null)}>
          <div dir="ltr" style={{ width: W * zoom, height: H * zoom }}>
            <div
              dir="rtl"
              className="relative overflow-hidden rounded-sm bg-white shadow-lg ring-1 ring-slate-300"
              style={{ width: W, height: H, transform: `scale(${zoom})`, transformOrigin: 'top left', fontFamily: LABEL_FONT, color: '#000' }}
            >
              {tpl.elements.map((e) => {
                const selected = e.id === sel;
                if (!e.visible && !selected) return null;
                const inner = labelElementInner(e, shop, data);
                return (
                  <div
                    key={e.id}
                    data-el={e.id}
                    onMouseDown={(ev) => {
                      ev.stopPropagation();
                      ev.preventDefault();
                      setSel(e.id);
                      drag.current = { id: e.id, sx: ev.clientX, sy: ev.clientY, ox: e.x, oy: e.y, ow: e.width, oh: e.height, mode: 'move' };
                    }}
                    className={cx('absolute cursor-move', selected ? 'outline outline-1 outline-brand-500' : 'hover:outline hover:outline-1 hover:outline-sky-400', !e.visible && 'opacity-25')}
                    style={{ left: e.x, top: e.y }}
                  >
                    {inner ? (
                      <div style={styleObj(labelBoxStyle(e))}>
                        <div dangerouslySetInnerHTML={{ __html: inner }} />
                      </div>
                    ) : (
                      <div className="grid place-items-center border border-dashed border-slate-300 text-[6px] text-slate-400" style={{ width: e.width, height: e.height }}>
                        {LABEL_ELEMENT_LABELS[e.type]}
                      </div>
                    )}
                    {selected && (
                      <div
                        title="اسحب لتغيير الحجم"
                        onMouseDown={(ev) => {
                          ev.stopPropagation();
                          ev.preventDefault();
                          drag.current = { id: e.id, sx: ev.clientX, sy: ev.clientY, ox: e.x, oy: e.y, ow: e.width, oh: e.height, mode: 'resize' };
                        }}
                        className="absolute -bottom-1 -left-1 h-2 w-2 cursor-nesw-resize rounded-sm bg-brand-500"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          اسحب أي عنصر بالفأرة · الأسهم للتحريك الدقيق (Shift = 5px) · المربع الأزرق في الزاوية لتغيير العرض والارتفاع. البيانات المعروضة مثال: عند الطباعة يوضع اسم المنتج وسعره وباركوده الحقيقي.
        </p>
      </div>

      <aside className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto">
        <div className="card space-y-3 p-3">
          <h3 className="text-sm font-bold">الملصق والطابعة</h3>
          <Field label="مقاس الملصق (عرض × ارتفاع mm)">
            <Select value={preset ? sizeKey : 'custom'} onChange={(e) => e.target.value !== 'custom' && resize(...(e.target.value.split('x').map(Number) as [number, number]))} data-test="label-size">
              {LABEL_SIZES.map(([w, h]) => (
                <option key={`${w}x${h}`} value={`${w}x${h}`}>
                  {w} × {h} mm
                </option>
              ))}
              <option value="custom">مقاس آخر…</option>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="العرض mm">
              <NumberInput type="number" min="1" max="500" step="0.1" value={widthDraft} onChange={setWidthDraft} onBlur={() => {
                const n = Number(widthDraft);
                if (!Number.isFinite(n) || n < 1 || n > 500) return setWidthDraft(String(tpl.widthMm));
                if (n !== tpl.widthMm) patchTpl(tpl.mode === 'barcode_pair' ? barcodePairLabelTemplate(n, tpl.heightMm, tpl) : { widthMm: n });
              }} />
            </Field>
            <Field label="الارتفاع mm">
              <NumberInput type="number" min="1" max="500" step="0.1" value={heightDraft} onChange={setHeightDraft} onBlur={() => {
                const n = Number(heightDraft);
                if (!Number.isFinite(n) || n < 1 || n > 500) return setHeightDraft(String(tpl.heightMm));
                if (n !== tpl.heightMm) patchTpl(tpl.mode === 'barcode_pair' ? barcodePairLabelTemplate(tpl.widthMm, n, tpl) : { heightMm: n });
              }} />
            </Field>
          </div>
          <button
            type="button"
            className={cx('btn w-full', tpl.mode === 'barcode_pair' ? 'btn-primary' : 'btn-outline')}
            onClick={() => {
              setTpl(barcodePairLabelTemplate(20, 40, tpl));
              setSel(null);
              setDirty(true);
            }}
          >
            باركودان فقط · 20 × 40 mm
          </button>
          {tpl.mode === 'barcode_pair' && <p className="text-xs text-slate-500">الملصق مقسوم إلى قسمين، ارتفاع كل قسم 20 mm، ويُطبع الباركود مرتين بلا اسم أو أرقام إضافية.</p>}
          <Field label="طابعة الملصقات">
            <div className="flex gap-2">
              <Select value={tpl.deviceName} onChange={(e) => patchTpl({ deviceName: e.target.value })} className="min-w-0 flex-1">
                <option value="">— الطابعة الافتراضية لويندوز —</option>
                {(printers ?? []).map((x) => (
                  <option key={x.name} value={x.name}>
                    {x.displayName}
                  </option>
                ))}
              </Select>
              <button className="btn btn-outline btn-sm" onClick={loadPrinters} title="تحديث القائمة">
                {printers ? <RefreshCw size={14} /> : <Spinner size={14} />}
              </button>
            </div>
          </Field>
          <Toggle checked={tpl.askOnCreate} onChange={(v) => patchTpl({ askOnCreate: v })} label="بعد إضافة منتج جديد: اسأل عن طباعة ملصقه" />
        </div>

        <div className="card p-3">
          <h3 className="mb-2 text-sm font-bold">العناصر</h3>
          <ul className="space-y-0.5">
            {tpl.elements.map((e) => (
              <li key={e.id} className={cx('flex items-center gap-2 rounded px-2 py-1 text-sm', e.id === sel ? 'bg-brand-50 font-semibold' : 'hover:bg-slate-50')}>
                <button className="text-slate-400 hover:text-slate-700" onClick={() => update(e.id, { visible: !e.visible })} title={e.visible ? 'إخفاء' : 'إظهار'}>
                  {e.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                <button className="flex-1 truncate text-right" onClick={() => setSel(e.id)}>
                  {e.type === 'text' ? (e.text || 'نص').split('\n')[0].slice(0, 24) : LABEL_ELEMENT_LABELS[e.type]}
                </button>
              </li>
            ))}
          </ul>
        </div>

        {cur ? (
          <div className="card space-y-3 p-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">{LABEL_ELEMENT_LABELS[cur.type]}</h3>
              {REMOVABLE.includes(cur.type) && (
                <button className="btn btn-ghost btn-sm text-red-600" onClick={() => remove(cur.id)}>
                  <Trash2 size={13} /> حذف
                </button>
              )}
            </div>
            <Toggle checked={cur.visible} onChange={(v) => update(cur.id, { visible: v })} label="ظاهر في الملصق" />
            {cur.type === 'text' && (
              <Field label="النص" hint="متغيرات: {shop.name} {shop.phone} {shop.address}">
                <textarea className="input min-h-[60px]" value={cur.text ?? ''} onChange={(e) => update(cur.id, { text: e.target.value })} />
              </Field>
            )}
            {cur.type === 'logo' && (
              <button className="btn btn-outline btn-sm w-full" onClick={() => fileRef.current?.click()}>
                <ImagePlus size={13} /> {cur.imageData ? 'تغيير الصورة' : 'رفع صورة'}
              </button>
            )}
            {cur.type === 'barcode' && <Toggle checked={cur.showDigits !== false} onChange={(v) => update(cur.id, { showDigits: v })} label="كتابة الأرقام تحت الباركود" />}
            {!['logo', 'divider', 'barcode'].includes(cur.type) && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="حجم الخط">
                    <NumberInput value={String(cur.fontSize)} onChange={(v) => update(cur.id, { fontSize: Math.max(5, Math.min(72, toNum(v) || 5)) })} />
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
                <NumberInput value={String(cur.y)} onChange={(v) => update(cur.id, { y: Math.round(toNum(v)) })} />
              </Field>
              <Field label="العرض">
                <NumberInput value={String(cur.width)} onChange={(v) => update(cur.id, { width: Math.max(8, Math.round(toNum(v))) })} />
              </Field>
              <Field label="الارتفاع">
                <NumberInput value={String(cur.height)} onChange={(v) => update(cur.id, { height: Math.max(4, Math.round(toNum(v))) })} />
              </Field>
            </div>
            <button className="btn btn-outline btn-sm w-full" onClick={() => update(cur.id, { x: Math.round((W - cur.width) / 2) })}>
              توسيط أفقي
            </button>
          </div>
        ) : (
          <div className="card p-3 text-sm text-slate-500">اضغط على عنصر في الملصق لتعديله.</div>
        )}
      </aside>
    </div>
  );
}
