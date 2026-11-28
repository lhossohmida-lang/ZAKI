// Receipt template (JSON) → HTML. Same code renders the editor preview (renderer)
// and the real print (main), so the printed receipt matches the preview exactly.
//
// Layout model:
//   header zone : elements with y < items.y      → absolute, zone height = items.y
//   items table : flow element, grows with the number of lines
//   footer zone : elements with y >= items.y      → absolute, top = y - (items.y + items.height)
// So the footer always follows the table whatever its real length.
import { code128Svg } from './code128';
import { escapeHtml, formatMoneyPlain, formatQty } from './text';
import type { ReceiptData, ReceiptElement, ReceiptTemplate, ShopSettings } from './types';

export const PX_PER_MM = 96 / 25.4;
export const mmToPx = (mm: number): number => Math.round(mm * PX_PER_MM);
export const RECEIPT_FONT = 'Tahoma, Arial, sans-serif';

export interface ReceiptCtx {
  shop: ShopSettings;
  data: ReceiptData;
}

export const ELEMENT_LABELS: Record<ReceiptElement['type'], string> = {
  logo: 'اللوغو',
  text: 'نص',
  meta: 'معلومات الوصل',
  items: 'جدول الأصناف',
  totals: 'الإجماليات',
  customer: 'الزبون (كريدي)',
  barcode: 'باركود الوصل',
  divider: 'خط فاصل',
};

export function sideMarginMm(paperWidthMm: number): number {
  if (paperWidthMm >= 200) return 10;
  if (paperWidthMm >= 80) return 4;
  if (paperWidthMm >= 72) return 2;
  return 3;
}

export function sampleReceiptData(): ReceiptData {
  return {
    receiptNo: '000123',
    date: '2026-01-15 14:32',
    cashier: 'أحمد',
    items: [
      { name: 'حليب كامل الدسم 1ل', qty: 2, unitPrice: 120, total: 240 },
      { name: 'خبز', qty: 5, unitPrice: 15, total: 75 },
      { name: 'قهوة مطحونة 250غ', qty: 1, unitPrice: 450, total: 450 },
    ],
    subtotal: 765,
    discount: 15,
    total: 750,
    paid: 1000,
    change: 250,
    paymentMethod: 'cash',
    customer: { name: 'محمد بن علي', phone: '0550 00 00 00', balance: 3200 },
  };
}

function el(
  id: string,
  type: ReceiptElement['type'],
  x: number,
  y: number,
  width: number,
  height: number,
  extra: Partial<ReceiptElement> = {},
): ReceiptElement {
  return { id, type, x, y, width, height, color: '#000000', fontSize: 11, bold: false, align: 'center', visible: true, ...extra };
}

export function defaultTemplate(paperWidthMm = 80): ReceiptTemplate {
  const W = mmToPx(paperWidthMm);
  const pad = mmToPx(sideMarginMm(paperWidthMm));
  const w = W - pad * 2;
  const bcW = Math.min(w, 200);
  return {
    version: 1,
    paperWidthMm,
    elements: [
      el('logo', 'logo', Math.round((W - 90) / 2), 4, 90, 60, { visible: false }),
      el('shopName', 'text', pad, 8, w, 30, { text: '{shop.name}', fontSize: 20, bold: true }),
      el('shopInfo', 'text', pad, 40, w, 32, { text: '{shop.address}\n{shop.phone}' }),
      el('div1', 'divider', pad, 76, w, 8),
      el('meta', 'meta', pad, 86, w, 48, { align: 'right' }),
      el('items', 'items', pad, 138, w, 92, { align: 'right' }),
      el('totals', 'totals', pad, 236, w, 100, { fontSize: 12, align: 'right' }),
      el('customer', 'customer', pad, 340, w, 34, { align: 'right' }),
      el('thanks', 'text', pad, 378, w, 22, { text: 'شكراً لزيارتكم', fontSize: 13, bold: true }),
      el('barcode', 'barcode', Math.round((W - bcW) / 2), 404, bcW, 50),
    ],
  };
}

