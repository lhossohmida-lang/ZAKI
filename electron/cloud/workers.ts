// Worker phones. The owner pairs a worker's phone from the PC: a dedicated Firebase account is created
// for that worker (random e-mail + password) and registered in shops/{owner}/members/{uid}. The worker app
// gets the credentials through a QR code / pairing text. On the PC every request from that phone runs as
// the matching PC user, with that user's permissions.
import crypto from 'crypto';
import { audit, getDb, getSetting, setSetting } from '../db';
import { toSessionUser } from '../modules/auth';
import type { SessionUser } from '../../shared/permissions';
import { CloudError, commit, signIn } from './firebase';

const KEY = 'cloud_members';
export interface MemberLink {
  uid: string; // Firebase uid of the worker phone account
  userId: number; // PC user (role worker)
  email: string;
  createdAt: string;
}
export interface WorkerPhone {
  userId: number;
  username: string;
  fullName: string;
  active: boolean;
  paired: boolean;
  pairedAt: string | null;
}

const links = (): MemberLink[] => getSetting<MemberLink[]>(KEY) ?? [];

/** PC user behind a worker phone uid (null = unknown or unpaired → request refused). */
export function userForMember(uid: string): SessionUser | null {
  const l = links().find((x) => x.uid === uid);
  if (!l) return null;
  const row = getDb().prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(l.userId);
  return row ? toSessionUser(row as Parameters<typeof toSessionUser>[0]) : null;
}

export function workerPhones(): WorkerPhone[] {
  const ls = links();
  return (getDb().prepare("SELECT id, username, full_name, active FROM users WHERE role = 'worker' ORDER BY active DESC, full_name").all() as {
    id: number;
    username: string;
    full_name: string;
    active: number;
  }[]).map((u) => {
    const l = ls.find((x) => x.userId === u.id);
    return { userId: u.id, username: u.username, fullName: u.full_name || u.username, active: u.active === 1, paired: !!l, pairedAt: l?.createdAt ?? null };
  });
}

/** Creates the worker's phone account; returns the pairing text (also shown as a QR code). */
export async function pairWorker(ownerUid: string, ownerToken: string, userId: number, actor: SessionUser): Promise<{ code: string; fullName: string }> {
  const u = getDb().prepare("SELECT id, username, full_name, active FROM users WHERE id = ? AND role = 'worker'").get(userId) as
    | { id: number; username: string; full_name: string; active: number }
    | undefined;
  if (!u || !u.active) throw new CloudError('العامل غير موجود أو موقوف (أنشئه في المستخدمون والصلاحيات)');
  // a new pairing replaces the old phone
  await unpairWorker(ownerToken, ownerUid, userId, actor, false);
  const email = `w${crypto.randomBytes(6).toString('hex')}@workers.shoppos.app`;
  const password = crypto.randomBytes(18).toString('base64url');
  const acc = await signIn(email, password, true);
  const now = (getDb().prepare("SELECT datetime('now','localtime') AS t").get() as { t: string }).t;
  await commit(ownerToken, [{ set: `shops/${ownerUid}/members/${acc.uid}`, data: { active: true, userId: u.id, name: u.full_name || u.username, createdAt: now } }]);
  setSetting(KEY, [...links().filter((l) => l.userId !== u.id), { uid: acc.uid, userId: u.id, email, createdAt: now }]);
  audit(actor.id, 'cloud.pair_worker', 'user', u.id, { username: u.username });
  const shop = getSetting<{ name: string }>('shop');
  const payload = { v: 1, s: ownerUid, e: email, p: password, n: shop?.name ?? '', w: u.full_name || u.username };
  return { code: 'SHOPPOS1:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url'), fullName: u.full_name || u.username };
}

export async function unpairWorker(ownerToken: string, ownerUid: string, userId: number, actor: SessionUser, log = true): Promise<void> {
  const old = links().filter((l) => l.userId === userId);
  if (!old.length) return;
  // deactivate in the cloud first: the rules stop that phone immediately
  await commit(
    ownerToken,
    old.map((l) => ({ set: `shops/${ownerUid}/members/${l.uid}`, data: { active: false, userId, name: '', createdAt: l.createdAt } })),
  );
  setSetting(KEY, links().filter((l) => l.userId !== userId));
  if (log) audit(actor.id, 'cloud.unpair_worker', 'user', userId, {});
}
