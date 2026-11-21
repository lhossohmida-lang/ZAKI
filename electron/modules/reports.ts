// Step 7: reports — every number computed in SQL (SUM/COUNT/GROUP BY), paginated lists, CSV export.
import { BrowserWindow, dialog } from 'electron';
import fs from 'fs';
import { dateRange, getDb, round2, whereSql } from '../db';
import { AppError } from '../errors';
import { handle, pageLimit } from '../ipc/registry';
import { oneOf } from '../lib/validate';
import { cashStatus } from './money';
import { inventoryCounts, productFilters } from './products';
import { canSeeCost, hasPermission, type SessionUser } from '../../shared/permissions';
import { isoDate } from '../../shared/text';
import type {
  CapitalReport,
  CashierRow,
  CsvKind,
  Dashboard,
  DateRange,
  DayRow,
  Page,
  PageRequest,
  ReportSummary,
  SaleSummary,
  TopProductRow,
} from '../../shared/types';

const one = <T>(sql: string, params: unknown[]): T => getDb().prepare(sql).get(...params) as T;

function summary(r: DateRange, showProfit: boolean): ReportSummary {
  const w = (col: string, extra: string[] = []) => {
    const where = [...extra];
    const params: unknown[] = [];
    dateRange(col, r, where, params);
    return { sql: whereSql(where), params };
  };
  const s = w('created_at');
  const sales = one<{ n: number; total: number; disc: number; cost: number; cash: number }>(
    `SELECT COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(discount),0) disc, COALESCE(SUM(cost_total),0) cost, COALESCE(SUM(paid),0) cash FROM sales ${s.sql}`,
    s.params,
  );
  const rt = one<{ amount: number; cost: number }>(
    `SELECT COALESCE(SUM(amount),0) amount, COALESCE(SUM(cost_amount),0) cost FROM sale_returns ${s.sql}`,
    s.params,
  );
  const exp = one<{ s: number }>(`SELECT COALESCE(SUM(amount),0) s FROM expenses ${s.sql}`, s.params);
  const wages = one<{ s: number }>(`SELECT COALESCE(SUM(amount),0) s FROM employee_payments ${s.sql}`, s.params);
  const pur = one<{ s: number }>(`SELECT COALESCE(SUM(total),0) s FROM purchases ${s.sql}`, s.params);
  const cs = w('created_at', ["type = 'sale'"]);
  const creditSales = one<{ s: number }>(`SELECT COALESCE(SUM(amount),0) s FROM credit_transactions ${cs.sql}`, cs.params);
  const cp = w('created_at', ["type = 'payment'"]);
  const creditPay = one<{ s: number }>(`SELECT COALESCE(SUM(-amount),0) s FROM credit_transactions ${cp.sql}`, cp.params);

  const netSales = round2(sales.total - rt.amount);
  const cost = round2(sales.cost - rt.cost);
  const gross = round2(netSales - cost);
  return {
    salesCount: sales.n,
    grossSales: round2(sales.total),
    returns: round2(rt.amount),
    netSales,
    discounts: round2(sales.disc),
    cost: showProfit ? cost : null,
    grossProfit: showProfit ? gross : null,
    expenses: round2(exp.s),
    wages: round2(wages.s),
    netProfit: showProfit ? round2(gross - exp.s - wages.s) : null,
    creditSales: round2(creditSales.s),
    creditPayments: round2(creditPay.s),
    cashIn: round2(sales.cash),
    purchases: round2(pur.s),
  };
}

const NET_PROFIT_EXPR =
  's.total - s.returned_total - s.cost_total + COALESCE((SELECT SUM(cost_amount) FROM sale_returns r WHERE r.sale_id = s.id), 0)';

