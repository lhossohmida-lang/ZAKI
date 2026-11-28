// Step 8: printers list, silent receipt printing (auto height), A4 documents.
import { app, BrowserWindow } from 'electron';
import fs from 'fs';
import path from 'path';
import { getDb, getPrinter, getSetting, getShop } from '../db';
import { AppError } from '../errors';
import { handle } from '../ipc/registry';
import { id as vId } from '../lib/validate';
import { getSaleDetail } from './sales';
import { cleanLabelTemplate } from '../ipc/labelTemplate';
import { workerCardsReceiptHtml } from '../../shared/workerCard';
import { defaultTemplate, fitReceiptTemplate, fixReceiptLayout, mmToPx, renderReceiptHtml, sampleReceiptData } from '../../shared/receipt';
import { defaultLabelTemplate, labelDataFromProduct, MAX_LABELS_PER_JOB, renderLabelsHtml, sampleLabelData } from '../../shared/label';
import type { LabelData, LabelPrintItem, LabelTemplate, PrinterInfo, ReceiptData, ReceiptTemplate } from '../../shared/types';
import type { SessionUser } from '../../shared/permissions';

const MICRONS_PER_PX = 25400 / 96;

export function currentTemplate(): ReceiptTemplate {
  const t = getSetting<ReceiptTemplate>('receipt_template');
  const width = getPrinter().paperWidthMm;
  return fitReceiptTemplate(t && Array.isArray(t.elements) ? t : defaultTemplate(width), width);
}

export function currentLabelTemplate(): LabelTemplate {
  const t = getSetting<LabelTemplate>('label_template');
  return t && Array.isArray(t.elements) ? t : defaultLabelTemplate();
}

interface PrintJob {
  html: string;
  silent: boolean;
  deviceName?: string;
  copies?: number;
  /** receipt mode: page width = paper, height = measured content */
  receiptWidthMm?: number;
  /** fixed page size (labels): one page per label */
  pageMm?: { width: number; height: number };
  landscape?: boolean;
}

/** Tests: SHOPPOS_PRINT_TO_PDF_DIR=<dir> writes every job as a PDF there instead of printing. */
async function printToPdfForTests(win: BrowserWindow, pageSize: Electron.WebContentsPrintOptions['pageSize'], dir: string): Promise<void> {
  const inches = typeof pageSize === 'object' && pageSize ? { width: pageSize.width / 25400, height: pageSize.height / 25400 } : 'A4';
  const pdf = await win.webContents.printToPDF({
    printBackground: true,
    pageSize: inches as 'A4',
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `print-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.pdf`), pdf);
}

let queue: Promise<unknown> = Promise.resolve();

/** Prints in a hidden sandboxed window. Jobs are serialized (one printer, one job at a time). */
export function printHtml(job: PrintJob): Promise<void> {
  const run = async () => {
    const file = path.join(app.getPath('temp'), `shoppos-print-${process.pid}-${Date.now()}.html`);
    fs.writeFileSync(file, job.html, 'utf8');
    const widthPx = job.receiptWidthMm ? mmToPx(job.receiptWidthMm) : 800;
    const win = new BrowserWindow({
      show: false,
      width: Math.max(widthPx, 200),
      height: 600,
      // JS only needed to measure receipt height; arbitrary A4 documents print with JS off
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: !!job.receiptWidthMm },
    });
    try {
      await win.loadFile(file);
      let pageSize: Electron.WebContentsPrintOptions['pageSize'] = 'A4';
      if (job.receiptWidthMm) {
        const h: number = await win.webContents.executeJavaScript(`(${fixReceiptLayout.toString()})(document)`);
        pageSize = {
          width: Math.round(job.receiptWidthMm * 1000),
          height: Math.max(Math.ceil((h + 2) * MICRONS_PER_PX), 20000),
        };
      } else if (job.pageMm) {
        pageSize = { width: Math.round(job.pageMm.width * 1000), height: Math.round(job.pageMm.height * 1000) };
      }
      const pdfDir = process.env.SHOPPOS_PRINT_TO_PDF_DIR;
      if (pdfDir) return await printToPdfForTests(win, pageSize, pdfDir);
      await new Promise<void>((resolve, reject) => {
        win.webContents.print(
          {
            silent: job.silent,
            deviceName: job.deviceName || undefined,
            printBackground: true,
            copies: Math.max(1, Math.min(job.copies ?? 1, 10)),
            margins: { marginType: job.receiptWidthMm || job.pageMm ? 'none' : 'default' },
            pageSize,
            landscape: !!job.landscape,
          },
          (ok, reason) => {
            if (ok) resolve();
            else if (/cancel/i.test(reason)) resolve();
            else reject(new AppError('INTERNAL', `فشلت الطباعة: ${reason}`));
          },
        );
      });
    } finally {
      win.destroy();
      fs.unlink(file, () => undefined);
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

export function receiptDataForSale(saleId: number, user: SessionUser | null): ReceiptData {
  const s = getSaleDetail(saleId, user);
  let customer: ReceiptData['customer'] = null;
  if (s.customerId) {
    const c = getDb().prepare('SELECT name, phone, total_debt FROM credit_customers WHERE id = ?').get(s.customerId) as
      | { name: string; phone: string; total_debt: number }
      | undefined;
    if (c) customer = { name: c.name, phone: c.phone, balance: c.total_debt };
  }
  return {
    receiptNo: s.receiptNo,
    date: s.createdAt.slice(0, 16),
    cashier: s.cashierName,
    items: s.items.map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, total: i.lineTotal })),
    subtotal: s.subtotal,
    discount: s.discount,
    total: s.total,
    paid: s.paid,
    change: s.changeGiven,
    paymentMethod: s.paymentMethod,
    customer,
  };
}

