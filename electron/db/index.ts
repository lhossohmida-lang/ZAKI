import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { migrate } from './migrations';
import { DEFAULT_WORKER_PERMISSIONS } from '../../shared/permissions';
import { normalizeSearch, round2 } from '../../shared/text';
import type { CashMovementType, DateRange, PrinterSettings, ShopSettings } from '../../shared/types';
import { AppError } from '../errors';

export { round2 };

// Use a monotonic, millisecond timestamp for product sync. This avoids losing
// two edits made within the same second when the cloud watermark is advanced.
export const NEXT_PRODUCT_UPDATED_AT_SQL = `MAX(
  strftime('%Y-%m-%d %H:%M:%f','now','localtime'),
  COALESCE((SELECT strftime('%Y-%m-%d %H:%M:%f', MAX(updated_at), '+0.001 seconds') FROM products), '0000-00-00 00:00:00')
)`;

let db: Database.Database | null = null;
let dbFile = '';

export const DEFAULT_SHOP: ShopSettings = {
  name: 'محلي',
  phone: '',
  address: '',
  currency: 'DA',
  decimals: 2,
  allowNegativeStock: true,
  expiryAlertDays: 30,
};

export const DEFAULT_PRINTER: PrinterSettings = {
  deviceName: '',
  paperWidthMm: 80,
  copies: 1,
  marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
  bottomFeedMm: 12,
  autoPrint: true,
};

/** Default values inserted once; later changes come from the settings page. */
export const DEFAULT_SETTINGS: Record<string, unknown> = {
  shop: DEFAULT_SHOP,
  printer: DEFAULT_PRINTER,
  receipt_template: null, // null → defaultTemplate(paper width)
  worker_default_permissions: DEFAULT_WORKER_PERMISSIONS,
  last_auto_backup: null,
};

export function openDatabase(file: string): Database.Database {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const conn = new Database(file);
  conn.pragma('journal_mode = WAL');
  conn.pragma('synchronous = NORMAL');
  conn.pragma('foreign_keys = ON');
  conn.pragma('temp_store = MEMORY');
  conn.pragma('cache_size = -16000'); // ~16 MB page cache
  conn.pragma('busy_timeout = 3000');
  conn.function('norm_ar', { deterministic: true }, (s: unknown) => normalizeSearch(String(s ?? '')));
  migrate(conn);
  ensureDefaults(conn);
  conn.pragma('optimize');
  db = conn;
  dbFile = file;
  return conn;
}

export function getDb(): Database.Database {
  if (!db) throw new Error('Database not open');
  return db;
}

export function getDbFile(): string {
  return dbFile;
}

export function closeDatabase(): void {
  if (!db) return;
  try {
    db.pragma('optimize');
    db.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
    db = null;
  }
}

function ensureDefaults(conn: Database.Database): void {
  const ins = conn.prepare('INSERT OR IGNORE INTO settings(key, value_json) VALUES (?, ?)');
  conn.transaction(() => {
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, JSON.stringify(v));
    conn.prepare("INSERT OR IGNORE INTO counters(name, value) VALUES ('receipt', 0)").run();
    conn.prepare("UPDATE products SET search_key = norm_ar(name || ' ' || category) WHERE search_key = ''").run();
  })();
}

// ───────────── settings ─────────────

export function getSetting<T = unknown>(key: string): T | null {
  const row = getDb().prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;
  return row ? (JSON.parse(row.value_json) as T) : null;
}

export function setSetting(key: string, value: unknown): void {
  getDb()
    .prepare(
      'INSERT INTO settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
    )
    .run(key, JSON.stringify(value));
}

export function getShop(): ShopSettings {
  return { ...DEFAULT_SHOP, ...(getSetting<Partial<ShopSettings>>('shop') ?? {}) };
}

