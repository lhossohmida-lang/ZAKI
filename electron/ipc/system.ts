import { app } from 'electron';
import fs from 'fs';
import os from 'os';
import type { SystemInfo } from '../../shared/ipc';
import { sanitizePermissions } from '../../shared/permissions';
import type { PrinterSettings, ReceiptTemplate, ShopSettings } from '../../shared/types';
import { audit, DEFAULT_PRINTER, DEFAULT_SHOP, getDb, getDbFile, getPrinter, getSetting, getShop, setSetting } from '../db';
import { currentLabelTemplate, currentTemplate } from '../modules/print';
import { cleanLabelTemplate } from './labelTemplate';
import { AppError, handle } from './registry';

const asStr = (v: unknown, max: number, def = '') => (typeof v === 'string' ? v.trim().slice(0, max) : def);
const asNum = (v: unknown, min: number, max: number, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

function cleanShop(v: unknown): ShopSettings {
  const s = (v ?? {}) as Partial<ShopSettings>;
  const name = asStr(s.name, 80);
  if (!name) throw new AppError('VALIDATION', 'اسم المحل مطلوب');
  return {
    name,
    phone: asStr(s.phone, 60),
    address: asStr(s.address, 160),
    currency: asStr(s.currency, 8, DEFAULT_SHOP.currency) || DEFAULT_SHOP.currency,
    decimals: Math.round(asNum(s.decimals, 0, 3, DEFAULT_SHOP.decimals)),
    allowNegativeStock: s.allowNegativeStock !== false,
    expiryAlertDays: Math.round(asNum(s.expiryAlertDays, 1, 365, DEFAULT_SHOP.expiryAlertDays)),
  };
}

function cleanPrinter(v: unknown): PrinterSettings {
  const p = (v ?? {}) as Partial<PrinterSettings>;
  const m = (p.marginsMm ?? {}) as Partial<PrinterSettings['marginsMm']>;
  return {
    deviceName: asStr(p.deviceName, 200),
    paperWidthMm: Math.round(asNum(p.paperWidthMm, 40, 210, DEFAULT_PRINTER.paperWidthMm)),
    copies: Math.round(asNum(p.copies, 1, 5, 1)),
    marginsMm: {
      top: asNum(m.top, 0, 30, 0),
      right: asNum(m.right, 0, 30, 0),
      bottom: asNum(m.bottom, 0, 30, 0),
      left: asNum(m.left, 0, 30, 0),
    },
    bottomFeedMm: asNum(p.bottomFeedMm, 0, 60, DEFAULT_PRINTER.bottomFeedMm),
    autoPrint: p.autoPrint !== false,
  };
}

function cleanTemplate(v: unknown): ReceiptTemplate | null {
  if (v == null) return null;
  const t = v as ReceiptTemplate;
  if (!Array.isArray(t.elements) || t.elements.length > 80) throw new AppError('VALIDATION', 'قالب غير صالح');
  const TYPES = ['logo', 'text', 'meta', 'items', 'totals', 'customer', 'barcode', 'divider'];
  const elements = t.elements.map((e) => {
    if (!TYPES.includes(e?.type)) throw new AppError('VALIDATION', 'عنصر غير معروف في القالب');
    const img = typeof e.imageData === 'string' ? e.imageData : undefined;
    if (img && (!/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/.test(img) || img.length > 900_000)) {
      throw new AppError('VALIDATION', 'الصورة كبيرة جداً أو غير صالحة');
    }
    return {
      id: asStr(e.id, 40) || Math.random().toString(36).slice(2, 10),
      type: e.type,
      x: Math.round(asNum(e.x, -500, 2000, 0)),
      y: Math.round(asNum(e.y, -500, 5000, 0)),
      width: Math.round(asNum(e.width, 10, 2000, 100)),
      height: Math.round(asNum(e.height, 1, 2000, 20)),
      text: typeof e.text === 'string' ? e.text.slice(0, 500) : undefined,
      color: /^#[0-9a-fA-F]{3,8}$/.test(e.color) ? e.color : '#000000',
      fontSize: Math.round(asNum(e.fontSize, 6, 72, 11)),
      bold: !!e.bold,
      align: (['right', 'center', 'left'].includes(e.align) ? e.align : 'right') as 'right' | 'center' | 'left',
      visible: e.visible !== false,
      imageData: img,
    };
  });
  if (!elements.some((e) => e.type === 'items')) throw new AppError('VALIDATION', 'القالب يجب أن يحتوي جدول الأصناف');
  return { version: 1, paperWidthMm: Math.round(asNum(t.paperWidthMm, 40, 210, 80)), elements };
}

/** Keys readable before login (login screen shows shop name). */
const PUBLIC_SETTINGS = new Set(['shop']);

export function registerSystemIpc(isDev: boolean): void {
  handle<void, SystemInfo>('system:info', { auth: false }, () => {
    const db = getDb();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[];
    const file = getDbFile();
    let size = 0;
    for (const f of [file, file + '-wal']) {
      try {
        size += fs.statSync(f).size;
      } catch {
        /* wal may not exist */
      }
    }
    return {
      appVersion: app.getVersion(),
      isDev,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      sqlite: (db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      dbPath: file,
      dbSizeBytes: size,
      schemaVersion: db.pragma('user_version', { simple: true }) as number,
      journalMode: db.pragma('journal_mode', { simple: true }) as string,
      tables: tables.map((t) => ({
        name: t.name,
        rows: (db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}"`).get() as { c: number }).c,
      })),
      indexCount: (
        db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").get() as { c: number }
      ).c,
    };
  });

  handle<{ key: string }, unknown>('settings:get', { auth: false }, ({ key }, { user }) => {
    if (typeof key !== 'string') throw new AppError('VALIDATION', 'مفتاح غير صالح');
    if (!PUBLIC_SETTINGS.has(key) && !user) throw new AppError('UNAUTHENTICATED', 'يجب تسجيل الدخول أولاً');
    if (key === 'shop') return getShop();
    if (key === 'printer') return getPrinter();
    if (key === 'receipt_template') return currentTemplate();
    if (key === 'label_template') return currentLabelTemplate();
    if (key === 'worker_default_permissions') return sanitizePermissions(getSetting(key));
    throw new AppError('VALIDATION', 'إعداد غير معروف');
  });

  handle<{ key: string; value: unknown }, true>('settings:set', { perm: 'settings' }, ({ key, value }, { user }) => {
    let clean: unknown;
    switch (key) {
      case 'shop':
        clean = cleanShop(value);
        break;
      case 'printer':
        clean = cleanPrinter(value);
        break;
      case 'receipt_template':
        clean = cleanTemplate(value);
        break;
      case 'label_template':
        clean = cleanLabelTemplate(value);
        break;
      case 'worker_default_permissions':
        if (user!.role !== 'admin') throw new AppError('FORBIDDEN', 'هذه العملية للمدير فقط');
        clean = sanitizePermissions(value);
        break;
      default:
        throw new AppError('VALIDATION', 'إعداد غير معروف');
    }
    setSetting(key, clean);
    audit(user!.id, 'settings.update', 'settings', null, { key });
    return true;
  });
}
