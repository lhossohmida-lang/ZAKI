// Step 8: printers list, silent receipt printing (auto height), A4 documents.
import { app, BrowserWindow } from 'electron';
import fs from 'fs';
import path from 'path';
import { getDb, getPrinter, getSetting, getShop } from '../db';
import { AppError } from '../errors';
import { handle } from '../ipc/registry';
import { id as vId } from '../lib/validate';
import { getSaleDetail } from './sales';
import { defaultTemplate, fixReceiptLayout, mmToPx, renderReceiptHtml, sampleReceiptData } from '../../shared/receipt';
import type { PrinterInfo, ReceiptData, ReceiptTemplate } from '../../shared/types';
import type { SessionUser } from '../../shared/permissions';

const MICRONS_PER_PX = 25400 / 96;

export function currentTemplate(): ReceiptTemplate {
  const t = getSetting<ReceiptTemplate>('receipt_template');
  return t && Array.isArray(t.elements) ? t : defaultTemplate(getPrinter().paperWidthMm);
}

interface PrintJob {
  html: string;
  silent: boolean;
  deviceName?: string;
  copies?: number;
  /** receipt mode: page width = paper, height = measured content */
  receiptWidthMm?: number;
  landscape?: boolean;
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
      }
      await new Promise<void>((resolve, reject) => {
        win.webContents.print(
          {
            silent: job.silent,
            deviceName: job.deviceName || undefined,
            printBackground: true,
            copies: Math.max(1, Math.min(job.copies ?? 1, 10)),
            margins: { marginType: job.receiptWidthMm ? 'none' : 'default' },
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
  const tpl = template && Array.isArray(template.elements) ? template : currentTemplate();
  const html = renderReceiptHtml(tpl, { shop: getShop(), data }, printer.bottomFeedMm);
  await printHtml({
    html,
    silent: true,
    deviceName: printer.deviceName,
    copies: printer.copies,
    receiptWidthMm: printer.paperWidthMm >= 200 ? 210 : tpl.paperWidthMm,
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

  handle<{ html: string; landscape?: boolean }, true>('print:html', {}, async (a) => {
    if (typeof a?.html !== 'string' || a.html.length > 5_000_000) throw new AppError('VALIDATION', 'مستند غير صالح');
    await printHtml({ html: a.html, silent: false, landscape: a.landscape });
    return true as const;
  });
}
