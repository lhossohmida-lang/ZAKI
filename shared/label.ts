// Sticky label (price tag) template (JSON) → HTML.
// Same code renders the editor canvas, the previews (renderer) and the real print (main).
// A label is a fixed-size box: every element is absolutely positioned and clipped.
import { code128Svg } from './code128';
import { mmToPx, RECEIPT_FONT } from './receipt';
import { escapeHtml, formatMoneyPlain } from './text';
import type { LabelData, LabelElement, LabelTemplate, ShopSettings } from './types';

export const LABEL_FONT = RECEIPT_FONT;
export const MAX_LABELS_PER_JOB = 1000;

export const LABEL_ELEMENT_LABELS: Record<LabelElement['type'], string> = {
  name: 'اسم المنتج',
  price: 'السعر',
  barcode: 'الباركود',
  text: 'نص',
  category: 'الفئة',
  expiry: 'تاريخ الصلاحية',
  logo: 'صورة / لوغو',
  divider: 'خط فاصل',
};

/** Common sticker sizes (mm). */
export const LABEL_SIZES: [number, number][] = [
  [20, 40],
  [30, 20],
  [40, 25],
  [40, 30],
  [50, 25],
  [50, 30],
  [58, 40],
  [60, 40],
];

export function sampleLabelData(): LabelData {
  return { name: 'حليب كامل الدسم 1ل', price: 120, barcode: '6130001000017', category: 'ألبان', expiry: '2027-03-01' };
}

/**
 * Default design, laid out for 40×30 mm and scaled to the requested size.
 * Shop name on top, product name, big price, barcode at the bottom.
 */
export function defaultLabelTemplate(widthMm = 40, heightMm = 30, keep?: Pick<LabelTemplate, 'deviceName' | 'askOnCreate'>): LabelTemplate {
  const W = mmToPx(widthMm);
  const H = mmToPx(heightMm);
  const sx = W / 151;
  const sy = H / 113;
  const fs = (n: number) => Math.max(6, Math.round(n * Math.min(sx, sy)));
  const pad = Math.max(3, Math.round(4 * sx));
  const w = W - pad * 2;
  const e = (id: string, type: LabelElement['type'], y: number, h: number, extra: Partial<LabelElement> = {}): LabelElement => ({
    id,
    type,
    x: pad,
    y: Math.round(y * sy),
    width: w,
    height: Math.round(h * sy),
    color: '#000000',
    fontSize: 10,
    bold: false,
    align: 'center',
    visible: true,
    ...extra,
  });
  return {
    version: 1,
    widthMm,
    heightMm,
    mode: 'standard',
    deviceName: keep?.deviceName ?? '',
    askOnCreate: keep?.askOnCreate ?? true,
    elements: [
      e('shop', 'text', 2, 14, { text: '{shop.name}', fontSize: fs(9), bold: true }),
      e('name', 'name', 16, 28, { fontSize: fs(11), bold: true }),
      e('price', 'price', 44, 24, { fontSize: fs(17), bold: true }),
      e('barcode', 'barcode', 70, 41, { showDigits: true }),
      e('category', 'category', 2, 14, { fontSize: fs(8), visible: false }),
      e('expiry', 'expiry', 2, 14, { fontSize: fs(8), visible: false }),
    ],
  };
}

/** Two barcode-only sections, each half the ticket height (20 mm on 20×40). */
export function barcodePairLabelTemplate(widthMm = 20, heightMm = 40, keep?: Pick<LabelTemplate, 'deviceName' | 'askOnCreate'>): LabelTemplate {
  const W = mmToPx(widthMm);
  const H = mmToPx(heightMm);
  const pad = Math.max(2, Math.round(mmToPx(1)));
  const gap = Math.max(1, Math.round(mmToPx(0.4)));
  const sectionH = (H - gap) / 2;
  const barcode = (id: string, y: number): LabelElement => ({
    id,
    type: 'barcode',
    x: pad,
    y: Math.round(y),
    width: W - pad * 2,
    height: Math.max(1, Math.floor(sectionH)),
    color: '#000000',
    fontSize: 6,
    bold: false,
    align: 'center',
    visible: true,
    showDigits: false,
  });
  return {
    version: 1,
    widthMm,
    heightMm,
    mode: 'barcode_pair',
    deviceName: keep?.deviceName ?? '',
    askOnCreate: keep?.askOnCreate ?? true,
    elements: [barcode('barcode-top', 0), barcode('barcode-bottom', sectionH + gap)],
  };
}

