// Step 4: products (carton→unit / unit→unit), multiple barcodes, keyset search, inventory alerts.
import { audit, getDb, getShop, keysetPage, moveStock, NEXT_PRODUCT_UPDATED_AT_SQL, round2 } from '../db';
import { syncSoon } from '../cloud/sync';
import { AppError } from '../errors';
import { handle, pageLimit } from '../ipc/registry';
import { bool, id as vId, num, oneOf, optDate, optStr, str } from '../lib/validate';
import { canSeeCost, hasPermission, type SessionUser } from '../../shared/permissions';
import { normalizeSearch } from '../../shared/text';
import type { InventoryCounts, Page, Product, ProductInput, ProductQuery, StockMovement } from '../../shared/types';

export interface DbProduct {
  id: number;
  name: string;
  category: string;
  type: 'carton' | 'unit';
  barcode: string | null;
  units_per_carton: number;
  carton_price: number;
  purchase_price: number;
  selling_price: number;
  stock: number;
  min_stock: number;
  expiry: string | null;
  active: number;
  is_quick: number;
  created_at: string;
  updated_at: string;
  barcodes_str?: string | null;
}

const SELECT = `SELECT p.*, (SELECT group_concat(barcode, ' ') FROM product_barcodes b WHERE b.product_id = p.id) AS barcodes_str FROM products p`;

