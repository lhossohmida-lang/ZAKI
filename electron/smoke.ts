// `npm run smoke` → runs inside Electron 22, on a throw-away DB in %TEMP%.
// Proves: native better-sqlite3 loads under Electron ABI, schema migrates,
// and paginated queries stay fast with a big catalogue.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { closeDatabase, getDb, getShop, openDatabase } from './db';
import { SCHEMA_VERSION } from './db/migrations';
import { code128SelfTest } from '../shared/code128';
import { defaultTemplate, renderReceiptHtml, sampleReceiptData } from '../shared/receipt';

const N_PRODUCTS = 50_000;
const N_SALES = 100_000;

function time<T>(fn: () => T): { ms: number; result: T } {
  const t = process.hrtime.bigint();
  const result = fn();
  return { ms: Number(process.hrtime.bigint() - t) / 1e6, result };
}

export function runSmoke(): number {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoppos-smoke-'));
  const file = path.join(dir, 'smoke.db');
  const out: Record<string, unknown> = {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    arch: process.arch,
  };
  let code = 0;
  try {
    openDatabase(file);
    const db = getDb();
    out.sqlite = (db.prepare('SELECT sqlite_version() v').get() as { v: string }).v;
    out.schemaVersion = db.pragma('user_version', { simple: true });
    if (out.schemaVersion !== SCHEMA_VERSION) throw new Error('schema version mismatch');

    // re-open → migrations must be idempotent
    closeDatabase();
    openDatabase(file);

    const cats = ['مواد غذائية', 'مشروبات', 'تنظيف', 'حلويات', 'ألبان', 'معلبات', 'عطور', 'أدوات'];
    const conn = getDb();
    conn.prepare("INSERT INTO users(username, password_hash, role) VALUES ('smoke', 'x', 'admin')").run();

    const insProduct = conn.prepare(
      `INSERT INTO products(name, category, type, barcode, units_per_carton, carton_price, purchase_price, selling_price, stock, min_stock)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insBarcode = conn.prepare('INSERT INTO product_barcodes(barcode, product_id) VALUES (?, ?)');
    const seedProducts = time(() =>
      conn.transaction(() => {
        for (let i = 1; i <= N_PRODUCTS; i++) {
          const carton = i % 3 === 0;
          const upc = carton ? 24 : 1;
          const cost = 20 + (i % 500);
          const bc = String(6130000000000 + i);
          const r = insProduct.run(
            `منتج تجريبي ${i}`,
            cats[i % cats.length],
            carton ? 'carton' : 'unit',
            bc,
            upc,
            carton ? cost * upc : 0,
            cost,
            Math.round(cost * 1.25),
            i % 40,
            5,
          );
          insBarcode.run(bc, r.lastInsertRowid);
        }
      })(),
    );

    const insSale = conn.prepare(
      `INSERT INTO sales(receipt_no, subtotal, total, paid, cost_total, payment_method, cashier_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'cash', 1, datetime('now','localtime', ?))`,
    );
    const seedSales = time(() =>
      conn.transaction(() => {
        for (let i = 1; i <= N_SALES; i++) {
          const total = 100 + (i % 900);
          insSale.run(`S${i}`, total, total, total, total * 0.8, `-${i % 365} days`);
        }
      })(),
    );

    const q = {
      barcodeLookup: time(() =>
        conn
          .prepare(
            'SELECT p.* FROM product_barcodes b JOIN products p ON p.id = b.product_id WHERE b.barcode = ?',
          )
          .get('6130000043210'),
      ),
      firstPage: time(
        () => conn.prepare('SELECT id, name FROM products WHERE active = 1 ORDER BY id DESC LIMIT 50').all().length,
      ),
      deepKeysetPage: time(
        () =>
          conn
            .prepare('SELECT id, name FROM products WHERE active = 1 AND id < ? ORDER BY id DESC LIMIT 50')
            .all(1200).length,
      ),
      searchSubstring: time(
        () =>
          conn
            .prepare("SELECT id, name FROM products WHERE active = 1 AND name LIKE ? ORDER BY id DESC LIMIT 50")
            .all('%4321%').length,
      ),
      categoryPage: time(
        () =>
          conn
            .prepare('SELECT id, name FROM products WHERE category = ? ORDER BY id DESC LIMIT 50')
            .all('مشروبات').length,
      ),
      lowStockCount: time(
        () =>
          (conn.prepare('SELECT COUNT(*) c FROM products WHERE active = 1 AND stock <= min_stock').get() as {
            c: number;
          }).c,
      ),
      salesMonthSum: time(() =>
        conn
          .prepare(
            `SELECT COUNT(*) n, SUM(total) total, SUM(total - cost_total) profit FROM sales
             WHERE created_at >= datetime('now','localtime','-30 days')`,
          )
          .get(),
      ),
      salesByDay: time(
        () =>
          conn
            .prepare(
              `SELECT date(created_at) d, SUM(total) t FROM sales
               WHERE created_at >= datetime('now','localtime','-30 days') GROUP BY d`,
            )
            .all().length,
      ),
    };

    const ms = (x: { ms: number }) => Math.round(x.ms * 100) / 100;
    out.seed = { products: N_PRODUCTS, productsMs: ms(seedProducts), sales: N_SALES, salesMs: ms(seedSales) };
    out.queriesMs = Object.fromEntries(Object.entries(q).map(([k, v]) => [k, ms(v)]));
    out.checks = {
      barcodeFound: !!q.barcodeLookup.result,
      firstPageRows: q.firstPage.result,
      deepPageRows: q.deepKeysetPage.result,
      searchRows: q.searchSubstring.result,
      lowStock: q.lowStockCount.result,
    };
    out.slowest = Math.max(...Object.values(q).map((v) => v.ms));
    if (!code128SelfTest()) throw new Error('code128 table broken');
    const html = renderReceiptHtml(defaultTemplate(80), { shop: getShop(), data: sampleReceiptData() }, 10);
    if (!html.includes('<svg') || !html.includes('حليب')) throw new Error('receipt render broken');
    out.receiptHtmlBytes = html.length;
    out.result = 'PASS';
  } catch (err) {
    out.result = 'FAIL';
    out.error = err instanceof Error ? err.stack : String(err);
    code = 1;
  } finally {
    closeDatabase();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const json = JSON.stringify(out, null, 2);
  console.log(json);
  fs.writeFileSync(path.join(os.tmpdir(), 'shoppos-smoke-result.json'), json);
  return code;
}