function fill(text: string, shop: ShopSettings): string {
  return text
    .replace(/\{shop\.name\}/g, shop.name)
    .replace(/\{shop\.phone\}/g, shop.phone)
    .replace(/\{shop\.address\}/g, shop.address);
}

const DIGITS_H = 11;

/** Inner HTML of one element (no positioning). */
export function labelElementInner(e: LabelElement, shop: ShopSettings, d: LabelData): string {
  switch (e.type) {
    case 'name':
      return escapeHtml(d.name);
    case 'price':
      return `<span dir="ltr">${escapeHtml(formatMoneyPlain(d.price, shop.decimals, shop.currency))}</span>`;
    case 'category':
      return escapeHtml(d.category);
    case 'expiry':
      return d.expiry ? `صلاحية: <span dir="ltr">${escapeHtml(d.expiry)}</span>` : '';
    case 'text':
      return escapeHtml(fill(e.text ?? '', shop))
        .split('\n')
        .filter((l) => l.trim() !== '')
        .join('<br>');
    case 'logo':
      return e.imageData ? `<img src="${e.imageData}" style="display:block;width:100%;height:${e.height}px;object-fit:contain">` : '';
    case 'divider':
      return `<div style="border-top:1px solid ${e.color}"></div>`;
    case 'barcode': {
      if (!d.barcode) return '';
      const digits = e.showDigits !== false;
      const h = Math.max(8, e.height - (digits ? DIGITS_H : 0));
      const svg = code128Svg(d.barcode, e.width, h, e.color);
      if (!svg) return `<div style="font-size:9px" dir="ltr">${escapeHtml(d.barcode)}</div>`;
      return (
        `<div style="line-height:0">${svg}</div>` +
        (digits ? `<div style="font-size:9px;line-height:${DIGITS_H}px;letter-spacing:1px;text-align:center" dir="ltr">${escapeHtml(d.barcode)}</div>` : '')
      );
    }
    default:
      return '';
  }
}

/** Box style of one element (position excluded). Content is vertically centered and clipped. */
export function labelBoxStyle(e: LabelElement): string {
  const justify = e.type === 'barcode' || e.type === 'logo' ? 'flex-start' : 'center';
  return [
    `width:${e.width}px`,
    `height:${e.height}px`,
    'overflow:hidden',
    'display:flex',
    'flex-direction:column',
    `justify-content:${e.type === 'divider' ? 'center' : justify}`,
    `color:${e.color}`,
    `font-size:${e.fontSize}px`,
    `font-weight:${e.bold ? 'bold' : 'normal'}`,
    `text-align:${e.align}`,
    'line-height:1.2',
    'box-sizing:border-box',
    'overflow-wrap:anywhere',
  ].join(';');
}

export function labelBodyHtml(tpl: LabelTemplate, shop: ShopSettings, d: LabelData): string {
  return tpl.elements
    .filter((e) => e.visible)
    .map((e) => `<div style="position:absolute;left:${e.x}px;top:${e.y}px;${labelBoxStyle(e)}"><div>${labelElementInner(e, shop, d)}</div></div>`)
    .join('');
}

/**
 * Printable document: one page per label, page = label size.
 * Box is 0.2 mm shorter than the page and labels break *before* the next one:
 * a box of exactly the page height plus break-after makes Chromium add blank pages.
 */
export function renderLabelsHtml(tpl: LabelTemplate, shop: ShopSettings, labels: LabelData[]): string {
  const { widthMm: w, heightMm: h } = tpl;
  const pages = labels
    .slice(0, MAX_LABELS_PER_JOB)
    .map((d) => `<div class="lbl">${labelBodyHtml(tpl, shop, d)}</div>`)
    .join('');
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>labels</title><style>
@page{size:${w}mm ${h}mm;margin:0}
html,body{margin:0;padding:0;background:#fff}
body{font-family:${LABEL_FONT};color:#000;-webkit-print-color-adjust:exact}
.lbl{position:relative;width:${w}mm;height:${h - 0.2}mm;overflow:hidden}
.lbl+.lbl{break-before:page;page-break-before:always}
svg{display:block}
</style></head><body>${pages}</body></html>`;
}

export function labelDataFromProduct(p: { name: string; sellingPrice: number; barcode: string | null; category: string; expiry: string | null }): LabelData {
  return { name: p.name, price: p.sellingPrice, barcode: p.barcode ?? '', category: p.category, expiry: p.expiry };
}
