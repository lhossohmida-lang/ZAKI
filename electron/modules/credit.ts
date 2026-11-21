// Step 6a: credit customers (الكريديات), payments, ledger, printable statement.
import { addCashMovement, audit, getDb, getShop, keysetPage, round2 } from '../db';
import { AppError } from '../errors';
import { handle, pageLimit } from '../ipc/registry';
import { id as vId, num, optStr, str } from '../lib/validate';
import { hasPermission } from '../../shared/permissions';
import { escapeHtml, formatMoneyPlain } from '../../shared/text';
import type { CreditTx, Customer, CustomerInput, CustomerQuery, Page } from '../../shared/types';

interface DbCustomer {
  id: number;
  name: string;
  phone: string;
  note: string;
  total_debt: number;
  credit_limit: number;
  active: number;
  created_at: string;
  last_tx_at: string | null;
}

const SELECT = `SELECT c.*, (SELECT created_at FROM credit_transactions t WHERE t.customer_id = c.id ORDER BY t.id DESC LIMIT 1) AS last_tx_at FROM credit_customers c`;

const toCustomer = (r: DbCustomer): Customer => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  note: r.note,
  totalDebt: r.total_debt,
  creditLimit: r.credit_limit,
  createdAt: r.created_at,
  lastTxAt: r.last_tx_at,
});

function getCustomer(id: number): Customer {
  const r = getDb().prepare(`${SELECT} WHERE c.id = ? AND c.active = 1`).get(id) as DbCustomer | undefined;
  if (!r) throw new AppError('NOT_FOUND', 'الزبون غير موجود');
  return toCustomer(r);
}

const TX_LABEL: Record<CreditTx['type'], string> = { sale: 'شراء بالكريدي', payment: 'دفعة', return: 'إرجاع', adjust: 'تسوية' };

