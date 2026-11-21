// Step 6c: expenses + cash register (صندوق النقود).
import { addCashMovement, audit, currentCashSessionId, dateRange, getDb, keysetPage, round2, whereSql } from '../db';
import { AppError } from '../errors';
import { handle, pageLimit } from '../ipc/registry';
import { bool, id as vId, num, oneOf, optStr, str } from '../lib/validate';
import type {
  CashMovement,
  CashMovementType,
  CashSession,
  CashStatus,
  Expense,
  ExpenseInput,
  ExpensePage,
  ExpenseQuery,
  Page,
  PageRequest,
} from '../../shared/types';

// ───────────── expenses ─────────────
interface DbExpense {
  id: number;
  title: string;
  category: string;
  amount: number;
  note: string;
  user_name: string | null;
  created_at: string;
}
const EXP_SELECT = `SELECT e.*, COALESCE(NULLIF(u.full_name,''), u.username) AS user_name FROM expenses e LEFT JOIN users u ON u.id = e.user_id`;
const toExpense = (r: DbExpense): Expense => ({
  id: r.id,
  title: r.title,
  category: r.category,
  amount: r.amount,
  note: r.note,
  userName: r.user_name,
  createdAt: r.created_at,
});

// ───────────── cash ─────────────
const CASH_TYPES: CashMovementType[] = ['sale', 'refund', 'credit_payment', 'expense', 'purchase', 'deposit', 'withdraw', 'wage'];

interface DbSession {
  id: number;
  opened_by_name: string;
  opening_amount: number;
  opened_at: string;
  closed_by_name: string | null;
  expected_amount: number | null;
  counted_amount: number | null;
  closed_at: string | null;
  note: string;
}
const SES_SELECT = `SELECT s.*, COALESCE(NULLIF(a.full_name,''), a.username) AS opened_by_name, COALESCE(NULLIF(b.full_name,''), b.username) AS closed_by_name
  FROM cash_sessions s JOIN users a ON a.id = s.opened_by LEFT JOIN users b ON b.id = s.closed_by`;
const toSession = (r: DbSession): CashSession => ({
  id: r.id,
  openedBy: r.opened_by_name,
  openingAmount: r.opening_amount,
  openedAt: r.opened_at,
  closedBy: r.closed_by_name,
  expectedAmount: r.expected_amount,
  countedAmount: r.counted_amount,
  closedAt: r.closed_at,
  note: r.note,
});

export function cashStatus(): CashStatus {
  const conn = getDb();
  const sid = currentCashSessionId();
  const totals = Object.fromEntries(CASH_TYPES.map((t) => [t, 0])) as Record<CashMovementType, number>;
  if (!sid) return { session: null, expected: 0, totals };
  const s = conn.prepare(`${SES_SELECT} WHERE s.id = ?`).get(sid) as DbSession;
  const rows = conn.prepare('SELECT type, SUM(amount) AS t FROM cash_movements WHERE session_id = ? GROUP BY type').all(sid) as {
    type: CashMovementType;
    t: number;
  }[];
  let sum = 0;
  for (const r of rows) {
    totals[r.type] = round2(r.t);
    sum += r.t;
  }
  return { session: toSession(s), expected: round2(s.opening_amount + sum), totals };
}

