// Step 5: POS sale (transaction: stock, credit, cash), history, partial returns.
import { addCashMovement, audit, dateRange, getDb, getShop, keysetPage, moveStock, nextCounter, round2 } from '../db';
import { AppError } from '../errors';
import { handle, pageLimit } from '../ipc/registry';
import { id as vId, num, oneOf } from '../lib/validate';
import { hasPermission, type SessionUser } from '../../shared/permissions';
import type { Page, ReturnInput, SaleDetail, SaleInput, SaleQuery, SaleSummary, SaleItemRow } from '../../shared/types';

interface DbSaleRow {
  id: number;
  receipt_no: string;
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  change_given: number;
  cost_total: number;
  returned_total: number;
  returned_cost: number;
  payment_method: SaleSummary['paymentMethod'];
  status: SaleSummary['status'];
  customer_id: number | null;
  customer_name: string | null;
  cashier_id: number;
  cashier_name: string;
  items_count: number;
  created_at: string;
}

const SALE_SELECT = `SELECT s.*,
  c.name AS customer_name,
  COALESCE(NULLIF(u.full_name,''), u.username) AS cashier_name,
  (SELECT COUNT(*) FROM sale_items i WHERE i.sale_id = s.id) AS items_count,
  COALESCE((SELECT SUM(cost_amount) FROM sale_returns r WHERE r.sale_id = s.id), 0) AS returned_cost
FROM sales s
LEFT JOIN credit_customers c ON c.id = s.customer_id
JOIN users u ON u.id = s.cashier_id`;

const seesAllSales = (u: SessionUser | null) => hasPermission(u, 'reports.view');

function toSummary(r: DbSaleRow, showProfit: boolean): SaleSummary {
  return {
    id: r.id,
    receiptNo: r.receipt_no,
    total: r.total,
    paid: r.paid,
    changeGiven: r.change_given,
    paymentMethod: r.payment_method,
    status: r.status,
    returnedTotal: r.returned_total,
    customerName: r.customer_name,
    cashierName: r.cashier_name,
    itemsCount: r.items_count,
    profit: showProfit ? round2(r.total - r.returned_total - (r.cost_total - r.returned_cost)) : null,
    createdAt: r.created_at,
  };
}

export function getSaleDetail(saleId: number, user: SessionUser | null): SaleDetail {
  const conn = getDb();
  const r = conn.prepare(`${SALE_SELECT} WHERE s.id = ?`).get(saleId) as DbSaleRow | undefined;
  if (!r) throw new AppError('NOT_FOUND', 'البيع غير موجود');
  if (user && !seesAllSales(user) && r.cashier_id !== user.id && user.role !== 'admin') {
    throw new AppError('FORBIDDEN', 'لا يمكنك رؤية مبيعات غيرك');
  }
  const showProfit = hasPermission(user, 'profits.view');
  const items = conn
    .prepare('SELECT id, product_id, name, qty, unit_price, line_total, returned_qty FROM sale_items WHERE sale_id = ? ORDER BY id')
    .all(saleId) as { id: number; product_id: number; name: string; qty: number; unit_price: number; line_total: number; returned_qty: number }[];
  const returns = conn
    .prepare(
      `SELECT r.id, r.amount, r.refund_method, r.created_at, r.items_json, COALESCE(NULLIF(u.full_name,''), u.username) AS user_name
       FROM sale_returns r JOIN users u ON u.id = r.user_id WHERE r.sale_id = ? ORDER BY r.id`,
    )
    .all(saleId) as { id: number; amount: number; refund_method: 'cash' | 'credit'; created_at: string; items_json: string | null; user_name: string }[];
  return {
    ...toSummary(r, showProfit),
    subtotal: r.subtotal,
    discount: r.discount,
    costTotal: showProfit ? r.cost_total : null,
    customerId: r.customer_id,
    items: items.map<SaleItemRow>((i) => ({
      id: i.id,
      productId: i.product_id,
      name: i.name,
      qty: i.qty,
      unitPrice: i.unit_price,
      lineTotal: i.line_total,
      returnedQty: i.returned_qty,
    })),
    returns: returns.map((x) => {
      let items: { name: string; qty: number }[] = [];
      try {
        const parsed = JSON.parse(x.items_json || '[]') as unknown;
        if (Array.isArray(parsed)) items = parsed.filter((i): i is { name: string; qty: number } => typeof i?.name === 'string' && Number.isFinite(Number(i?.qty))).map((i) => ({ name: i.name, qty: Number(i.qty) }));
      } catch { /* legacy rows may not contain item names */ }
      return { id: x.id, amount: x.amount, refundMethod: x.refund_method, userName: x.user_name, createdAt: x.created_at, items };
    }),
  };
}