function byDay(r: DateRange, offset: number, limit: number, showProfit: boolean, cashierId?: number): { rows: DayRow[]; more: boolean } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (cashierId) {
    where.push('s.cashier_id = ?');
    params.push(cashierId);
  }
  dateRange('s.created_at', r, where, params);
  const rows = getDb()
    .prepare(
      `SELECT date(s.created_at) AS day, COUNT(*) AS n, SUM(s.total - s.returned_total) AS total, SUM(${NET_PROFIT_EXPR}) AS profit
       FROM sales s ${whereSql(where)} GROUP BY day ORDER BY day DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit + 1, offset) as { day: string; n: number; total: number; profit: number }[];
  const more = rows.length > limit;
  if (more) rows.pop();
  return {
    more,
    rows: rows.map((x) => ({ day: x.day, salesCount: x.n, total: round2(x.total), profit: showProfit ? round2(x.profit) : null })),
  };
}

function needReports(user: SessionUser | null): void {
  if (!hasPermission(user, 'reports.view')) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية التقارير');
}

// ───────────── CSV ─────────────
function csvCell(v: unknown): string {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvSpec(kind: CsvKind, r: DateRange, user: SessionUser): { headers: string[]; sql: string; params: unknown[]; name: string } {
  const where: string[] = [];
  const params: unknown[] = [];
  const profit = hasPermission(user, 'profits.view');
  switch (kind) {
    case 'sales': {
      needReports(user);
      dateRange('s.created_at', r, where, params);
      return {
        name: 'المبيعات',
        headers: ['رقم الوصل', 'التاريخ', 'البائع', 'الزبون', 'طريقة الدفع', 'المجموع', 'الخصم', 'الإجمالي', 'المرتجع', 'المدفوع', ...(profit ? ['التكلفة', 'الربح'] : [])],
        sql: `SELECT s.receipt_no, s.created_at, COALESCE(NULLIF(u.full_name,''),u.username), c.name, s.payment_method, s.subtotal, s.discount, s.total, s.returned_total, s.paid
              ${profit ? `, s.cost_total, round(${NET_PROFIT_EXPR}, 2)` : ''}
              FROM sales s JOIN users u ON u.id = s.cashier_id LEFT JOIN credit_customers c ON c.id = s.customer_id ${whereSql(where)} ORDER BY s.id`,
        params,
      };
    }
    case 'saleItems': {
      needReports(user);
      dateRange('s.created_at', r, where, params);
      return {
        name: 'أصناف-المبيعات',
        headers: ['رقم الوصل', 'التاريخ', 'المنتج', 'الكمية', 'المرتجع', 'سعر الوحدة', 'المجموع', ...(profit ? ['تكلفة الوحدة'] : [])],
        sql: `SELECT s.receipt_no, s.created_at, i.name, i.qty, i.returned_qty, i.unit_price, i.line_total ${profit ? ', i.unit_cost' : ''}
              FROM sale_items i JOIN sales s ON s.id = i.sale_id ${whereSql(where)} ORDER BY i.id`,
        params,
      };
    }
    case 'topProducts': {
      needReports(user);
      dateRange('s.created_at', r, where, params);
      return {
        name: 'المنتجات-الأكثر-مبيعاً',
        headers: ['المنتج', 'الكمية', 'المبيعات', ...(profit ? ['الربح'] : [])],
        sql: `SELECT i.name, SUM(i.qty - i.returned_qty) q, round(SUM((i.qty - i.returned_qty) * i.unit_price), 2) t
              ${profit ? ', round(SUM((i.qty - i.returned_qty) * (i.unit_price - i.unit_cost)), 2)' : ''}
              FROM sale_items i JOIN sales s ON s.id = i.sale_id ${whereSql(where)} GROUP BY i.product_id ORDER BY t DESC`,
        params,
      };
    }
    case 'products': {
      const cost = canSeeCost(user);
      productFilters({}, where, params);
      return {
        name: 'المنتجات',
        headers: ['الاسم', 'الفئة', 'النوع', 'الباركود', 'وحدات/كرتونة', ...(cost ? ['سعر الشراء'] : []), 'سعر البيع', 'المخزون', 'الحد الأدنى', 'الصلاحية'],
        sql: `SELECT p.name, p.category, CASE p.type WHEN 'carton' THEN 'كرتونة' ELSE 'وحدة' END, p.barcode, p.units_per_carton,
              ${cost ? 'round(p.purchase_price, 2),' : ''} p.selling_price, p.stock, p.min_stock, p.expiry FROM products p ${whereSql(where)} ORDER BY p.name`,
        params,
      };
    }
    case 'expenses': {
      if (!hasPermission(user, 'expenses') && !hasPermission(user, 'reports.view')) throw new AppError('FORBIDDEN', 'ليست لديك الصلاحية');
      dateRange('e.created_at', r, where, params);
      return {
        name: 'المصاريف',
        headers: ['التاريخ', 'البيان', 'الفئة', 'المبلغ', 'ملاحظة'],
        sql: `SELECT e.created_at, e.title, e.category, e.amount, e.note FROM expenses e ${whereSql(where)} ORDER BY e.id`,
        params,
      };
    }
    case 'customers': {
      if (!hasPermission(user, 'credit.manage')) throw new AppError('FORBIDDEN', 'ليست لديك الصلاحية');
      return {
        name: 'الكريديات',
        headers: ['الزبون', 'الهاتف', 'الدين', 'حد الكريدي', 'ملاحظة'],
        sql: 'SELECT name, phone, total_debt, credit_limit, note FROM credit_customers WHERE active = 1 ORDER BY total_debt DESC',
        params: [],
      };
    }
    default:
      throw new AppError('VALIDATION', 'نوع غير معروف');
  }
}

export function registerReports(): void {
  handle<void, Dashboard>('reports:dashboard', {}, (_a, { user }) => {
    const all = hasPermission(user, 'reports.view');
    const profit = hasPermission(user, 'profits.view') && all;
    const mine = all ? undefined : user!.id;
    const today = isoDate();
    const y = new Date();
    y.setDate(y.getDate() - 1);
    const from7 = new Date();
    from7.setDate(from7.getDate() - 6);
    const t = byDay({ from: today, to: today }, 0, 1, profit, mine).rows[0];
    const yd = byDay({ from: isoDate(y), to: isoDate(y) }, 0, 1, profit, mine).rows[0];
    const last7 = byDay({ from: isoDate(from7), to: today }, 0, 7, profit, mine).rows.reverse();
    const counts = inventoryCounts();
    const recent = getDb()
      .prepare(
        `SELECT s.id, s.receipt_no, s.total, s.paid, s.change_given, s.payment_method, s.status, s.returned_total, s.created_at,
           c.name AS customer_name, COALESCE(NULLIF(u.full_name,''), u.username) AS cashier_name
         FROM sales s JOIN users u ON u.id = s.cashier_id LEFT JOIN credit_customers c ON c.id = s.customer_id
         ${mine ? 'WHERE s.cashier_id = ?' : ''} ORDER BY s.id DESC LIMIT 8`,
      )
      .all(...(mine ? [mine] : [])) as {
      id: number;
      receipt_no: string;
      total: number;
      paid: number;
      change_given: number;
      payment_method: SaleSummary['paymentMethod'];
      status: SaleSummary['status'];
      returned_total: number;
      created_at: string;
      customer_name: string | null;
      cashier_name: string;
    }[];
    const debts =
      hasPermission(user, 'credit.manage') || all
        ? round2((getDb().prepare('SELECT COALESCE(SUM(total_debt),0) s FROM credit_customers WHERE active = 1 AND total_debt > 0').get() as { s: number }).s)
        : null;
    return {
      todayCount: t?.salesCount ?? 0,
      todayTotal: t?.total ?? 0,
      todayProfit: profit ? t?.profit ?? 0 : null,
      yesterdayTotal: yd?.total ?? 0,
      last7,
      lowStock: counts.low,
      outOfStock: counts.out,
      expiring: counts.expiring + counts.expired,
      totalDebts: debts,
      cashExpected: hasPermission(user, 'cash') ? cashStatus().expected : null,
      recentSales: recent.map((r) => ({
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
        itemsCount: 0,
        profit: null,
        createdAt: r.created_at,
      })),
    };
  });

  handle<DateRange, ReportSummary>('reports:summary', {}, (r, { user }) => {
    needReports(user);
    return summary(r ?? {}, hasPermission(user, 'profits.view'));
  });

  handle<void, CapitalReport>('reports:capital', {}, (_a, { user }) => {
    needReports(user);
    const cost = hasPermission(user, 'profits.view');
    const s = getDb()
      .prepare(
        `SELECT COALESCE(SUM(stock * purchase_price),0) c, COALESCE(SUM(stock * selling_price),0) r, COUNT(*) n, COALESCE(SUM(stock),0) u
         FROM products WHERE active = 1 AND stock > 0`,
      )
      .get() as { c: number; r: number; n: number; u: number };
    const d = getDb().prepare('SELECT COALESCE(SUM(total_debt),0) s FROM credit_customers WHERE active = 1 AND total_debt > 0').get() as { s: number };
    return {
      stockCost: cost ? round2(s.c) : null,
      stockRetail: round2(s.r),
      expectedProfit: cost ? round2(s.r - s.c) : null,
      totalDebts: round2(d.s),
      productsInStock: s.n,
      unitsInStock: Math.round(s.u * 1000) / 1000,
    };
  });

  handle<DateRange & PageRequest, Page<DayRow>>('reports:byDay', {}, (q, { user }) => {
    needReports(user);
    const off = Math.max(0, Math.floor(q?.cursor ?? 0));
    const lim = pageLimit(q?.limit);
    const res = byDay(q ?? {}, off, lim, hasPermission(user, 'profits.view'));
    return { rows: res.rows, nextCursor: res.more ? off + lim : null };
  });

  handle<DateRange & PageRequest, Page<TopProductRow>>('reports:topProducts', {}, (q, { user }) => {
    needReports(user);
    const where: string[] = [];
    const params: unknown[] = [];
    dateRange('s.created_at', q, where, params);
    const off = Math.max(0, Math.floor(q?.cursor ?? 0));
    const lim = pageLimit(q?.limit);
    const show = hasPermission(user, 'profits.view');
    const rows = getDb()
      .prepare(
        `SELECT i.product_id, i.name, SUM(i.qty - i.returned_qty) AS qty, SUM((i.qty - i.returned_qty) * i.unit_price) AS total,
           SUM((i.qty - i.returned_qty) * (i.unit_price - i.unit_cost)) AS profit
         FROM sale_items i JOIN sales s ON s.id = i.sale_id ${whereSql(where)}
         GROUP BY i.product_id HAVING qty > 0 ORDER BY total DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, lim + 1, off) as { product_id: number; name: string; qty: number; total: number; profit: number }[];
    const more = rows.length > lim;
    if (more) rows.pop();
    return {
      nextCursor: more ? off + lim : null,
      rows: rows.map((x) => ({
        productId: x.product_id,
        name: x.name,
        qty: Math.round(x.qty * 1000) / 1000,
        total: round2(x.total),
        profit: show ? round2(x.profit) : null,
      })),
    };
  });

  handle<DateRange, CashierRow[]>('reports:byCashier', {}, (q, { user }) => {
    needReports(user);
    const where: string[] = [];
    const params: unknown[] = [];
    dateRange('s.created_at', q, where, params);
    return (
      getDb()
        .prepare(
          `SELECT s.cashier_id AS userId, COALESCE(NULLIF(u.full_name,''), u.username) AS name, COUNT(*) AS salesCount, round(SUM(s.total - s.returned_total), 2) AS total
           FROM sales s JOIN users u ON u.id = s.cashier_id ${whereSql(where)} GROUP BY s.cashier_id ORDER BY total DESC`,
        )
        .all(...params) as CashierRow[]
    );
  });

  handle<{ kind: CsvKind } & DateRange, { path: string; rows: number } | null>('reports:exportCsv', {}, async (a, { user, event }) => {
    const kind = oneOf(a?.kind, ['sales', 'saleItems', 'products', 'expenses', 'customers', 'topProducts'] as const, 'نوع التصدير');
    const spec = csvSpec(kind, a ?? {}, user!);
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const suffix = a?.from || a?.to ? `-${a.from ?? ''}_${a.to ?? ''}` : `-${isoDate()}`;
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير CSV',
      defaultPath: `${spec.name}${suffix}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const fd = fs.openSync(res.filePath, 'w');
    let n = 0;
    try {
      fs.writeSync(fd, '﻿' + spec.headers.map(csvCell).join(',') + '\r\n');
      let buf = '';
      const stmt = getDb().prepare(spec.sql).raw(true);
      for (const row of stmt.iterate(...spec.params) as Iterable<unknown[]>) {
        buf += row.map(csvCell).join(',') + '\r\n';
        n++;
        if (buf.length > 64 * 1024) {
          fs.writeSync(fd, buf);
          buf = '';
        }
      }
      if (buf) fs.writeSync(fd, buf);
    } finally {
      fs.closeSync(fd);
    }
    return { path: res.filePath, rows: n };
  });
}