export function registerMoney(): void {
  handle<ExpenseQuery, ExpensePage>('expenses:list', { perm: 'expenses' }, (q) => {
    const where: string[] = [];
    const params: unknown[] = [];
    const s = (q?.search ?? '').trim();
    if (s) {
      where.push('(e.title LIKE ? OR e.category LIKE ? OR e.note LIKE ?)');
      params.push(`%${s}%`, `%${s}%`, `%${s}%`);
    }
    dateRange('e.created_at', q, where, params);
    const agg = getDb()
      .prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(e.amount), 0) AS s FROM expenses e ${whereSql(where)}`)
      .get(...params) as { c: number; s: number };
    const page = keysetPage<DbExpense>((w) => `${EXP_SELECT} ${w}`, where, params, q?.cursor, pageLimit(q?.limit), 'e.id');
    return { rows: page.rows.map(toExpense), nextCursor: page.nextCursor, sum: round2(agg.s), count: agg.c };
  });

  handle<ExpenseInput, Expense>('expenses:create', { perm: 'expenses' }, (a, { user }) => {
    const title = str(a?.title, 'البيان', 2, 120);
    const category = optStr(a?.category, 60);
    const amount = round2(num(a?.amount, 'المبلغ', { min: 0.01 }));
    const note = optStr(a?.note, 300);
    const conn = getDb();
    const eid = conn.transaction(() => {
      const id = Number(
        conn.prepare('INSERT INTO expenses(title, category, amount, note, user_id) VALUES (?, ?, ?, ?, ?)').run(title, category, amount, note, user!.id)
          .lastInsertRowid,
      );
      if (bool(a?.payFromCash)) addCashMovement('expense', -amount, id, user!.id, title);
      audit(user!.id, 'expense.create', 'expense', id, { title, amount });
      return id;
    })();
    return toExpense(conn.prepare(`${EXP_SELECT} WHERE e.id = ?`).get(eid) as DbExpense);
  });

  handle<{ id: number }, true>('expenses:delete', { perm: 'expenses' }, (a, { user }) => {
    const eid = vId(a?.id);
    const conn = getDb();
    const e = conn.prepare('SELECT * FROM expenses WHERE id = ?').get(eid) as { id: number; title: string; amount: number } | undefined;
    if (!e) throw new AppError('NOT_FOUND', 'المصروف غير موجود');
    conn.transaction(() => {
      const paid = conn.prepare("SELECT SUM(amount) AS s FROM cash_movements WHERE type = 'expense' AND ref_id = ?").get(eid) as { s: number | null };
      if (paid.s) addCashMovement('expense', -paid.s, eid, user!.id, `إلغاء مصروف: ${e.title}`);
      conn.prepare('DELETE FROM expenses WHERE id = ?').run(eid);
      audit(user!.id, 'expense.delete', 'expense', eid, { title: e.title, amount: e.amount });
    })();
    return true;
  });

  handle<void, string[]>('expenses:categories', { perm: 'expenses' }, () =>
    (getDb().prepare("SELECT DISTINCT category FROM expenses WHERE category <> '' ORDER BY category LIMIT 200").all() as { category: string }[]).map(
      (r) => r.category,
    ),
  );

  // cash
  handle<void, CashStatus>('cash:status', { perm: 'cash' }, () => cashStatus());

  handle<{ openingAmount: number; note: string }, CashStatus>('cash:open', { perm: 'cash' }, (a, { user }) => {
    if (currentCashSessionId()) throw new AppError('CONFLICT', 'الصندوق مفتوح مسبقاً');
    const amount = round2(num(a?.openingAmount ?? 0, 'المبلغ الافتتاحي', { min: 0 }));
    const id = Number(
      getDb()
        .prepare('INSERT INTO cash_sessions(opened_by, opening_amount, note) VALUES (?, ?, ?)')
        .run(user!.id, amount, optStr(a?.note, 200)).lastInsertRowid,
    );
    audit(user!.id, 'cash.open', 'cash_session', id, { openingAmount: amount });
    return cashStatus();
  });

  handle<{ countedAmount: number; note: string }, CashSession>('cash:close', { perm: 'cash' }, (a, { user }) => {
    const st = cashStatus();
    if (!st.session) throw new AppError('VALIDATION', 'لا يوجد صندوق مفتوح');
    const counted = round2(num(a?.countedAmount, 'المبلغ المعدود', { min: 0 }));
    const note = optStr(a?.note, 200);
    getDb()
      .prepare(
        "UPDATE cash_sessions SET closed_by = ?, expected_amount = ?, counted_amount = ?, closed_at = datetime('now','localtime'), note = TRIM(note || ' ' || ?) WHERE id = ?",
      )
      .run(user!.id, st.expected, counted, note, st.session.id);
    audit(user!.id, 'cash.close', 'cash_session', st.session.id, { expected: st.expected, counted, diff: round2(counted - st.expected) });
    return toSession(getDb().prepare(`${SES_SELECT} WHERE s.id = ?`).get(st.session.id) as DbSession);
  });

  handle<{ type: 'deposit' | 'withdraw'; amount: number; note: string }, CashStatus>('cash:move', { perm: 'cash' }, (a, { user }) => {
    if (!currentCashSessionId()) throw new AppError('VALIDATION', 'افتح الصندوق أولاً');
    const type = oneOf(a?.type, ['deposit', 'withdraw'] as const, 'نوع الحركة');
    const amount = round2(num(a?.amount, 'المبلغ', { min: 0.01 }));
    const note = optStr(a?.note, 200);
    addCashMovement(type, type === 'deposit' ? amount : -amount, null, user!.id, note);
    audit(user!.id, `cash.${type}`, 'cash', null, { amount, note });
    return cashStatus();
  });

  handle<{ sessionId?: number | null } & PageRequest, Page<CashMovement>>('cash:movements', { perm: 'cash' }, (q) => {
    const where: string[] = [];
    const params: unknown[] = [];
    const sid = q?.sessionId ?? currentCashSessionId();
    if (sid) {
      where.push('m.session_id = ?');
      params.push(sid);
    }
    const page = keysetPage<{
      id: number;
      session_id: number | null;
      type: CashMovementType;
      amount: number;
      note: string;
      user_name: string | null;
      created_at: string;
    }>(
      (w) => `SELECT m.*, COALESCE(NULLIF(u.full_name,''), u.username) AS user_name FROM cash_movements m LEFT JOIN users u ON u.id = m.user_id ${w}`,
      where,
      params,
      q?.cursor,
      pageLimit(q?.limit),
      'm.id',
    );
    return {
      nextCursor: page.nextCursor,
      rows: page.rows.map((r) => ({
        id: r.id,
        sessionId: r.session_id,
        type: r.type,
        amount: r.amount,
        note: r.note,
        userName: r.user_name,
        createdAt: r.created_at,
      })),
    };
  });

  handle<PageRequest, Page<CashSession>>('cash:sessions', { perm: 'cash' }, (q) => {
    const page = keysetPage<DbSession & { id: number }>((w) => `${SES_SELECT} ${w}`, [], [], q?.cursor, pageLimit(q?.limit), 's.id');
    return { rows: page.rows.map(toSession), nextCursor: page.nextCursor };
  });
}
