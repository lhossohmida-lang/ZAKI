// Step 9: backup / restore of the single SQLite file (+ daily automatic backups).
import { app, BrowserWindow, dialog, shell } from 'electron';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { audit, closeDatabase, getDb, getDbFile, getSetting, setSetting } from '../db';
import { SCHEMA_VERSION } from '../db/migrations';
import { AppError } from '../errors';
import { handle } from '../ipc/registry';
import type { BackupFile } from '../../shared/types';

const KEEP_AUTO = 10;

export function backupsDir(): string {
  const d = path.join(app.getPath('userData'), 'backups');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** Remove only database backup files from the application's dedicated backup folder. */
export function clearLocalBackups(): void {
  const dir = backupsDir();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.db')) {
      fs.rmSync(path.join(dir, entry.name), { force: true });
    }
  }
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** Called at startup: one automatic copy per ~day, keep the last 10. */
export async function autoBackup(): Promise<void> {
  try {
    const last = getSetting<string>('last_auto_backup');
    if (last && Date.now() - new Date(last).getTime() < 20 * 3600 * 1000) return;
    const n = (getDb().prepare('SELECT COUNT(*) c FROM users').get() as { c: number }).c;
    if (n === 0) return; // nothing worth saving yet
    await getDb().backup(path.join(backupsDir(), `auto-${stamp()}.db`));
    setSetting('last_auto_backup', new Date().toISOString());
    const autos = fs
      .readdirSync(backupsDir())
      .filter((f) => /^auto-.*\.db$/.test(f))
      .sort()
      .reverse();
    for (const f of autos.slice(KEEP_AUTO)) fs.rmSync(path.join(backupsDir(), f), { force: true });
  } catch (e) {
    console.error('[auto-backup]', e);
  }
}

function validateBackup(file: string): void {
  let conn: Database.Database | null = null;
  try {
    conn = new Database(file, { readonly: true, fileMustExist: true });
    const v = conn.pragma('user_version', { simple: true }) as number;
    const t = conn.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type = 'table' AND name IN ('users','products','sales','settings')").get() as {
      c: number;
    };
    if (t.c !== 4) throw new AppError('VALIDATION', 'الملف ليس نسخة احتياطية لهذا البرنامج');
    if (v > SCHEMA_VERSION) throw new AppError('VALIDATION', 'النسخة الاحتياطية من إصدار أحدث للبرنامج');
    const ok = conn.pragma('quick_check', { simple: true });
    if (ok !== 'ok') throw new AppError('VALIDATION', 'ملف النسخة الاحتياطية تالف');
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('VALIDATION', 'تعذّر قراءة الملف: ليس قاعدة بيانات صالحة');
  } finally {
    conn?.close();
  }
}

async function restoreFrom(file: string, userId: number): Promise<true> {
  validateBackup(file);
  audit(userId, 'backup.restore', 'backup', null, { file: path.basename(file) });
  // safety copy of the current data first
  await getDb().backup(path.join(backupsDir(), `before-restore-${stamp()}.db`));
  const target = getDbFile();
  closeDatabase();
  for (const ext of ['-wal', '-shm']) fs.rmSync(target + ext, { force: true });
  fs.copyFileSync(file, target);
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 300);
  return true;
}

export function registerBackup(): void {
  handle<void, { path: string } | null>('backup:export', { admin: true }, async (_a, { user, event }) => {
    const win = BrowserWindow.fromWebContents(event.sender)!;
    const res = await dialog.showSaveDialog(win, {
      title: 'حفظ نسخة احتياطية',
      defaultPath: `ShopPOS-backup-${stamp()}.db`,
      filters: [{ name: 'ShopPOS backup', extensions: ['db'] }],
    });
    if (res.canceled || !res.filePath) return null;
    await getDb().backup(res.filePath);
    audit(user!.id, 'backup.export', 'backup', null, { file: path.basename(res.filePath) });
    return { path: res.filePath };
  });

  handle<void, true | null>('backup:import', { admin: true }, async (_a, { user, event }) => {
    const win = BrowserWindow.fromWebContents(event.sender)!;
    const res = await dialog.showOpenDialog(win, {
      title: 'استعادة نسخة احتياطية',
      properties: ['openFile'],
      filters: [{ name: 'ShopPOS backup', extensions: ['db'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return restoreFrom(res.filePaths[0], user!.id);
  });

  handle<void, BackupFile[]>('backup:list', { admin: true }, () =>
    fs
      .readdirSync(backupsDir())
      .filter((f) => f.endsWith('.db'))
      .map((f) => {
        const st = fs.statSync(path.join(backupsDir(), f));
        return { name: f, size: st.size, createdAt: st.mtime.toISOString() };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );

  handle<{ name: string }, true>('backup:restoreAuto', { admin: true }, (a, { user }) => {
    const name = typeof a?.name === 'string' ? a.name : '';
    if (!/^[\w.-]+\.db$/.test(name)) throw new AppError('VALIDATION', 'اسم ملف غير صالح');
    const file = path.join(backupsDir(), name);
    if (!fs.existsSync(file)) throw new AppError('NOT_FOUND', 'الملف غير موجود');
    return restoreFrom(file, user!.id);
  });

  handle<void, true>('backup:openFolder', { admin: true }, async () => {
    await shell.openPath(backupsDir());
    return true as const;
  });
}