function createSale(input: SaleInput, user: SessionUser): SaleDetail {
  if (!Array.isArray(input?.items) || input.items.length === 0) throw new AppError('VALIDATION', 'السلة فارغة');
  if (input.items.length > 500) throw new AppError('VALIDATION', 'عدد الأصناف كبير جداً');
  const method = oneOf(input.method, ['cash', 'credit'] as const, 'طريقة الدفع');
  const discount = round2(num(input.discount ?? 0, 'الخصم', { min: 0 }));
  const cashReceived = round2(num(input.cashReceived ?? 0, 'المبلغ المدفوع', { min: 0 }));
  const canDiscount = hasPermission(user, 'sell.discount');
  if (discount > 0 && !canDiscount) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية منح الخصم');
  if (method === 'credit' && !hasPermission(user, 'sell.credit')) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية البيع بالكريدي');

  const shop = getShop();
  const conn = getDb();
  const getP = conn.prepare('SELECT id, name, selling_price, purchase_price, stock FROM products WHERE id = ? AND active = 1');

  const saleId = conn.transaction(() => {
    const lines = input.items.map((l, idx) => {
      const pid = vId(l?.productId, `المنتج رقم ${idx + 1}`);
      const p = getP.get(pid) as { id: number; name: string; selling_price: number; purchase_price: number; stock: number } | undefined;
      if (!p) throw new AppError('NOT_FOUND', `منتج غير موجود (سطر ${idx + 1})`);
      const qty = num(l.qty, `كمية «${p.name}»`, { min: 0.001, max: 1e6 });
      const unitPrice = round2(num(l.unitPrice, `سعر «${p.name}»`, { min: 0 }));
      if (!canDiscount && Math.abs(unitPrice - p.selling_price) > 0.005) {
        throw new AppError('FORBIDDEN', `لا يمكنك تغيير سعر «${p.name}»`);
      }
      return { p, qty, unitPrice, lineTotal: round2(qty * unitPrice) };
    });

    if (!shop.allowNegativeStock) {
      const need = new Map<number, { name: string; qty: number; stock: number }>();
      for (const l of lines) {
        const e = need.get(l.p.id) ?? { name: l.p.name, qty: 0, stock: l.p.stock };
        e.qty += l.qty;
        need.set(l.p.id, e);
      }
      for (const e of need.values()) {
        if (e.qty > e.stock + 1e-9) throw new AppError('VALIDATION', `الكمية غير متوفرة: «${e.name}» (المتوفر ${e.stock})`);
      }
    }

    const subtotal = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
    if (discount > subtotal) throw new AppError('VALIDATION', 'الخصم أكبر من المجموع');
    const total = round2(subtotal - discount);
    const costTotal = round2(lines.reduce((s, l) => s + l.qty * l.p.purchase_price, 0));

    let paid: number;
    let change = 0;
    let debt = 0;
    let customer: { id: number; name: string; total_debt: number; credit_limit: number } | undefined;
    let paymentMethod: SaleSummary['paymentMethod'];
    if (method === 'cash') {
      const received = cashReceived === 0 ? total : cashReceived;
      if (received + 0.001 < total) throw new AppError('VALIDATION', 'المبلغ المدفوع أقل من الإجمالي');
      paid = total;
      change = round2(received - total);
      paymentMethod = 'cash';
    } else {
      const cid = vId(input.customerId, 'الزبون');
      customer = conn
        .prepare('SELECT id, name, total_debt, credit_limit FROM credit_customers WHERE id = ? AND active = 1')
        .get(cid) as typeof customer;
      if (!customer) throw new AppError('NOT_FOUND', 'الزبون غير موجود');
      paid = Math.min(cashReceived, total);
      change = round2(Math.max(0, cashReceived - total));
      debt = round2(total - paid);
      paymentMethod = debt === 0 ? 'cash' : paid > 0 ? 'mixed' : 'credit';
      if (customer.credit_limit > 0 && customer.total_debt + debt > customer.credit_limit + 0.001) {
        throw new AppError(
          'VALIDATION',
          `تجاوز حد الكريدي للزبون «${customer.name}»: الحد ${customer.credit_limit}، الدين الحالي ${round2(customer.total_debt)}`,
        );
      }
    }

    const receiptNo = String(nextCounter('receipt')).padStart(6, '0');
    const r = conn
      .prepare(
        `INSERT INTO sales(receipt_no, subtotal, discount, total, paid, change_given, cost_total, payment_method, customer_id, cashier_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(receiptNo, subtotal, discount, total, paid, change, costTotal, paymentMethod, customer?.id ?? null, user.id);
    const sid = Number(r.lastInsertRowid);

    const insItem = conn.prepare(
      'INSERT INTO sale_items(sale_id, product_id, name, qty, unit_price, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const l of lines) {
      insItem.run(sid, l.p.id, l.p.name, l.qty, l.unitPrice, l.p.purchase_price, l.lineTotal);
      moveStock(l.p.id, -l.qty, 'sale', sid, user.id);
    }

    if (customer && debt > 0) {
      const after = round2(customer.total_debt + debt);
      conn.prepare('UPDATE credit_customers SET total_debt = ? WHERE id = ?').run(after, customer.id);
      conn
        .prepare("INSERT INTO credit_transactions(customer_id, type, amount, balance_after, sale_id, user_id, note) VALUES (?, 'sale', ?, ?, ?, ?, '')")
        .run(customer.id, debt, after, sid, user.id);
    }
    addCashMovement('sale', paid, sid, user.id, `وصل ${receiptNo}`);
    audit(user.id, 'sale.create', 'sale', sid, { receiptNo, total, discount, method: paymentMethod, items: lines.length, customer: customer?.name });
    return sid;
  })();
  return getSaleDetail(saleId, user);
}

function returnSale(input: ReturnInput, user: SessionUser): SaleDetail {
  const saleId = vId(input?.saleId, 'البيع');
  const refundMethod = oneOf(input?.refundMethod, ['cash', 'credit'] as const, 'طريقة الإرجاع');
  if (!Array.isArray(input.items) || input.items.length === 0) throw new AppError('VALIDATION', 'اختر الأصناف المرجعة');
  const conn = getDb();
  conn.transaction(() => {
    const sale = conn.prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as
      | { id: number; receipt_no: string; subtotal: number; total: number; customer_id: number | null; status: string }
      | undefined;
    if (!sale) throw new AppError('NOT_FOUND', 'البيع غير موجود');
    if (sale.status === 'returned') throw new AppError('VALIDATION', 'هذا البيع مُرجع بالكامل');
    if (refundMethod === 'credit' && !sale.customer_id) throw new AppError('VALIDATION', 'لا يوجد زبون كريدي لهذا البيع');
    const ratio = sale.subtotal > 0 ? sale.total / sale.subtotal : 1;
    const getItem = conn.prepare('SELECT * FROM sale_items WHERE id = ? AND sale_id = ?');
    let amount = 0;
    let cost = 0;
    const done: { name: string; qty: number }[] = [];
    for (const it of input.items) {
      const qty = num(it?.qty, 'الكمية المرجعة', { min: 0 });
      if (qty === 0) continue;
      const row = getItem.get(vId(it.saleItemId), saleId) as
        | { id: number; product_id: number; name: string; qty: number; unit_price: number; unit_cost: number; returned_qty: number }
        | undefined;
      if (!row) throw new AppError('NOT_FOUND', 'صنف غير موجود في هذا البيع');
      if (qty > row.qty - row.returned_qty + 1e-9) {
        throw new AppError('VALIDATION', `«${row.name}»: أقصى كمية للإرجاع ${row.qty - row.returned_qty}`);
      }
      conn.prepare('UPDATE sale_items SET returned_qty = returned_qty + ? WHERE id = ?').run(qty, row.id);
      moveStock(row.product_id, qty, 'return', saleId, user.id, `إرجاع وصل ${sale.receipt_no}`);
      amount += qty * row.unit_price * ratio;
      cost += qty * row.unit_cost;
      done.push({ name: row.name, qty });
    }
    if (!done.length) throw new AppError('VALIDATION', 'حدد كمية للإرجاع');
    amount = round2(amount);
    cost = round2(cost);
    const rr = conn
      .prepare('INSERT INTO sale_returns(sale_id, user_id, amount, cost_amount, refund_method, items_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(saleId, user.id, amount, cost, refundMethod, JSON.stringify(done));
    const left = conn.prepare('SELECT COALESCE(SUM(qty - returned_qty), 0) AS q FROM sale_items WHERE sale_id = ?').get(saleId) as { q: number };
    conn
      .prepare('UPDATE sales SET returned_total = round(returned_total + ?, 2), status = ? WHERE id = ?')
      .run(amount, left.q <= 1e-9 ? 'returned' : 'partial_return', saleId);
    if (refundMethod === 'cash') {
      addCashMovement('refund', -amount, Number(rr.lastInsertRowid), user.id, `إرجاع وصل ${sale.receipt_no}`);
    } else {
      const c = conn.prepare('SELECT total_debt FROM credit_customers WHERE id = ?').get(sale.customer_id) as { total_debt: number };
      const after = round2(c.total_debt - amount);
      conn.prepare('UPDATE credit_customers SET total_debt = ? WHERE id = ?').run(after, sale.customer_id);
      conn
        .prepare("INSERT INTO credit_transactions(customer_id, type, amount, balance_after, sale_id, user_id, note) VALUES (?, 'return', ?, ?, ?, ?, ?)")
        .run(sale.customer_id, -amount, after, saleId, user.id, `إرجاع وصل ${sale.receipt_no}`);
    }
    audit(user.id, 'sale.return', 'sale', saleId, { receiptNo: sale.receipt_no, amount, refundMethod, items: done });
  })();
  return getSaleDetail(saleId, user);
}

export function registerSales(): void {
  handle<SaleInput, SaleDetail>('sales:create', { perm: 'sell' }, (a, { user }) => createSale(a, user!));

  handle<SaleQuery, Page<SaleSummary>>('sales:list', {}, (q, { user }) => {
    if (!hasPermission(user, 'sell') && !seesAllSales(user)) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية رؤية المبيعات');
    const where: string[] = [];
    const params: unknown[] = [];
    if (!seesAllSales(user)) {
      where.push('s.cashier_id = ?');
      params.push(user!.id);
    } else if (q?.cashierId) {
      where.push('s.cashier_id = ?');
      params.push(q.cashierId);
    }
    if (q?.method) {
      where.push('s.payment_method = ?');
      params.push(q.method);
    }
    const search = (q?.search ?? '').trim();
    if (search) {
      where.push('(s.receipt_no LIKE ? OR c.name LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    dateRange('s.created_at', q, where, params);
    const page = keysetPage<DbSaleRow>((w) => `${SALE_SELECT} ${w}`, where, params, q?.cursor, pageLimit(q?.limit), 's.id');
    const show = hasPermission(user, 'profits.view');
    return { rows: page.rows.map((r) => toSummary(r, show)), nextCursor: page.nextCursor };
  });

  handle<{ id: number }, SaleDetail>('sales:get', {}, (a, { user }) => {
    if (!hasPermission(user, 'sell') && !seesAllSales(user) && !hasPermission(user, 'sales.return')) {
      throw new AppError('FORBIDDEN', 'ليست لديك صلاحية رؤية المبيعات');
    }
    return getSaleDetail(vId(a?.id), user);
  });

  handle<ReturnInput, SaleDetail>('sales:return', { perm: 'sales.return' }, (a, { user }) => returnSale(a, user!));
}
