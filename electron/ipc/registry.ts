import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { hasPermission, type Permission, type SessionUser } from '../../shared/permissions';
import type { IpcResult } from '../../shared/ipc';
import { getSession } from '../auth/session';
import { AppError } from '../errors';

export { AppError };

export interface HandlerCtx {
  user: SessionUser | null;
  event: IpcMainInvokeEvent;
}

interface HandleOpts {
  /** false = callable before login (login screen, shop name). Default true. */
  auth?: boolean;
  /** admin role only */
  admin?: boolean;
  /** required worker permission (admin always passes) */
  perm?: Permission;
}

/**
 * Register an IPC handler. Auth + permission checked HERE, in main —
 * hiding a button in React is UX, this is the real protection.
 */
export function handle<A, R>(
  channel: string,
  opts: HandleOpts,
  fn: (args: A, ctx: HandlerCtx) => R | Promise<R>,
): void {
  ipcMain.handle(channel, async (event, args: A): Promise<IpcResult<R>> => {
    try {
      const user = getSession();
      if (opts.auth !== false && !user) {
        throw new AppError('UNAUTHENTICATED', 'يجب تسجيل الدخول أولاً');
      }
      if (opts.admin && user?.role !== 'admin') {
        throw new AppError('FORBIDDEN', 'هذه العملية للمدير فقط');
      }
      if (opts.perm && !hasPermission(user, opts.perm)) {
        throw new AppError('FORBIDDEN', 'ليست لديك صلاحية لهذه العملية');
      }
      const data = await fn(args, { user, event });
      return { ok: true, data };
    } catch (err) {
      if (err instanceof AppError) return { ok: false, error: { code: err.code, message: err.message } };
      const msg = err instanceof Error ? err.message : String(err);
      if (/UNIQUE constraint failed/i.test(msg)) {
        return { ok: false, error: { code: 'CONFLICT', message: 'العنصر موجود مسبقاً (تكرار)' } };
      }
      console.error(`[ipc:${channel}]`, err);
      return { ok: false, error: { code: 'INTERNAL', message: 'خطأ داخلي: ' + msg } };
    }
  });
}

/** Clamp page size so the renderer can never ask for "everything". */
export function pageLimit(limit: unknown, def = 50, max = 200): number {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.floor(n), max);
}