/** Reflow a saved receipt template to the selected roll width without changing its vertical layout. */
export function fitReceiptTemplate(tpl: ReceiptTemplate, targetWidthMm: number): ReceiptTemplate {
  if (!Number.isFinite(targetWidthMm) || targetWidthMm <= 0 || tpl.paperWidthMm === targetWidthMm) return tpl;
  const fromPad = mmToPx(sideMarginMm(tpl.paperWidthMm));
  const toPad = mmToPx(sideMarginMm(targetWidthMm));
  const fromContent = Math.max(1, mmToPx(tpl.paperWidthMm) - fromPad * 2);
  const toContent = Math.max(1, mmToPx(targetWidthMm) - toPad * 2);
  const ratio = toContent / fromContent;
  return {
    ...tpl,
    paperWidthMm: targetWidthMm,
    elements: tpl.elements.map((e) => ({
      ...e,
      x: Math.round(toPad + (e.x - fromPad) * ratio),
      width: Math.max(1, Math.round(e.width * ratio)),
    })),
  };
}

function fill(text: string, shop: ShopSettings): string {
  return text
    .replace(/\{shop\.name\}/g, shop.name)
    .replace(/\{shop\.phone\}/g, shop.phone)
    .replace(/\{shop\.address\}/g, shop.address);
}

const row = (k: string, v: string, style = '') =>
  `<tr style="${style}"><td>${k}</td><td style="text-align:left;white-space:nowrap" dir="ltr">${v}</td></tr>`;

/** Inner HTML of one element (no positioning). */
export function elementInner(e: ReceiptElement, { shop, data }: ReceiptCtx): string {
  const m = (n: number) => formatMoneyPlain(n, shop.decimals, shop.currency);
  switch (e.type) {
    case 'text':
      return escapeHtml(fill(e.text ?? '', shop))
        .split('\n')
        .filter((l) => l.trim() !== '')
        .join('<br>');
    case 'logo':
      return e.imageData
        ? `<img src="${e.imageData}" style="display:block;width:100%;height:${e.height}px;object-fit:contain">`
        : '';
    case 'divider':
      return `<div style="border-top:1px dashed ${e.color};margin-top:${Math.max(0, Math.floor(e.height / 2) - 1)}px"></div>`;
    case 'meta':
      return [
        `وصل رقم: <b dir="ltr">${escapeHtml(data.receiptNo)}</b>`,
        `التاريخ: <span dir="ltr">${escapeHtml(data.date)}</span>`,
        `البائع: ${escapeHtml(data.cashier)}`,
      ].join('<br>');
    case 'items': {
      const narrow = e.width < 230;
      if (narrow) {
        const body = data.items
          .map(
            (it) =>
              `<tr><td colspan="2" style="padding-top:3px">${escapeHtml(it.name)}</td></tr>` +
              `<tr><td dir="ltr" style="text-align:right">${formatQty(it.qty)} × ${formatMoneyPlain(it.unitPrice, shop.decimals, '')}</td>` +
              `<td dir="ltr" style="text-align:left;white-space:nowrap">${formatMoneyPlain(it.total, shop.decimals, '')}</td></tr>`,
          )
          .join('');
        return `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="text-align:right;border-bottom:1px dashed ${e.color}">الصنف</th><th style="text-align:left;border-bottom:1px dashed ${e.color}">المجموع</th></tr></thead><tbody>${body}</tbody></table>`;
      }
      const th = `style="border-bottom:1px dashed ${e.color};padding:2px 1px;font-weight:bold"`;
      const body = data.items
        .map(
          (it) =>
            `<tr><td style="padding:2px 1px">${escapeHtml(it.name)}</td>` +
            `<td style="padding:2px 1px;text-align:center" dir="ltr">${formatQty(it.qty)}</td>` +
            `<td style="padding:2px 1px;text-align:center;white-space:nowrap" dir="ltr">${formatMoneyPlain(it.unitPrice, shop.decimals, '')}</td>` +
            `<td style="padding:2px 1px;text-align:left;white-space:nowrap" dir="ltr">${formatMoneyPlain(it.total, shop.decimals, '')}</td></tr>`,
        )
        .join('');
      return (
        `<table style="width:100%;border-collapse:collapse"><thead><tr>` +
        `<th ${th} align="right">الصنف</th><th ${th}>الكمية</th><th ${th}>السعر</th><th ${th} align="left">المجموع</th>` +
        `</tr></thead><tbody>${body}</tbody></table>` +
        `<div style="border-top:1px dashed ${e.color};margin-top:2px"></div>`
      );
    }
    case 'totals': {
      const big = `font-size:${Math.round(e.fontSize * 1.35)}px;font-weight:bold`;
      const credit = data.paymentMethod !== 'cash';
      return (
        `<table style="width:100%;border-collapse:collapse">` +
        row('المجموع', m(data.subtotal)) +
        (data.discount > 0 ? row('الخصم', '- ' + m(data.discount)) : '') +
        row('الإجمالي', m(data.total), big) +
        row(credit ? 'المدفوع الآن' : 'المدفوع', m(data.paid)) +
        (credit ? row('الباقي ديناً', m(Math.max(0, data.total - data.paid))) : row('الباقي', m(data.change))) +
        `</table>`
      );
    }
    case 'customer':
      if (!data.customer) return '';
      return (
        `الزبون: <b>${escapeHtml(data.customer.name)}</b>` +
        (data.customer.phone ? ` <span dir="ltr">${escapeHtml(data.customer.phone)}</span>` : '') +
        `<br>الدين الإجمالي: <b dir="ltr">${m(data.customer.balance)}</b>`
      );
    case 'barcode': {
      const h = Math.max(16, e.height - 14);
      const svg = code128Svg(data.receiptNo, e.width, h, e.color);
      return `${svg}<div style="text-align:center;font-size:10px;letter-spacing:2px" dir="ltr">${escapeHtml(data.receiptNo)}</div>`;
    }
    default:
      return '';
  }
}

