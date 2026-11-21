// Step 6d: employees (العمال): clock in/out, hours, wages, payments.
import { addCashMovement, audit, dateRange, getDb, keysetPage, round2, whereSql } from '../db';
import { AppError } from '../errors';
import { handle, pageLimit } from '../ipc/registry';
import { bool, id as vId, num, oneOf, optStr, str } from '../lib/validate';
import type { DateRange, Employee, EmployeeInput, Page, PageRequest, PayType, Shift, WageRow } from '../../shared/types';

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
}
const SELECT = `SELECT e.*, s.id AS open_shift_id, s.clock_in AS open_shift_start FROM employees e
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
});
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
  handle<{ includeInactive?: boolean }, Employee[]>('employees:list', { perm: 'employees' }, (a) =>
    (getDb().prepare(`${SELECT} ${a?.includeInactive ? '' : 'WHERE e.active = 1'} ORDER BY e.active DESC, e.name LIMIT 500`).all() as DbEmployee[]).map(
      toEmployee,
    ),
  );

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
          .prepare('INSERT INTO employees(name, phone, pay_type, hourly_rate, fixed_daily, monthly_salary) VALUES (?, ?, ?, ?, ?, ?)')
          .run(name, phone, payType, hourly, daily, monthly).lastInsertRowid,
      );
      audit(user!.id, 'employee.create', 'employee', eid, { name, payType });
    }
    return getEmployee(eid);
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
          .prepare(`SELECT s.employee_id AS id, SUM(${HOURS}) AS hours, COUNT(DISTINCT date(s.clock_in)) AS days FROM shifts s ${whereSql(sw)} GROUP BY s.employee_id`)
          .all(...sp) as { id: number; hours: number; days: number }[]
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
    const days = daysInRange(range);
    return (conn.prepare(`${SELECT} WHERE e.active = 1 ORDER BY e.name`).all() as DbEmployee[]).map((e) => {
      const w = work.get(e.id);
      const hours = Math.round((w?.hours ?? 0) * 100) / 100;
      const wd = w?.days ?? 0;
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