export function getPrinter(): PrinterSettings {
  const p = getSetting<Partial<PrinterSettings>>('printer') ?? {};
  return { ...DEFAULT_PRINTER, ...p, marginsMm: { ...DEFAULT_PRINTER.marginsMm, ...(p.marginsMm ?? {}) } };
}

export function nextCounter(name: string): number {
  const row = getDb()
    .prepare('UPDATE counters SET value = value + 1 WHERE name = ? RETURNING value')
    .get(name) as { value: number } | undefined;
  if (!row) throw new Error(`Unknown counter: ${name}`);
  return row.value;
}

export function audit(
  userId: number | null,
  action: string,
  entity = '',
  entityId: number | null = null,
  details: unknown = {},
): void {
  getDb()
    .prepare(
      'INSERT INTO audit_log(user_id, action, entity, entity_id, details_json) VALUES (?, ?, ?, ?, ?)',
    )
    .run(userId, action, entity, entityId, JSON.stringify(details ?? {}));
}

// ───────────── shared write helpers (call inside transactions) ─────────────

export function currentCashSessionId(): number | null {
  const r = getDb().prepare('SELECT id FROM cash_sessions WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1').get() as
    | { id: number }
    | undefined;
  return r?.id ?? null;
}

/** amount signed: + money in drawer, - money out. */
export function addCashMovement(
  type: CashMovementType,
  amount: number,
  refId: number | null,
  userId: number | null,
  note = '',
): void {
  if (Math.abs(amount) < 0.005) return;
  getDb()
    .prepare('INSERT INTO cash_movements(session_id, type, amount, ref_id, note, user_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(currentCashSessionId(), type, round2(amount), refId, note, userId);
}

/** Change stock by delta and log it. Returns new stock. */
export function moveStock(
  productId: number,
  delta: number,
  type: 'initial' | 'sale' | 'return' | 'purchase' | 'adjust',
  refId: number | null,
  userId: number | null,
  note = '',
): number {
  const conn = getDb();
  const r = conn
    .prepare(`UPDATE products SET stock = round(stock + ?, 3), updated_at = ${NEXT_PRODUCT_UPDATED_AT_SQL} WHERE id = ? RETURNING stock`)
    .get(delta, productId) as { stock: number } | undefined;
  if (!r) throw new AppError('NOT_FOUND', 'المنتج غير موجود');
  conn
    .prepare('INSERT INTO stock_movements(product_id, type, qty, stock_after, ref_id, user_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(productId, type, delta, r.stock, refId, userId, note);
  return r.stock;
}

// ───────────── query helpers ─────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Adds created_at range conditions (YYYY-MM-DD, inclusive) using the column index. */
export function dateRange(col: string, r: DateRange | undefined, where: string[], params: unknown[]): void {
  if (r?.from && DATE_RE.test(r.from)) {
    where.push(`${col} >= ?`);
    params.push(`${r.from} 00:00:00`);
  }
  if (r?.to && DATE_RE.test(r.to)) {
    where.push(`${col} <= ?`);
    params.push(`${r.to} 23:59:59`);
  }
}

export function whereSql(where: string[]): string {
  return where.length ? `WHERE ${where.join(' AND ')}` : '';
}

/** Keyset page: rows ordered by idCol DESC, fetch limit+1 to know if there is more. */
export function keysetPage<T extends { id: number }>(
  sql: (whereClause: string) => string,
  where: string[],
  params: unknown[],
  cursor: number | null | undefined,
  limit: number,
  idCol: string,
): { rows: T[]; nextCursor: number | null } {
  const w = [...where];
  const p = [...params];
  if (cursor) {
    w.push(`${idCol} < ?`);
    p.push(cursor);
  }
  const rows = getDb()
    .prepare(`${sql(whereSql(w))} ORDER BY ${idCol} DESC LIMIT ?`)
    .all(...p, limit + 1) as T[];
  const more = rows.length > limit;
  if (more) rows.pop();
  return { rows, nextCursor: more ? rows[rows.length - 1].id : null };
}
