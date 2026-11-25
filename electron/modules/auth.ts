// Step 3: login, first-run admin, users & permissions, audit log viewer.
import { audit, getDb, keysetPage, dateRange } from '../db';
import { AppError } from '../errors';
import { hashPassword, verifyPassword, dummyHash } from '../auth/password';
import { getSession, setSession } from '../auth/session';
import { clearRemember, rememberedUserId } from '../auth/remember';
import { handle, pageLimit } from '../ipc/registry';
import {
  ALL_PERMISSIONS,
  sanitizePermissions,
  type Permission,
  type Role,
  type SessionUser,
} from '../../shared/permissions';
import type { AuditQuery, AuditRow, AuthStatus, UserCreateInput, UserRow, UserUpdateInput } from '../../shared/types';

interface DbUser {
  id: number;
  username: string;
  full_name: string;
  password_hash: string;
  role: Role;
  permissions_json: string;
  active: number;
  created_at: string;
  last_login_at: string | null;
}

const USERNAME_RE = /^[\p{L}\p{N}._-]{3,32}$/u;
export const PASSWORD_MIN = 4;
const MAX_FAILS = 5;
const LOCK_MS = 30_000;

function parsePerms(json: string): Permission[] {
  try {
    return sanitizePermissions(JSON.parse(json));
  } catch {
    return [];
  }
}

export function toSessionUser(u: DbUser): SessionUser {
  return {
    id: u.id,
    username: u.username,
    fullName: u.full_name || u.username,
    role: u.role,
    permissions: u.role === 'admin' ? [...ALL_PERMISSIONS] : parsePerms(u.permissions_json),
  };
}

function toUserRow(u: DbUser): UserRow {
  return {
    id: u.id,
    username: u.username,
    fullName: u.full_name,
    role: u.role,
    permissions: u.role === 'admin' ? [...ALL_PERMISSIONS] : parsePerms(u.permissions_json),
    active: u.active === 1,
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at,
  };
}

// ───────────── validation ─────────────
function cleanUsername(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!USERNAME_RE.test(s)) {
    throw new AppError('VALIDATION', 'اسم المستخدم: من 3 إلى 32 حرفاً (حروف، أرقام، . _ -) بدون مسافات');
  }
  return s;
}
function cleanFullName(v: unknown): string {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (s.length < 2 || s.length > 60) throw new AppError('VALIDATION', 'الاسم الكامل: من 2 إلى 60 حرفاً');
  return s;
}
function cleanPassword(v: unknown): string {
  if (typeof v !== 'string' || v.trim().length < PASSWORD_MIN) {
    throw new AppError('VALIDATION', `كلمة المرور: ${PASSWORD_MIN} أحرف على الأقل`);
  }
  if (v.length > 128) throw new AppError('VALIDATION', 'كلمة المرور طويلة جداً');
  return v;
}
function cleanRole(v: unknown): Role {
  if (v === 'admin' || v === 'worker') return v;
  throw new AppError('VALIDATION', 'دور غير صالح');
}

// ───────────── queries ─────────────
const countUsers = () => (getDb().prepare('SELECT COUNT(*) c FROM users').get() as { c: number }).c;
const byUsername = (u: string) => getDb().prepare('SELECT * FROM users WHERE username = ?').get(u) as DbUser | undefined;
const byId = (id: number) => getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUser | undefined;
const otherActiveAdmins = (id: number) =>
  (getDb().prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin' AND active = 1 AND id <> ?").get(id) as { c: number }).c;

// ───────────── login throttling (in memory) ─────────────
const failures = new Map<string, { count: number; until: number }>();
function assertNotLocked(key: string): void {
  const f = failures.get(key);
  if (f && f.until > Date.now()) {
    const s = Math.ceil((f.until - Date.now()) / 1000);
    throw new AppError('FORBIDDEN', `محاولات خاطئة كثيرة. انتظر ${s} ثانية ثم حاول من جديد`);
  }
}
function recordFailure(key: string): void {
  const f = failures.get(key) ?? { count: 0, until: 0 };
  f.count++;
  if (f.count >= MAX_FAILS) {
    f.until = Date.now() + LOCK_MS;
    f.count = 0;
  }
  failures.set(key, f);
}

// ───────────── service ─────────────
async function login(usernameRaw: unknown, passwordRaw: unknown): Promise<SessionUser> {
  const username = typeof usernameRaw === 'string' ? usernameRaw.trim() : '';
  const password = typeof passwordRaw === 'string' ? passwordRaw : '';
  if (!username || !password) throw new AppError('VALIDATION', 'أدخل اسم المستخدم وكلمة المرور');
  const key = username.toLowerCase();
  assertNotLocked(key);
  const row = byUsername(username);
  const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash()));
  if (!row || !ok) {
    recordFailure(key);
    audit(row?.id ?? null, 'auth.login_failed', 'user', row?.id ?? null, { username });
    throw new AppError('VALIDATION', 'اسم المستخدم أو كلمة المرور غير صحيحة');
  }
  if (!row.active) {
    audit(row.id, 'auth.login_blocked', 'user', row.id, {});
    throw new AppError('FORBIDDEN', 'هذا الحساب موقوف — راجع المدير');
  }
  failures.delete(key);
  clearRemember(); // a typed login is not remembered until the user chooses so when closing
  getDb().prepare("UPDATE users SET last_login_at = datetime('now','localtime') WHERE id = ?").run(row.id);
  const user = toSessionUser(row);
  setSession(user);
  audit(user.id, 'auth.login', 'user', user.id, {});
  return user;
}

