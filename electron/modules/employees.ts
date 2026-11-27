// Step 6d: employees (العمال): clock in/out, hours, wages, payments.
import { addCashMovement, audit, dateRange, getDb, keysetPage, round2, whereSql } from '../db';
import crypto from 'crypto';
import { AppError } from '../errors';
import { isWorkerCard } from '../../shared/workerCard';
import { isoDate } from '../../shared/text';
import { handle, pageLimit } from '../ipc/registry';
import { bool, id as vId, num, oneOf, optStr, str } from '../lib/validate';
import type { AttendanceMonth, AttendanceScan, DateRange, Employee, EmployeeInput, Page, PageRequest, PayType, Shift, WageRow } from '../../shared/types';

interface DbEmployee {
  id: number;
  name: string;
  phone: string;
  pay_type: PayType;
  hourly_rate: number;
  fixed_daily: number;
  monthly_salary: number;
  active: number;
  open_shift_id: number | null;
  open_shift_start: string | null;
  card_code: string | null;
  present_today: number;
  created_at: string;
}
const SELECT = `SELECT e.*, s.id AS open_shift_id, s.clock_in AS open_shift_start,
  EXISTS(SELECT 1 FROM attendance a WHERE a.employee_id = e.id AND a.day = date('now','localtime')) AS present_today
  FROM employees e
  LEFT JOIN shifts s ON s.employee_id = e.id AND s.clock_out IS NULL`;
const toEmployee = (r: DbEmployee): Employee => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  payType: r.pay_type,
  hourlyRate: r.hourly_rate,
  fixedDaily: r.fixed_daily,
  monthlySalary: r.monthly_salary,
  active: r.active === 1,
  openShiftId: r.open_shift_id,
  openShiftStart: r.open_shift_start,
  cardCode: r.card_code ?? '',
  presentToday: r.present_today === 1,
  createdAt: r.created_at,
});

