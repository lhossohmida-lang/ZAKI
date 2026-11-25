// "Stay signed in": chosen when closing the app; the next launch opens straight on that account
// until the user logs out himself.
//
// Token (32 random bytes) lives in userData/remember.bin, encrypted with Windows DPAPI
// (safeStorage → only this Windows account can read it). The DB keeps only its SHA-256, the user id
// and a fingerprint of the password hash, so: a copied DB / backup cannot log anybody in,
// and changing the password, disabling the account or logging out invalidates it.
import { app, safeStorage } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { audit, getDb, getSetting, setSetting } from '../db';

const KEY = 'remember_login';
interface Stored {
  userId: number;
  tokenHash: string;
  pw: string;
}

const file = () => path.join(app.getPath('userData'), 'remember.bin');
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const pwHashOf = (userId: number) =>
  (getDb().prepare('SELECT password_hash FROM users WHERE id = ? AND active = 1').get(userId) as { password_hash: string } | undefined)?.password_hash;

function writeToken(token: string): void {
  const enc = safeStorage.isEncryptionAvailable();
  const body = enc ? safeStorage.encryptString(token) : Buffer.from(token, 'utf8');
  fs.writeFileSync(file(), Buffer.concat([Buffer.from(enc ? 'E' : 'P'), body]));
}

function readToken(): string | null {
  try {
    const buf = fs.readFileSync(file());
    const body = buf.subarray(1);
    if (buf[0] === 0x45 /* E */) return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(body) : null;
    return body.toString('utf8');
  } catch {
    return null;
  }
}

export function clearRemember(): void {
  setSetting(KEY, null);
  try {
    fs.unlinkSync(file());
  } catch {
    /* not there */
  }
}

export function remember(userId: number): void {
  const pw = pwHashOf(userId);
  if (!pw) return;
  const token = crypto.randomBytes(32).toString('hex');
  writeToken(token);
  setSetting(KEY, { userId, tokenHash: sha(token), pw: sha(pw) } satisfies Stored);
  audit(userId, 'auth.remember', 'user', userId, {});
}

/** User id the saved token is valid for, or null (invalid tokens are wiped). */
export function rememberedUserId(): number | null {
  const s = getSetting<Stored>(KEY);
  if (!s || typeof s.userId !== 'number') return null;
  const token = readToken();
  const pw = pwHashOf(s.userId);
  const valid =
    !!token &&
    !!pw &&
    crypto.timingSafeEqual(Buffer.from(sha(token)), Buffer.from(String(s.tokenHash).padEnd(64).slice(0, 64))) &&
    sha(pw) === s.pw;
  if (!valid) {
    clearRemember();
    return null;
  }
  return s.userId;
}