async function setupFirstAdmin(input: Record<string, unknown>): Promise<SessionUser> {
  const fullName = cleanFullName(input.fullName);
  const username = cleanUsername(input.username);
  const password = cleanPassword(input.password);
  const hash = await hashPassword(password);
  const conn = getDb();
  const id = conn.transaction(() => {
    if (countUsers() > 0) throw new AppError('CONFLICT', 'تم إنشاء حساب المدير مسبقاً');
    const r = conn
      .prepare(
        "INSERT INTO users(username, full_name, password_hash, role, permissions_json, last_login_at) VALUES (?, ?, ?, 'admin', '[]', datetime('now','localtime'))",
      )
      .run(username, fullName, hash);
    return Number(r.lastInsertRowid);
  })();
  audit(id, 'auth.setup', 'user', id, { username });
  const user = toSessionUser(byId(id)!);
  setSession(user);
  return user;
}

async function createUser(input: UserCreateInput, actor: SessionUser): Promise<UserRow> {
  const fullName = cleanFullName(input?.fullName);
  const username = cleanUsername(input?.username);
  const password = cleanPassword(input?.password);
  const role = cleanRole(input?.role);
  const permissions = role === 'admin' ? [] : sanitizePermissions(input?.permissions);
  if (byUsername(username)) throw new AppError('CONFLICT', 'اسم المستخدم مستعمل من قبل');
  const hash = await hashPassword(password);
  const r = getDb()
    .prepare('INSERT INTO users(username, full_name, password_hash, role, permissions_json) VALUES (?, ?, ?, ?, ?)')
    .run(username, fullName, hash, role, JSON.stringify(permissions));
  const id = Number(r.lastInsertRowid);
  audit(actor.id, 'user.create', 'user', id, { username, role, permissions });
  return toUserRow(byId(id)!);
}

function updateUser(input: UserUpdateInput, actor: SessionUser): UserRow {
  const target = byId(Number(input?.id));
  if (!target) throw new AppError('NOT_FOUND', 'المستخدم غير موجود');
  const fullName = cleanFullName(input.fullName);
  const username = cleanUsername(input.username);
  const role = cleanRole(input.role);
  const active = input.active === true;
  const permissions = role === 'admin' ? [] : sanitizePermissions(input.permissions);

  if (target.id === actor.id) {
    if (role !== 'admin') throw new AppError('VALIDATION', 'لا يمكنك نزع صفة المدير عن حسابك');
    if (!active) throw new AppError('VALIDATION', 'لا يمكنك إيقاف حسابك');
  }
  if (target.role === 'admin' && target.active === 1 && (role !== 'admin' || !active) && otherActiveAdmins(target.id) === 0) {
    throw new AppError('VALIDATION', 'يجب أن يبقى مدير واحد نشط على الأقل');
  }
  const other = byUsername(username);
  if (other && other.id !== target.id) throw new AppError('CONFLICT', 'اسم المستخدم مستعمل من قبل');

  const before = toUserRow(target);
  const changes: Record<string, unknown> = {};
  if (before.fullName !== fullName) changes.fullName = [before.fullName, fullName];
  if (before.username !== username) changes.username = [before.username, username];
  if (before.role !== role) changes.role = [before.role, role];
  if (before.active !== active) changes.active = [before.active, active];
  if (role === 'worker') {
    const added = permissions.filter((p) => !before.permissions.includes(p));
    const removed = before.permissions.filter((p) => !permissions.includes(p));
    if (added.length || removed.length) changes.permissions = { added, removed };
  }
  if (Object.keys(changes).length === 0) return before;

  getDb()
    .prepare('UPDATE users SET full_name = ?, username = ?, role = ?, permissions_json = ?, active = ? WHERE id = ?')
    .run(fullName, username, role, JSON.stringify(permissions), active ? 1 : 0, target.id);
  audit(actor.id, 'user.update', 'user', target.id, { username, changes });
  const updated = byId(target.id)!;
  if (target.id === actor.id) setSession(toSessionUser(updated));
  return toUserRow(updated);
}

async function resetPassword(idRaw: unknown, password: unknown, actor: SessionUser): Promise<true> {
  const target = byId(Number(idRaw));
  if (!target) throw new AppError('NOT_FOUND', 'المستخدم غير موجود');
  const hash = await hashPassword(cleanPassword(password));
  getDb().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, target.id);
  audit(actor.id, 'user.password_reset', 'user', target.id, { username: target.username });
  return true;
}