async function printReceipt(data: ReceiptData, template?: ReceiptTemplate | null): Promise<void> {
  const printer = getPrinter();
  const source = template && Array.isArray(template.elements) ? template : currentTemplate();
  const tpl = fitReceiptTemplate(source, printer.paperWidthMm);
  const html = renderReceiptHtml(tpl, { shop: getShop(), data }, printer.bottomFeedMm);
  await printHtml({
    html,
    silent: true,
    deviceName: printer.deviceName,
    copies: printer.copies,
    receiptWidthMm: printer.paperWidthMm >= 200 ? 210 : printer.paperWidthMm,
  });
}

/** One entry per printed label (copies expanded), current prices from the DB. */
function labelsForItems(items: unknown): LabelData[] {
  if (!Array.isArray(items) || items.length === 0) throw new AppError('VALIDATION', 'اختر منتجاً واحداً على الأقل');
  const get = getDb().prepare(
    'SELECT name, selling_price AS sellingPrice, category, expiry, barcode FROM products WHERE id = ? AND active = 1',
  );
  const out: LabelData[] = [];
  for (const it of items as LabelPrintItem[]) {
    const copies = Math.floor(Number(it?.copies));
    if (!Number.isFinite(copies) || copies < 1) continue;
    const row = get.get(vId(it?.productId)) as { name: string; sellingPrice: number; category: string; expiry: string | null; barcode: string | null } | undefined;
    if (!row) throw new AppError('NOT_FOUND', 'المنتج غير موجود');
    const d = labelDataFromProduct(row);
    for (let i = 0; i < copies; i++) {
      if (out.length >= MAX_LABELS_PER_JOB) throw new AppError('VALIDATION', `الحد الأقصى ${MAX_LABELS_PER_JOB} ملصق في المرة الواحدة`);
      out.push(d);
    }
  }
  if (out.length === 0) throw new AppError('VALIDATION', 'عدد النسخ يجب أن يكون 1 على الأقل');
  return out;
}

async function printLabels(tpl: LabelTemplate, labels: LabelData[]): Promise<void> {
  await printHtml({
    html: renderLabelsHtml(tpl, getShop(), labels),
    silent: true,
    deviceName: tpl.deviceName,
    pageMm: { width: tpl.widthMm, height: tpl.heightMm },
  });
}

export function registerPrint(): void {
  handle<void, PrinterInfo[]>('printers:list', {}, async (_a, { event }) => {
    const list = await event.sender.getPrintersAsync();
    return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault }));
  });

  handle<{ saleId: number }, true>('print:receipt', { perm: 'sell' }, async (a, { user }) => {
    await printReceipt(receiptDataForSale(vId(a?.saleId), user));
    return true as const;
  });

  handle<{ template?: ReceiptTemplate | null }, true>('print:test', { perm: 'settings' }, async (a) => {
    await printReceipt(sampleReceiptData(), a?.template ?? null);
    return true as const;
  });

  // worker cards on the receipt printer (thermal roll), silent like a receipt
  handle<{ ids: number[] }, { cards: number }>('print:workerCards', { perm: 'employees' }, async (a) => {
    const ids = Array.isArray(a?.ids) ? a.ids.map((x) => vId(x)).slice(0, 50) : [];
    if (!ids.length) throw new AppError('VALIDATION', 'اختر عاملاً واحداً على الأقل');
    const rows = getDb()
      .prepare(`SELECT name, card_code AS cardCode FROM employees WHERE card_code IS NOT NULL AND id IN (${ids.map(() => '?').join(',')}) ORDER BY name`)
      .all(...ids) as { name: string; cardCode: string }[];
    if (!rows.length) throw new AppError('NOT_FOUND', 'العمال غير موجودين');
    const printer = getPrinter();
    const width = printer.paperWidthMm >= 200 ? 80 : printer.paperWidthMm;
    await printHtml({
      html: workerCardsReceiptHtml(rows, getShop().name, width, printer.bottomFeedMm),
      silent: true,
      deviceName: printer.deviceName,
      receiptWidthMm: width,
    });
    return { cards: rows.length };
  });

  // any signed-in user may print price tags (no cost data on them)
  handle<{ items: LabelPrintItem[] }, { labels: number }>('print:labels', {}, async (a) => {
    const labels = labelsForItems(a?.items);
    await printLabels(currentLabelTemplate(), labels);
    return { labels: labels.length };
  });

  handle<{ template: LabelTemplate }, true>('print:labelTest', { perm: 'settings' }, async (a) => {
    const tpl = cleanLabelTemplate(a?.template) ?? currentLabelTemplate();
    await printLabels(tpl, [sampleLabelData()]);
    return true as const;
  });

  handle<{ html: string; landscape?: boolean }, true>('print:html', {}, async (a) => {
    if (typeof a?.html !== 'string' || a.html.length > 5_000_000) throw new AppError('VALIDATION', 'مستند غير صالح');
    await printHtml({ html: a.html, silent: false, landscape: a.landscape });
    return true as const;
  });
}