export function toProduct(r: DbProduct, showCost: boolean): Product {
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    type: r.type,
    barcode: r.barcode,
    barcodes: r.barcodes_str ? r.barcodes_str.split(' ') : [],
    unitsPerCarton: r.units_per_carton,
    cartonPrice: showCost ? r.carton_price : null,
    purchasePrice: showCost ? r.purchase_price : null,
    sellingPrice: r.selling_price,
    stock: r.stock,
    minStock: r.min_stock,
    expiry: r.expiry,
    isQuick: r.is_quick === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function getProductRow(id: number): DbProduct | undefined {
  return getDb().prepare(`${SELECT} WHERE p.id = ?`).get(id) as DbProduct | undefined;
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

/** Shared WHERE builder for product lists / counts / CSV. */
export function productFilters(q: ProductQuery | undefined, where: string[], params: unknown[]): void {
  where.push('p.active = 1');
  const search = (q?.search ?? '').trim();
  if (search) {
    const words = normalizeSearch(search).split(' ').filter(Boolean).slice(0, 6);
    const conds = words.map(() => "p.search_key LIKE ? ESCAPE '\\'");
    const nameCond = conds.length ? `(${conds.join(' AND ')})` : '0';
    where.push(`(${nameCond} OR p.id IN (SELECT product_id FROM product_barcodes WHERE barcode = ?))`);
    params.push(...words.map((w) => `%${likeEscape(w)}%`), search);
  }
  if (q?.category) {
    where.push('p.category = ?');
    params.push(q.category);
  }
  const days = getShop().expiryAlertDays || 30;
  switch (q?.filter) {
    case 'low':
      where.push('p.stock > 0 AND p.stock <= p.min_stock');
      break;
    case 'out':
      where.push('p.stock <= 0');
      break;
    case 'expiring':
      where.push(
        `p.expiry IS NOT NULL AND p.expiry >= date('now','localtime') AND p.expiry <= date('now','localtime','+${Math.floor(days)} days')`,
      );
      break;
    case 'expired':
      where.push("p.expiry IS NOT NULL AND p.expiry < date('now','localtime')");
      break;
    default:
      break;
  }
}

export function inventoryCounts(): InventoryCounts {
  const days = Math.floor(getShop().expiryAlertDays || 30);
  return getDb()
    .prepare(
      `SELECT COUNT(*) AS "all",
        COALESCE(SUM(stock > 0 AND stock <= min_stock), 0) AS low,
        COALESCE(SUM(stock <= 0), 0) AS out,
        COALESCE(SUM(expiry IS NOT NULL AND expiry >= date('now','localtime') AND expiry <= date('now','localtime','+${days} days')), 0) AS expiring,
        COALESCE(SUM(expiry IS NOT NULL AND expiry < date('now','localtime')), 0) AS expired
       FROM products WHERE active = 1`,
    )
    .get() as InventoryCounts;
}

function cleanBarcodes(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const raw of v) {
    if (typeof raw !== 'string') continue;
    const b = raw.trim();
    if (!b) continue;
    if (b.length > 48 || /\s/.test(b)) throw new AppError('VALIDATION', `باركود غير صالح: ${b}`);
    if (!out.includes(b)) out.push(b);
  }
  if (out.length > 20) throw new AppError('VALIDATION', 'عدد الباركودات كبير جداً (20 كحد أقصى)');
  return out;
}

function ean13Check(d12: string): number {
  let s = 0;
  for (let i = 0; i < 12; i++) s += +d12[i] * (i % 2 === 0 ? 1 : 3);
  return (10 - (s % 10)) % 10;
}

function saveProduct(input: ProductInput, user: SessionUser): Product {
  const isNew = !input?.id;
  if (isNew && !hasPermission(user, 'products.add')) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية إضافة منتجات');
  if (!isNew && !hasPermission(user, 'products.edit')) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية تعديل المنتجات');

  const name = str(input.name, 'اسم المنتج', 1, 120);
  const category = optStr(input.category, 60).replace(/\s+/g, ' ');
  const type = oneOf(input.type, ['carton', 'unit'] as const, 'نوع المنتج');
  const upc = type === 'carton' ? num(input.unitsPerCarton, 'عدد الوحدات في الكرتونة', { min: 1, max: 100000, int: true }) : 1;
  let cartonPrice = 0;
  let purchasePrice: number;
  if (type === 'carton') {
    cartonPrice = num(input.cartonPrice, 'سعر الكرتونة', { min: 0 });
    purchasePrice = cartonPrice / upc;
  } else {
    purchasePrice = num(input.purchasePrice, 'سعر الشراء', { min: 0 });
  }
  const sellingPrice = num(input.sellingPrice, 'سعر البيع', { min: 0 });
  const minStock = num(input.minStock ?? 0, 'الحد الأدنى', { min: 0 });
  const expiry = optDate(input.expiry, 'تاريخ الصلاحية');
  const barcodes = cleanBarcodes(input.barcodes);
  const isQuick = bool(input.isQuick);
  const conn = getDb();

  const dupName = conn
    .prepare('SELECT id FROM products WHERE active = 1 AND name = ? AND id <> ?')
    .get(name, input.id ?? 0) as { id: number } | undefined;
  if (dupName) throw new AppError('CONFLICT', `يوجد منتج بنفس الاسم: ${name}`);
  for (const b of barcodes) {
    const d = conn
      .prepare('SELECT p.name FROM product_barcodes b JOIN products p ON p.id = b.product_id WHERE b.barcode = ? AND b.product_id <> ?')
      .get(b, input.id ?? 0) as { name: string } | undefined;
    if (d) throw new AppError('CONFLICT', `الباركود ${b} مستعمل للمنتج «${d.name}»`);
  }

  const searchKey = normalizeSearch(`${name} ${category}`);
  const id = conn.transaction(() => {
    let pid: number;
    if (isNew) {
      const r = conn
        .prepare(
          `INSERT INTO products(name, category, type, barcode, units_per_carton, carton_price, purchase_price, selling_price, min_stock, expiry, is_quick, search_key, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NEXT_PRODUCT_UPDATED_AT_SQL})`,
        )
        .run(name, category, type, barcodes[0] ?? null, upc, cartonPrice, purchasePrice, sellingPrice, minStock, expiry, isQuick ? 1 : 0, searchKey);
      pid = Number(r.lastInsertRowid);
      const initial = num(input.initialStock ?? 0, 'الكمية الأولية', { min: 0 });
      if (initial > 0) moveStock(pid, initial, 'initial', null, user.id, 'رصيد أولي');
      audit(user.id, 'product.create', 'product', pid, { name, sellingPrice, purchasePrice: round2(purchasePrice), initialStock: initial });
    } else {
      pid = vId(input.id);
      const before = getProductRow(pid);
      if (!before || !before.active) throw new AppError('NOT_FOUND', 'المنتج غير موجود');
      conn
        .prepare(
          `UPDATE products SET name = ?, category = ?, type = ?, barcode = ?, units_per_carton = ?, carton_price = ?, purchase_price = ?,
             selling_price = ?, min_stock = ?, expiry = ?, is_quick = ?, search_key = ?, updated_at = ${NEXT_PRODUCT_UPDATED_AT_SQL} WHERE id = ?`,
        )
        .run(name, category, type, barcodes[0] ?? null, upc, cartonPrice, purchasePrice, sellingPrice, minStock, expiry, isQuick ? 1 : 0, searchKey, pid);
      const changes: Record<string, [unknown, unknown]> = {};
      const cmp = (k: string, a: unknown, b: unknown) => {
        if (a !== b) changes[k] = [a, b];
      };
      cmp('name', before.name, name);
      cmp('sellingPrice', before.selling_price, sellingPrice);
      cmp('purchasePrice', round2(before.purchase_price), round2(purchasePrice));
      cmp('type', before.type, type);
      cmp('category', before.category, category);
      if (Object.keys(changes).length) {
        audit(user.id, changes.sellingPrice ? 'product.price_change' : 'product.update', 'product', pid, { name, changes });
      }
    }
    conn.prepare('DELETE FROM product_barcodes WHERE product_id = ?').run(pid);
    const ins = conn.prepare('INSERT INTO product_barcodes(barcode, product_id) VALUES (?, ?)');
    for (const b of barcodes) ins.run(b, pid);
    return pid;
  })();
  return toProduct(getProductRow(id)!, true);
}

export function registerProducts(): void {
  handle<ProductQuery, Page<Product>>('products:list', {}, (q, { user }) => {
    const where: string[] = [];
    const params: unknown[] = [];
    productFilters(q, where, params);
    const page = keysetPage<DbProduct>((w) => `${SELECT} ${w}`, where, params, q?.cursor, pageLimit(q?.limit), 'p.id');
    const show = canSeeCost(user);
    return { rows: page.rows.map((r) => toProduct(r, show)), nextCursor: page.nextCursor };
  });

  handle<{ id: number }, Product>('products:get', {}, (a, { user }) => {
    const r = getProductRow(vId(a?.id));
    if (!r || !r.active) throw new AppError('NOT_FOUND', 'المنتج غير موجود');
    return toProduct(r, canSeeCost(user));
  });

  handle<{ barcode: string }, Product | null>('products:byBarcode', {}, (a, { user }) => {
    const bc = typeof a?.barcode === 'string' ? a.barcode.trim() : '';
    if (!bc) return null;
    const r = getDb()
      .prepare(`${SELECT} WHERE p.active = 1 AND p.id = (SELECT product_id FROM product_barcodes WHERE barcode = ?)`)
      .get(bc) as DbProduct | undefined;
    return r ? toProduct(r, canSeeCost(user)) : null;
  });

  handle<void, Product[]>('products:quick', {}, (_a, { user }) => {
    const rows = getDb().prepare(`${SELECT} WHERE p.is_quick = 1 AND p.active = 1 ORDER BY p.name LIMIT 60`).all() as DbProduct[];
    const show = canSeeCost(user);
    return rows.map((r) => toProduct(r, show));
  });

  handle<void, string[]>('products:categories', {}, () =>
    (
      getDb()
        .prepare("SELECT DISTINCT category FROM products WHERE active = 1 AND category <> '' ORDER BY category LIMIT 500")
        .all() as { category: string }[]
    ).map((r) => r.category),
  );

  handle<ProductInput, Product>('products:save', {}, (a, { user }) => {
    const product = saveProduct(a ?? ({} as ProductInput), user!);
    syncSoon();
    return product;
  });

  handle<{ id: number }, true>('products:delete', { perm: 'products.delete' }, (a, { user }) => {
    const pid = vId(a?.id);
    const r = getProductRow(pid);
    if (!r || !r.active) throw new AppError('NOT_FOUND', 'المنتج غير موجود');
    const conn = getDb();
    conn.transaction(() => {
      conn.prepare(`UPDATE products SET active = 0, is_quick = 0, updated_at = ${NEXT_PRODUCT_UPDATED_AT_SQL} WHERE id = ?`).run(pid);
      conn.prepare('DELETE FROM product_barcodes WHERE product_id = ?').run(pid);
      audit(user!.id, 'product.delete', 'product', pid, { name: r.name, stock: r.stock });
    })();
    syncSoon();
    return true;
  });

  handle<{ id: number; newStock: number; note: string }, Product>('products:adjustStock', { perm: 'products.edit' }, (a, { user }) => {
    const pid = vId(a?.id);
    const newStock = num(a?.newStock, 'الكمية الجديدة', { min: -1e9, max: 1e9 });
    const note = optStr(a?.note, 200);
    const r = getProductRow(pid);
    if (!r || !r.active) throw new AppError('NOT_FOUND', 'المنتج غير موجود');
    const delta = Math.round((newStock - r.stock) * 1000) / 1000;
    if (delta !== 0) {
      getDb().transaction(() => {
        moveStock(pid, delta, 'adjust', null, user!.id, note || 'جرد');
        audit(user!.id, 'product.stock_adjust', 'product', pid, { name: r.name, from: r.stock, to: newStock, note });
      })();
      syncSoon();
    }
    return toProduct(getProductRow(pid)!, canSeeCost(user));
  });

  handle<{ id: number; cursor?: number | null; limit?: number }, Page<StockMovement>>('products:movements', {}, (a) => {
    const page = keysetPage<{
      id: number;
      type: StockMovement['type'];
      qty: number;
      stock_after: number;
      ref_id: number | null;
      user_name: string | null;
      note: string;
      created_at: string;
    }>(
      (w) =>
        `SELECT m.*, COALESCE(NULLIF(u.full_name,''), u.username) AS user_name FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id ${w}`,
      ['m.product_id = ?'],
      [vId(a?.id)],
      a?.cursor,
      pageLimit(a?.limit),
      'm.id',
    );
    return {
      nextCursor: page.nextCursor,
      rows: page.rows.map((r) => ({
        id: r.id,
        type: r.type,
        qty: r.qty,
        stockAfter: r.stock_after,
        refId: r.ref_id,
        userName: r.user_name,
        note: r.note,
        createdAt: r.created_at,
      })),
    };
  });

  handle<void, InventoryCounts>('products:counts', {}, () => inventoryCounts());

  handle<void, string>('products:newBarcode', {}, () => {
    const conn = getDb();
    for (let i = 0; i < 50; i++) {
      const d12 = '200' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
      const code = d12 + ean13Check(d12);
      if (!conn.prepare('SELECT 1 FROM product_barcodes WHERE barcode = ?').get(code)) return code;
    }
    throw new AppError('INTERNAL', 'تعذّر توليد باركود');
  });
}