/** New unique card code, never equal to a product barcode either. */
function newCardCode(): string {
  const conn = getDb();
  for (let i = 0; i < 50; i++) {
    const code = 'EMP' + String(crypto.randomInt(0, 10_000_000)).padStart(7, '0');
    const taken =
      conn.prepare('SELECT 1 FROM employees WHERE card_code = ?').get(code) || conn.prepare('SELECT 1 FROM product_barcodes WHERE barcode = ?').get(code);
    if (!taken) return code;
  }
  throw new AppError('INTERNAL', 'تعذّر توليد رمز بطاقة');
}
/** Workers created before cards existed get one. */
function ensureCardCodes(): void {
  const conn = getDb();
  const missing = conn.prepare('SELECT id FROM employees WHERE card_code IS NULL').all() as { id: number }[];
  for (const m of missing) conn.prepare('UPDATE employees SET card_code = ? WHERE id = ?').run(newCardCode(), m.id);
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
function getEmployee(id: number): Employee {
  const r = getDb().prepare(`${SELECT} WHERE e.id = ?`).get(id) as DbEmployee | undefined;
  if (!r) throw new AppError('NOT_FOUND', 'العامل غير موجود');
  return toEmployee(r);
}

const HOURS = "(julianday(COALESCE(s.clock_out, datetime('now','localtime'))) - julianday(s.clock_in)) * 24";

function daysInRange(r: DateRange): number {
  if (!r.from || !r.to) return 30;
  const ms = new Date(r.to + 'T00:00:00').getTime() - new Date(r.from + 'T00:00:00').getTime();
  return Math.max(1, Math.round(ms / 86400000) + 1);
}

export function registerEmployees(): void {
  handle<{ includeInactive?: boolean }, Employee[]>('employees:list', { perm: 'employees' }, (a) => {
    ensureCardCodes();
    return (getDb().prepare(`${SELECT} ${a?.includeInactive ? '' : 'WHERE e.active = 1'} ORDER BY e.active DESC, e.name LIMIT 500`).all() as DbEmployee[]).map(
      toEmployee,
    );
  });

  handle<EmployeeInput, Employee>('employees:save', { perm: 'employees' }, (a, { user }) => {
    const name = str(a?.name, 'اسم العامل', 2, 80);
    const phone = optStr(a?.phone, 30);
    const payType = oneOf(a?.payType, ['hourly', 'daily', 'monthly'] as const, 'نوع الأجر');
    const hourly = round2(num(a?.hourlyRate ?? 0, 'أجر الساعة', { min: 0 }));
    const daily = round2(num(a?.fixedDaily ?? 0, 'الأجر اليومي', { min: 0 }));
    const monthly = round2(num(a?.monthlySalary ?? 0, 'الراتب الشهري', { min: 0 }));
    const active = a?.id ? bool(a.active) : true;
    const conn = getDb();
    let eid: number;
    if (a?.id) {
      eid = vId(a.id);
      getEmployee(eid);
      conn
        .prepare('UPDATE employees SET name = ?, phone = ?, pay_type = ?, hourly_rate = ?, fixed_daily = ?, monthly_salary = ?, active = ? WHERE id = ?')
        .run(name, phone, payType, hourly, daily, monthly, active ? 1 : 0, eid);
      audit(user!.id, 'employee.update', 'employee', eid, { name, payType, hourly, daily, monthly, active });
    } else {
      eid = Number(
        conn
          .prepare('INSERT INTO employees(name, phone, pay_type, hourly_rate, fixed_daily, monthly_salary, card_code) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(name, phone, payType, hourly, daily, monthly, newCardCode()).lastInsertRowid,
      );
      audit(user!.id, 'employee.create', 'employee', eid, { name, payType });
    }
    return getEmployee(eid);
  });

  // lost card → new code, the old card stops working
  handle<{ id: number }, Employee>('employees:newCard', { perm: 'employees' }, (a, { user }) => {
    const e = getEmployee(vId(a?.id));
    getDb().prepare('UPDATE employees SET card_code = ? WHERE id = ?').run(newCardCode(), e.id);
    audit(user!.id, 'employee.new_card', 'employee', e.id, { name: e.name });
    return getEmployee(e.id);
  });

  // The worker scans his card: present today (once per day, no clock-out). Works on any screen,
  // even before anybody logs in: the physical card is the proof.
  handle<{ code: string }, AttendanceScan>('attendance:scan', { auth: false }, (a, { user }) => {
    const code = typeof a?.code === 'string' ? a.code.trim().toUpperCase() : '';
    if (!isWorkerCard(code)) throw new AppError('VALIDATION', 'هذه ليست بطاقة عامل');
    const row = getDb().prepare('SELECT id, name, active FROM employees WHERE card_code = ?').get(code) as
      | { id: number; name: string; active: number }
      | undefined;
    if (!row) throw new AppError('NOT_FOUND', 'بطاقة غير معروفة (ربما استُبدلت ببطاقة جديدة)');
    if (!row.active) throw new AppError('FORBIDDEN', `العامل «${row.name}» موقوف`);
    const day = isoDate();
    const r = getDb()
      .prepare("INSERT OR IGNORE INTO attendance(employee_id, day, at, source) VALUES (?, ?, datetime('now','localtime'), 'card')")
      .run(row.id, day);
    const already = r.changes === 0;
    if (!already) audit(user?.id ?? null, 'employee.attendance', 'employee', row.id, { name: row.name, day, source: 'card' });
    return { employeeId: row.id, name: row.name, day, already };
  });

  // manual correction from the calendar (forgot the card, mistake...)
  handle<{ employeeId: number; day: string; present: boolean }, true>('attendance:set', { perm: 'employees' }, (a, { user }) => {
    const e = getEmployee(vId(a?.employeeId));
    const day = typeof a?.day === 'string' && DAY_RE.test(a.day) ? a.day : '';
    if (!day) throw new AppError('VALIDATION', 'تاريخ غير صالح');
    if (day > isoDate()) throw new AppError('VALIDATION', 'لا يمكن تسجيل حضور يوم لم يأتِ بعد');
    const conn = getDb();
    if (a.present)
      conn.prepare("INSERT OR IGNORE INTO attendance(employee_id, day, at, source) VALUES (?, ?, datetime('now','localtime'), 'manual')").run(e.id, day);
    else conn.prepare('DELETE FROM attendance WHERE employee_id = ? AND day = ?').run(e.id, day);
    audit(user!.id, a.present ? 'employee.attendance' : 'employee.attendance_removed', 'employee', e.id, { name: e.name, day, source: 'manual' });
    return true;
  });

  handle<{ employeeId: number; month: string }, AttendanceMonth>('attendance:month', { perm: 'employees' }, (a) => {
    const e = getEmployee(vId(a?.employeeId));
    const month = typeof a?.month === 'string' && MONTH_RE.test(a.month) ? a.month : isoDate().slice(0, 7);
    const days = (
      getDb().prepare("SELECT day FROM attendance WHERE employee_id = ? AND day LIKE ? || '-%' ORDER BY day").all(e.id, month) as { day: string }[]
    ).map((d) => d.day);
    return { employeeId: e.id, month, days, since: e.createdAt.slice(0, 10), today: isoDate() };
  });

  handle<{ id: number }, Employee>('employees:clock', { perm: 'employees' }, (a, { user }) => {
    const e = getEmployee(vId(a?.id));
    if (!e.active) throw new AppError('VALIDATION', 'العامل غير نشط');
    const conn = getDb();
    if (e.openShiftId) {
      conn.prepare("UPDATE shifts SET clock_out = datetime('now','localtime') WHERE id = ?").run(e.openShiftId);
      audit(user!.id, 'employee.clock_out', 'employee', e.id, { name: e.name });
    } else {
      conn.prepare("INSERT INTO shifts(employee_id, clock_in) VALUES (?, datetime('now','localtime'))").run(e.id);
      audit(user!.id, 'employee.clock_in', 'employee', e.id, { name: e.name });
    }
    return getEmployee(e.id);
  });

  handle<{ employeeId?: number | null } & PageRequest & DateRange, Page<Shift>>('employees:shifts', { perm: 'employees' }, (q) => {
    const where: string[] = [];
    const params: unknown[] = [];
    if (q?.employeeId) {
      where.push('s.employee_id = ?');
      params.push(q.employeeId);
    }
    dateRange('s.clock_in', q, where, params);
    const page = keysetPage<{ id: number; employee_id: number; name: string; clock_in: string; clock_out: string | null; hours: number }>(
      (w) => `SELECT s.*, e.name, ${HOURS} AS hours FROM shifts s JOIN employees e ON e.id = s.employee_id ${w}`,
      where,
      params,
      q?.cursor,
      pageLimit(q?.limit),
      's.id',
    );
    return {
      nextCursor: page.nextCursor,
      rows: page.rows.map((r) => ({
        id: r.id,
        employeeId: r.employee_id,
        employeeName: r.name,
        clockIn: r.clock_in,
        clockOut: r.clock_out,
        hours: r.clock_out ? Math.round(r.hours * 100) / 100 : null,
      })),
    };
  });

  handle<DateRange, WageRow[]>('employees:wages', { perm: 'employees' }, (r) => {
    const range = r ?? {};
    const sw: string[] = ['s.clock_out IS NOT NULL'];
    const sp: unknown[] = [];
    dateRange('s.clock_in', range, sw, sp);
    const pw: string[] = [];
    const pp: unknown[] = [];
    dateRange('p.created_at', range, pw, pp);
    const conn = getDb();
    const work = new Map(
      (
        conn
          .prepare(`SELECT s.employee_id AS id, SUM(${HOURS}) AS hours FROM shifts s ${whereSql(sw)} GROUP BY s.employee_id`)
          .all(...sp) as { id: number; hours: number }[]
      ).map((x) => [x.id, x]),
    );
    const paid = new Map(
      (
        conn.prepare(`SELECT p.employee_id AS id, SUM(p.amount) AS s FROM employee_payments p ${whereSql(pw)} GROUP BY p.employee_id`).all(...pp) as {
          id: number;
          s: number;
        }[]
      ).map((x) => [x.id, x.s]),
    );
    // days worked = attendance days (card scan or manual), one per day
    const aw: string[] = [];
    const ap: unknown[] = [];
    if (range.from) (aw.push('a.day >= ?'), ap.push(range.from));
    if (range.to) (aw.push('a.day <= ?'), ap.push(range.to));
    const att = new Map(
      (
        conn.prepare(`SELECT a.employee_id AS id, COUNT(*) AS days FROM attendance a ${whereSql(aw)} GROUP BY a.employee_id`).all(...ap) as {
          id: number;
          days: number;
        }[]
      ).map((x) => [x.id, x.days]),
    );
    const days = daysInRange(range);
    return (conn.prepare(`${SELECT} WHERE e.active = 1 ORDER BY e.name`).all() as DbEmployee[]).map((e) => {
      const w = work.get(e.id);
      const hours = Math.round((w?.hours ?? 0) * 100) / 100;
      const wd = att.get(e.id) ?? 0;
      const due =
        e.pay_type === 'hourly' ? hours * e.hourly_rate : e.pay_type === 'daily' ? wd * e.fixed_daily : (e.monthly_salary * days) / 30;
      const p = paid.get(e.id) ?? 0;
      return { employeeId: e.id, name: e.name, payType: e.pay_type, hours, days: wd, due: round2(due), paid: round2(p), balance: round2(due - p) };
    });
  });

  handle<{ id: number; amount: number; note: string; payFromCash: boolean } & DateRange, true>('employees:pay', { perm: 'employees' }, (a, { user }) => {
    const e = getEmployee(vId(a?.id));
    const amount = round2(num(a?.amount, 'المبلغ', { min: 0.01 }));
    const note = optStr(a?.note, 200);
    const conn = getDb();
    conn.transaction(() => {
      const pid = Number(
        conn
          .prepare('INSERT INTO employee_payments(employee_id, amount, period_from, period_to, note, user_id) VALUES (?, ?, ?, ?, ?, ?)')
          .run(e.id, amount, a?.from || null, a?.to || null, note, user!.id).lastInsertRowid,
      );
      if (bool(a?.payFromCash)) addCashMovement('wage', -amount, pid, user!.id, `أجرة ${e.name}`);
      audit(user!.id, 'employee.pay', 'employee', e.id, { name: e.name, amount });
    })();
    return true;
  });
}