function statementHtml(id: number): string {
  const c = getCustomer(id);
  const shop = getShop();
  const m = (n: number) => formatMoneyPlain(n, shop.decimals, shop.currency);
  const rows = getDb()
    .prepare(
      `SELECT * FROM (SELECT t.*, s.receipt_no FROM credit_transactions t LEFT JOIN sales s ON s.id = t.sale_id
         WHERE t.customer_id = ? ORDER BY t.id DESC LIMIT 1000) ORDER BY id`,
    )
    .all(id) as { type: CreditTx['type']; amount: number; balance_after: number; receipt_no: string | null; note: string; created_at: string }[];
  const body = rows
    .map(
      (r) => `<tr><td dir="ltr">${escapeHtml(r.created_at)}</td><td>${TX_LABEL[r.type]}${r.receipt_no ? ` — وصل ${escapeHtml(r.receipt_no)}` : ''}${r.note ? `<br><small>${escapeHtml(r.note)}</small>` : ''}</td>
<td dir="ltr" class="n">${r.amount > 0 ? m(r.amount) : ''}</td><td dir="ltr" class="n">${r.amount < 0 ? m(-r.amount) : ''}</td><td dir="ltr" class="n"><b>${m(r.balance_after)}</b></td></tr>`,
    )
    .join('');
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>كشف حساب</title><style>
@page{size:A4;margin:12mm}
body{font-family:Tahoma,Arial,sans-serif;font-size:12px;color:#111}
h1{font-size:20px;margin:0}
.head{display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:12px}
table{width:100%;border-collapse:collapse}
th,td{border:1px solid #bbb;padding:5px 6px;text-align:right;vertical-align:top}
th{background:#eee}
.n{text-align:left;white-space:nowrap}
.total{margin-top:12px;font-size:16px;font-weight:bold}
</style></head><body>
<div class="head"><div><h1>${escapeHtml(shop.name)}</h1><div>${escapeHtml(shop.address)} ${escapeHtml(shop.phone)}</div></div>
<div style="text-align:left"><h1>كشف حساب</h1><div dir="ltr">${new Date().toLocaleString('fr-DZ')}</div></div></div>
<p><b>الزبون:</b> ${escapeHtml(c.name)} &nbsp; ${c.phone ? `<b>الهاتف:</b> <span dir="ltr">${escapeHtml(c.phone)}</span>` : ''}</p>
<table><thead><tr><th>التاريخ</th><th>البيان</th><th>مدين (عليه)</th><th>دائن (دفع)</th><th>الرصيد</th></tr></thead><tbody>${body || '<tr><td colspan="5">لا توجد حركات</td></tr>'}</tbody></table>
<div class="total">الدين الحالي: <span dir="ltr">${m(c.totalDebt)}</span></div>
</body></html>`;
}

export function registerCredit(): void {
  handle<CustomerQuery, Page<Customer>>('customers:list', { perm: 'credit.manage' }, (q) => {
    const where = ['c.active = 1'];
    const params: unknown[] = [];
    const s = (q?.search ?? '').trim();
    if (s) {
      where.push('(c.name LIKE ? OR c.phone LIKE ?)');
      params.push(`%${s}%`, `%${s}%`);
    }
    if (q?.onlyDebt) where.push('c.total_debt > 0');
    const page = keysetPage<DbCustomer>((w) => `${SELECT} ${w}`, where, params, q?.cursor, pageLimit(q?.limit), 'c.id');
    return { rows: page.rows.map(toCustomer), nextCursor: page.nextCursor };
  });

  handle<{ search: string }, Customer[]>('customers:search', {}, (a, { user }) => {
    if (!hasPermission(user, 'sell.credit') && !hasPermission(user, 'credit.manage')) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية الكريدي');
    const s = (a?.search ?? '').trim();
    const rows = getDb()
      .prepare(`${SELECT} WHERE c.active = 1 AND (? = '' OR c.name LIKE ? OR c.phone LIKE ?) ORDER BY c.name LIMIT 20`)
      .all(s, `%${s}%`, `%${s}%`) as DbCustomer[];
    return rows.map(toCustomer);
  });

  handle<{ id: number }, Customer>('customers:get', {}, (a, { user }) => {
    if (!hasPermission(user, 'sell.credit') && !hasPermission(user, 'credit.manage')) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية الكريدي');
    return getCustomer(vId(a?.id));
  });

  handle<CustomerInput, Customer>('customers:save', {}, (a, { user }) => {
    // cashiers allowed to sell on credit may add a new customer from the POS
    if (!hasPermission(user, 'credit.manage') && !(hasPermission(user, 'sell.credit') && !a?.id)) {
      throw new AppError('FORBIDDEN', 'ليست لديك صلاحية إدارة الكريديات');
    }
    const name = str(a?.name, 'اسم الزبون', 2, 80);
    const phone = optStr(a?.phone, 30);
    const note = optStr(a?.note, 300);
    const limit = round2(num(a?.creditLimit ?? 0, 'حد الكريدي', { min: 0 }));
    const conn = getDb();
    let cid: number;
    if (a?.id) {
      cid = vId(a.id);
      getCustomer(cid);
      conn.prepare('UPDATE credit_customers SET name = ?, phone = ?, note = ?, credit_limit = ? WHERE id = ?').run(name, phone, note, limit, cid);
      audit(user!.id, 'customer.update', 'customer', cid, { name, creditLimit: limit });
    } else {
      const dup = conn.prepare('SELECT id FROM credit_customers WHERE active = 1 AND name = ? AND phone = ?').get(name, phone);
      if (dup) throw new AppError('CONFLICT', 'هذا الزبون موجود مسبقاً');
      cid = Number(conn.prepare('INSERT INTO credit_customers(name, phone, note, credit_limit) VALUES (?, ?, ?, ?)').run(name, phone, note, limit).lastInsertRowid);
      audit(user!.id, 'customer.create', 'customer', cid, { name });
    }
    return getCustomer(cid);
  });

  handle<{ id: number }, true>('customers:delete', { perm: 'credit.manage' }, (a, { user }) => {
    const c = getCustomer(vId(a?.id));
    if (Math.abs(c.totalDebt) > 0.005) throw new AppError('VALIDATION', 'لا يمكن حذف زبون عليه دين أو له رصيد');
    getDb().prepare('UPDATE credit_customers SET active = 0 WHERE id = ?').run(c.id);
    audit(user!.id, 'customer.delete', 'customer', c.id, { name: c.name });
    return true;
  });

  handle<{ id: number; cursor?: number | null; limit?: number }, Page<CreditTx>>('customers:ledger', {}, (a, { user }) => {
    if (!hasPermission(user, 'credit.manage')) throw new AppError('FORBIDDEN', 'ليست لديك صلاحية الكريدي');
    const page = keysetPage<{
      id: number;
      type: CreditTx['type'];
      amount: number;
      balance_after: number;
      sale_id: number | null;
      receipt_no: string | null;
      user_name: string | null;
      note: string;
      created_at: string;
    }>(
      (w) => `SELECT t.*, s.receipt_no, COALESCE(NULLIF(u.full_name,''), u.username) AS user_name
        FROM credit_transactions t LEFT JOIN sales s ON s.id = t.sale_id LEFT JOIN users u ON u.id = t.user_id ${w}`,
      ['t.customer_id = ?'],
      [vId(a?.id)],
      a?.cursor,
      pageLimit(a?.limit),
      't.id',
    );
    return {
      nextCursor: page.nextCursor,
      rows: page.rows.map((r) => ({
        id: r.id,
        type: r.type,
        amount: r.amount,
        balanceAfter: r.balance_after,
        saleId: r.sale_id,
        receiptNo: r.receipt_no,
        userName: r.user_name,
        note: r.note,
        createdAt: r.created_at,
      })),
    };
  });

  const movement = (type: 'payment' | 'adjust') => (a: { id: number; amount: number; note: string }, userId: number) => {
    const cid = vId(a?.id);
    const amount = round2(num(a?.amount, 'المبلغ', type === 'payment' ? { min: 0.01 } : {}));
    if (amount === 0) throw new AppError('VALIDATION', 'المبلغ لا يمكن أن يكون صفراً');
    const note = optStr(a?.note, 200);
    if (type === 'adjust' && !note) throw new AppError('VALIDATION', 'اكتب سبب التسوية');
    const conn = getDb();
    conn.transaction(() => {
      const c = getCustomer(cid);
      const delta = type === 'payment' ? -amount : amount;
      const after = round2(c.totalDebt + delta);
      conn.prepare('UPDATE credit_customers SET total_debt = ? WHERE id = ?').run(after, cid);
      const tx = conn
        .prepare('INSERT INTO credit_transactions(customer_id, type, amount, balance_after, user_id, note) VALUES (?, ?, ?, ?, ?, ?)')
        .run(cid, type, delta, after, userId, note);
      if (type === 'payment') addCashMovement('credit_payment', amount, Number(tx.lastInsertRowid), userId, `دفعة ${c.name}`);
      audit(userId, type === 'payment' ? 'credit.payment' : 'credit.adjust', 'customer', cid, { name: c.name, amount: delta, after, note });
    })();
    return getCustomer(cid);
  };
  const pay = movement('payment');
  const adjust = movement('adjust');
  handle<{ id: number; amount: number; note: string }, Customer>('customers:pay', { perm: 'credit.manage' }, (a, { user }) => pay(a, user!.id));
  handle<{ id: number; amount: number; note: string }, Customer>('customers:adjust', { admin: true }, (a, { user }) => adjust(a, user!.id));
  handle<{ id: number }, string>('customers:statementHtml', { perm: 'credit.manage' }, (a) => statementHtml(vId(a?.id)));
}
