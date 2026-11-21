import { AppError } from '../errors';

const fail = (msg: string): never => {
  throw new AppError('VALIDATION', msg);
};

export function str(v: unknown, label: string, min = 1, max = 200): string {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (s.length < min) return fail(min <= 1 ? `${label} مطلوب` : `${label}: ${min} أحرف على الأقل`);
  if (s.length > max) return fail(`${label}: ${max} حرفاً كحد أقصى`);
  return s;
}

export function optStr(v: unknown, max = 500): string {
  if (v == null) return '';
  if (typeof v !== 'string') return fail('قيمة نصية غير صالحة');
  const s = v.trim();
  if (s.length > max) return fail(`النص طويل جداً (${max} حرفاً كحد أقصى)`);
  return s;
}

export function num(v: unknown, label: string, opts: { min?: number; max?: number; int?: boolean } = {}): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fail(`${label}: رقم غير صالح`);
  if (opts.int && !Number.isInteger(n)) return fail(`${label}: يجب أن يكون عدداً صحيحاً`);
  if (opts.min != null && n < opts.min) return fail(`${label}: يجب ألا يقل عن ${opts.min}`);
  if (opts.max != null && n > opts.max) return fail(`${label}: يجب ألا يزيد عن ${opts.max}`);
  return n;
}

export function id(v: unknown, label = 'المعرّف'): number {
  return num(v, label, { min: 1, int: true });
}

export function optDate(v: unknown, label: string): string | null {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return fail(`${label}: تاريخ غير صالح`);
  return v;
}

export function bool(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

export function oneOf<T extends string>(v: unknown, allowed: readonly T[], label: string): T {
  if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) return v as T;
  return fail(`${label}: قيمة غير صالحة`);
}