async function changeOwnPassword(actor: SessionUser, current: unknown, next: unknown): Promise<true> {
  const row = byId(actor.id);
  if (!row) throw new AppError('UNAUTHENTICATED', 'الجلسة منتهية');
  const ok = await verifyPassword(typeof current === 'string' ? current : '', row.password_hash);
  if (!ok) throw new AppError('VALIDATION', 'كلمة المرور الحالية غير صحيحة');
  const hash = await hashPassword(cleanPassword(next));
  getDb().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, actor.id);
  audit(actor.id, 'auth.password_change', 'user', actor.id, {});
  return true;
}

/** Once per launch: reopen the account the user chose to stay signed in with. */
let autoTried = false;
function autoLogin(): void {
  if (autoTried || getSession()) return;
  autoTried = true;
  const id = rememberedUserId();
  const row = id ? byId(id) : undefined;
  if (!row || !row.active) return;
  getDb().prepare("UPDATE users SET last_login_at = datetime('now','localtime') WHERE id = ?").run(row.id);
  setSession(toSessionUser(row));
  audit(row.id, 'auth.auto_login', 'user', row.id, {});
}

/** Accounts that already signed in on this machine (login screen suggestions). */
function knownUsers(): { username: string; fullName: string }[] {
  return (
    getDb()
      .prepare('SELECT username, full_name FROM users WHERE active = 1 AND last_login_at IS NOT NULL ORDER BY last_login_at DESC LIMIT 30')
      .all() as { username: string; full_name: string }[]
  ).map((u) => ({ username: u.username, fullName: u.full_name || u.username }));
}

// ───────────── IPC ─────────────
export function registerAuth(): void {
  handle<void, AuthStatus>('auth:status', { auth: false }, () => {
    autoLogin();
    let user = getSession();
    if (user) {
      // re-read: account may have been changed meanwhile
      const row = byId(user.id);
      user = row && row.active ? toSessionUser(row) : null;
      setSession(user);
    }
    return { needsSetup: countUsers() === 0, user };
  });
  handle<Record<string, unknown>, SessionUser>('auth:setup', { auth: false }, (a) => setupFirstAdmin(a ?? {}));
  handle<{ username: string; password: string }, SessionUser>('auth:login', { auth: false }, (a) =>
    login(a?.username, a?.password),
  );
  handle<void, { username: string; fullName: string }[]>('auth:knownUsers', { auth: false }, () => knownUsers());
  handle<void, true>('auth:logout', { auth: false }, () => {
    const u = getSession();
    clearRemember();
    if (u) audit(u.id, 'auth.logout', 'user', u.id, {});
    setSession(null);
    return true;
  });
  handle<{ current: string; next: string }, true>('auth:changePassword', {}, (a, { user }) =>
    changeOwnPassword(user!, a?.current, a?.next),
  );

  handle<void, UserRow[]>('users:list', { admin: true }, () =>
    (getDb().prepare("SELECT * FROM users ORDER BY active DESC, role = 'admin' DESC, id LIMIT 500").all() as DbUser[]).map(
      toUserRow,
    ),
  );
  handle<UserCreateInput, UserRow>('users:create', { admin: true }, (a, { user }) => createUser(a, user!));
  handle<UserUpdateInput, UserRow>('users:update', { admin: true }, (a, { user }) => updateUser(a, user!));
  handle<{ id: number; password: string }, true>('users:resetPassword', { admin: true }, (a, { user }) =>
    resetPassword(a?.id, a?.password, user!),
  );

  handle<AuditQuery, { rows: AuditRow[]; nextCursor: number | null }>('audit:list', { admin: true }, (q) => {
    const where: string[] = [];
    const params: unknown[] = [];
    if (q?.userId) {
      where.push('a.user_id = ?');
      params.push(q.userId);
    }
    if (q?.action) {
      where.push('a.action LIKE ?');
      params.push(`${q.action}%`);
    }
    dateRange('a.created_at', q, where, params);
    const page = keysetPage<{
      id: number;
      user_id: number | null;
      user_name: string | null;
      action: string;
      entity: string;
      entity_id: number | null;
      details_json: string;
      created_at: string;
    }>(
      (w) =>
        `SELECT a.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${w}`,
      where,
      params,
      q?.cursor,
      pageLimit(q?.limit),
      'a.id',
    );
    return {
      nextCursor: page.nextCursor,
      rows: page.rows.map((r) => {
        let details: Record<string, unknown> = {};
        try {
          details = JSON.parse(r.details_json);
        } catch {
          /* ignore */
        }
        return {
          id: r.id,
          userId: r.user_id,
          userName: r.user_name,
          action: r.action,
          entity: r.entity,
          entityId: r.entity_id,
          details,
          createdAt: r.created_at,
        };
      }),
    };
  });
}