export function elementStyle(e: ReceiptElement): string {
  return [
    `width:${e.width}px`,
    `color:${e.color}`,
    `font-size:${e.fontSize}px`,
    `font-weight:${e.bold ? 'bold' : 'normal'}`,
    `text-align:${e.align}`,
    'line-height:1.35',
    'box-sizing:border-box',
    'overflow-wrap:anywhere',
  ].join(';');
}

export function itemsElement(tpl: ReceiptTemplate): ReceiptElement {
  return tpl.elements.find((x) => x.type === 'items') ?? defaultTemplate(tpl.paperWidthMm).elements.find((x) => x.type === 'items')!;
}

/** Full printable HTML document. */
export function renderReceiptHtml(tpl: ReceiptTemplate, ctx: ReceiptCtx, bottomFeedMm = 10): string {
  const W = mmToPx(tpl.paperWidthMm);
  const items = itemsElement(tpl);
  const tableBottom = items.y + items.height;
  const visible = tpl.elements.filter((e) => e.visible && e.type !== 'items');
  const header = visible.filter((e) => e.y < items.y);
  const footer = visible.filter((e) => e.y >= items.y);
  const abs = (e: ReceiptElement, top: number) =>
    `<div style="position:absolute;left:${e.x}px;top:${top}px;${elementStyle(e)}">${elementInner(e, ctx)}</div>`;
  const footerH = footer.reduce((mx, e) => Math.max(mx, e.y - tableBottom + e.height), 0);

  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>receipt</title><style>
@page{margin:0}
html,body{margin:0;padding:0;background:#fff;overflow:hidden}
body{width:${W}px;font-family:${RECEIPT_FONT};color:#000;-webkit-print-color-adjust:exact}
table{border-spacing:0}
td,th{padding:1px 0;vertical-align:top}
</style></head><body>
<div style="position:relative;width:${W}px;height:${items.y}px">${header.map((e) => abs(e, e.y)).join('')}</div>
${items.visible ? `<div style="margin-left:${items.x}px;${elementStyle(items)}">${elementInner(items, ctx)}</div>` : ''}
<div data-zone style="position:relative;width:${W}px;height:${Math.max(0, footerH)}px">${footer.map((e) => abs(e, e.y - tableBottom)).join('')}</div>
<div style="height:${mmToPx(bottomFeedMm)}px"></div>
</body></html>`;
}

/**
 * Grow the footer zone to its real content height (customer block, long names…).
 * Self-contained: main calls it through executeJavaScript(fn.toString()).
 */
export function fixReceiptLayout(doc: Document): number {
  const zones = doc.querySelectorAll('[data-zone]');
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i] as HTMLElement;
    let max = 0;
    for (let j = 0; j < z.children.length; j++) {
      const c = z.children[j] as HTMLElement;
      const b = c.offsetTop + c.offsetHeight;
      if (b > max) max = b;
    }
    z.style.height = max + 'px';
  }
  return Math.ceil(doc.documentElement.scrollHeight);
}
