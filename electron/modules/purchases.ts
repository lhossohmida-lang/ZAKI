// Step 6b: purchases / goods receipt (carton logic + weighted-average cost).
import { addCashMovement, audit, dateRange, getDb, keysetPage, moveStock, NEXT_PRODUCT_UPDATED_AT_SQL, round2 } from '../db';
import { AppError } from '../errors';
import { handle, pageLimit } from '../ipc/registry';
import { bool, id as vId, num, optStr } from '../lib/validate';
import type { Page, PageRequest, DateRange, PurchaseDetail, PurchaseInput, PurchaseSummary } from '../../shared/types';

interface DbPurchase {
  id: number;
  supplier: string;
  total: number;
  note: string;
  user_name: string | null;
  items_count: number;
  created_at: string;
}

const SELECT = `SELECT p.*, COALESCE(NULLIF(u.full_name,''), u.username) AS user_name,
  (SELECT COUNT(*) FROM purchase_items i WHERE i.purchase_id = p.id) AS items_count
  FROM purchases p LEFT JOIN users u ON u.id = p.user_id`;

const toSummary = (r: DbPurchase): PurchaseSummary => ({
  id: r.id,
  supplier: r.supplier,
  total: r.total,
  note: r.note,
  userName: r.user_name,
  itemsCount: r.items_count,
  createdAt: r.created_at,
});

function getPurchase(id: number): PurchaseDetail {
  const r = getDb().prepare(`${SELECT} WHERE p.id = ?`).get(id) as DbPurchase | undefined;
  if (!r) throw new AppError('NOT_FOUND', 'الشراء غير موجود');
  const items = getDb()
    .prepare(
      `SELECT i.product_id, pr.name, i.cartons, i.units, i.unit_cost, i.line_total
       FROM purchase_items i JOIN products pr ON pr.id = i.product_id WHERE i.purchase_id = ? ORDER BY i.id`,
    )
    .all(id) as { product_id: number; name: string; cartons: number; units: number; unit_cost: number; line_total: number }[];
  return {
    ...toSummary(r),
    items: items.map((i) => ({
      productId: i.product_id,
      name: i.name,
      cartons: i.cartons,
      units: i.units,
      unitCost: i.unit_cost,
      lineTotal: i.line_total,
    })),
  };
}

export function registerPurchases(): void {
  handle<PurchaseInput, PurchaseDetail>('purchases:create', { perm: 'purchases' }, (a, { user }) => {
    if (!Array.isArray(a?.items) || a.items.length === 0) throw new AppError('VALIDATION', 'أضف منتجاً واحداً على الأقل');
    if (a.items.length > 300) throw new AppError('VALIDATION', 'عدد الأسطر كبير جداً');
    const supplier = optStr(a.supplier, 100);
    const note = optStr(a.note, 300);
    const payFromCash = bool(a.payFromCash);
    const conn = getDb();
    const getP = conn.prepare('SELECT id, name, type, units_per_carton, purchase_price, stock FROM products WHERE id = ? AND active = 1');

    const pid = conn.transaction(() => {
      const purchaseId = Number(
        conn.prepare('INSERT INTO purchases(supplier, total, note, user_id) VALUES (?, 0, ?, ?)').run(supplier, note, user!.id).lastInsertRowid,
      );
      const ins = conn.prepare(
        'INSERT INTO purchase_items(purchase_id, product_id, cartons, units, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)',
      );
      let total = 0;
      for (const [idx, l] of a.items.entries()) {
        const p = getP.get(vId(l?.productId, `السطر ${idx + 1}`)) as
          | { id: number; name: string; type: 'carton' | 'unit'; units_per_carton: number; purchase_price: number; stock: number }
          | undefined;
        if (!p) throw new AppError('NOT_FOUND', `منتج غير موجود (سطر ${idx + 1})`);
        const cartons = p.type === 'carton' ? num(l.cartons ?? 0, `كراتين «${p.name}»`, { min: 0, max: 1e6 }) : 0;
        const units = num(l.units ?? 0, `وحدات «${p.name}»`, { min: 0, max: 1e7 });
        const qty = cartons * p.units_per_carton + units;
        if (qty <= 0) throw new AppError('VALIDATION', `الكمية مطلوبة: «${p.name}»`);
        const unitCost = num(l.unitCost, `سعر الشراء «${p.name}»`, { min: 0 });
        const lineTotal = round2(qty * unitCost);
        total += lineTotal;
        ins.run(purchaseId, p.id, cartons, qty, unitCost, lineTotal);

        // weighted average: negative stock counts as 0 old units
        const oldQty = Math.max(0, p.stock);
        const avg = oldQty + qty > 0 ? (oldQty * p.purchase_price + qty * unitCost) / (oldQty + qty) : unitCost;
        const newSell = l.newSellingPrice != null && l.newSellingPrice !== ('' as unknown) ? num(l.newSellingPrice, `سعر البيع «${p.name}»`, { min: 0 }) : null;
        conn
          .prepare(
            `UPDATE products SET purchase_price = ?, carton_price = ?, selling_price = COALESCE(?, selling_price), updated_at = ${NEXT_PRODUCT_UPDATED_AT_SQL} WHERE id = ?`,
          )
          .run(Math.round(avg * 10000) / 10000, round2(avg * p.units_per_carton), newSell, p.id);
        moveStock(p.id, qty, 'purchase', purchaseId, user!.id, supplier ? `من ${supplier}` : '');
      }
      total = round2(total);
      conn.prepare('UPDATE purchases SET total = ? WHERE id = ?').run(total, purchaseId);
      if (payFromCash) addCashMovement('purchase', -total, purchaseId, user!.id, supplier ? `مشتريات ${supplier}` : 'مشتريات');
      audit(user!.id, 'purchase.create', 'purchase', purchaseId, { supplier, total, lines: a.items.length, payFromCash });
      return purchaseId;
    })();
    return getPurchase(pid);
  });

  handle<PageRequest & DateRange & { search?: string }, Page<PurchaseSummary>>('purchases:list', { perm: 'purchases' }, (q) => {
    const where: string[] = [];
    const params: unknown[] = [];
    const s = (q?.search ?? '').trim();
    if (s) {
      where.push('(p.supplier LIKE ? OR p.note LIKE ?)');
      params.push(`%${s}%`, `%${s}%`);
    }
    dateRange('p.created_at', q, where, params);
    const page = keysetPage<DbPurchase>((w) => `${SELECT} ${w}`, where, params, q?.cursor, pageLimit(q?.limit), 'p.id');
    return { rows: page.rows.map(toSummary), nextCursor: page.nextCursor };
  });

  handle<{ id: number }, PurchaseDetail>('purchases:get', { perm: 'purchases' }, (a) => getPurchase(vId(a?.id)));
}
