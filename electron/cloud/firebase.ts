// Minimal Firebase client for the main process: Auth (email/password) + Firestore, over plain REST.
// Electron 22 ships Node 16 (no global fetch) → node:https. Only the main process talks to Google;
// the renderer stays network-blocked.
import http from 'http';
import https from 'https';
import { FIREBASE } from '../../shared/cloudConfig';

/** Tests only: SHOPPOS_FIREBASE_EMULATOR=127.0.0.1 → local Firebase emulators (auth :9099, firestore :8080). */
const EMU = process.env.SHOPPOS_FIREBASE_EMULATOR || '';
const AUTH_HOST = EMU ? `http://${EMU}:9099/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
const TOKEN_HOST = EMU ? `http://${EMU}:9099/securetoken.googleapis.com` : 'https://securetoken.googleapis.com';
const FS_HOST = EMU ? `http://${EMU}:8080` : 'https://firestore.googleapis.com';

export class CloudError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

export function httpJson<T = unknown>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}, timeoutMs = 30_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const req = (url.startsWith('http:') ? http : https).request(
      url,
      {
        method,
        headers: {
          ...(data !== undefined && !headers['Content-Type'] ? { 'Content-Type': 'application/json' } : {}),
          ...(data !== undefined ? { 'Content-Length': Buffer.byteLength(data) } : {}),
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: unknown = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            /* not json */
          }
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) return resolve(json as T);
          const msg = (json as { error?: { message?: string } } | null)?.error?.message ?? text.slice(0, 200);
          reject(new CloudError(msg || `HTTP ${status}`, status));
        });
      },
    );
    req.on('timeout', () => req.destroy(new CloudError('انتهت مهلة الاتصال (الإنترنت بطيء أو مقطوع)')));
    req.on('error', (e) => reject(e instanceof CloudError ? e : new CloudError('لا يوجد اتصال بالإنترنت: ' + e.message)));
    if (data !== undefined) req.write(data);
    req.end();
  });
}

// ───────────── Auth ─────────────
export interface AuthTokens {
  uid: string;
  email: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
}

const AUTH_ERRORS: Record<string, string> = {
  EMAIL_EXISTS: 'هذا البريد مسجل من قبل — اختر «لدي حساب»',
  EMAIL_NOT_FOUND: 'لا يوجد حساب بهذا البريد — اختر «حساب جديد»',
  INVALID_PASSWORD: 'كلمة المرور غير صحيحة',
  INVALID_LOGIN_CREDENTIALS: 'البريد أو كلمة المرور غير صحيحة',
  INVALID_EMAIL: 'بريد إلكتروني غير صالح',
  OPERATION_NOT_ALLOWED: 'تسجيل الدخول بالبريد غير مفعّل في Firebase (Authentication ← Sign-in method ← Email/Password)',
  USER_DISABLED: 'هذا الحساب موقوف في Firebase',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'محاولات كثيرة — حاول لاحقاً',
};
function authMessage(e: unknown): Error {
  if (e instanceof CloudError) {
    const code = e.message.split(':')[0].trim().split(' ')[0];
    if (AUTH_ERRORS[code]) return new CloudError(AUTH_ERRORS[code], e.status);
    if (code.startsWith('WEAK_PASSWORD')) return new CloudError('كلمة المرور ضعيفة: 6 أحرف على الأقل', e.status);
  }
  return e as Error;
}

export async function signIn(email: string, password: string, create: boolean): Promise<AuthTokens> {
  try {
    const r = await httpJson<{ idToken: string; refreshToken: string; localId: string; email: string; expiresIn: string }>(
      'POST',
      `${AUTH_HOST}/v1/accounts:${create ? 'signUp' : 'signInWithPassword'}?key=${FIREBASE.apiKey}`,
      { email, password, returnSecureToken: true },
    );
    return { uid: r.localId, email: r.email, idToken: r.idToken, refreshToken: r.refreshToken, expiresAt: Date.now() + (Number(r.expiresIn) - 120) * 1000 };
  } catch (e) {
    throw authMessage(e);
  }
}

export async function refresh(t: Pick<AuthTokens, 'refreshToken' | 'email'>): Promise<AuthTokens> {
  const r = await httpJson<{ id_token: string; refresh_token: string; user_id: string; expires_in: string }>(
    'POST',
    `${TOKEN_HOST}/v1/token?key=${FIREBASE.apiKey}`,
    `grant_type=refresh_token&refresh_token=${encodeURIComponent(t.refreshToken)}`,
    { 'Content-Type': 'application/x-www-form-urlencoded' },
  );
  return { uid: r.user_id, email: t.email, idToken: r.id_token, refreshToken: r.refresh_token, expiresAt: Date.now() + (Number(r.expires_in) - 120) * 1000 };
}

// ───────────── Firestore value encoding ─────────────
type FsValue = Record<string, unknown>;
export function encode(v: unknown): FsValue {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: Number.isFinite(v) ? v : 0 };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  if (typeof v === 'object') return { mapValue: { fields: encodeFields(v as Record<string, unknown>) } };
  return { stringValue: String(v) };
}
export function encodeFields(o: Record<string, unknown>): Record<string, FsValue> {
  const f: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) f[k] = encode(v);
  return f;
}
export function decode(v: FsValue | undefined): unknown {
  if (!v) return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return ((v.arrayValue as { values?: FsValue[] }).values ?? []).map(decode);
  if ('mapValue' in v) return decodeFields((v.mapValue as { fields?: Record<string, FsValue> }).fields ?? {});
  return null;
}
export function decodeFields(f: Record<string, FsValue>): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) o[k] = decode(v);
  return o;
}

// ───────────── Firestore REST ─────────────
const BASE = `${FS_HOST}/v1/projects/${FIREBASE.projectId}/databases/(default)/documents`;
const docName = (path: string) => `projects/${FIREBASE.projectId}/databases/(default)/documents/${path}`;

export type Write = { set: string; data: Record<string, unknown> } | { del: string };

/** Atomic batch (max 500 writes per call; split here). */
export async function commit(token: string, writes: Write[]): Promise<void> {
  for (let i = 0; i < writes.length; i += 450) {
    const chunk = writes.slice(i, i + 450).map((w) => ('del' in w ? { delete: docName(w.del) } : { update: { name: docName(w.set), fields: encodeFields(w.data) } }));
    await httpJson('POST', `${BASE}:commit`, { writes: chunk }, { Authorization: `Bearer ${token}` }, 60_000);
  }
}

export async function getDoc(token: string, path: string): Promise<Record<string, unknown> | null> {
  try {
    const r = await httpJson<{ fields?: Record<string, FsValue> }>('GET', `${BASE}/${path}`, undefined, { Authorization: `Bearer ${token}` });
    return decodeFields(r.fields ?? {});
  } catch (e) {
    if (e instanceof CloudError && e.status === 404) return null;
    throw e;
  }
}

/** List every document path in a collection, following Firestore REST pagination. */
export async function listCollection(token: string, parent: string, collection: string): Promise<string[]> {
  const paths: string[] = [];
  let pageToken = '';
  do {
    const query = `?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const r = await httpJson<{ documents?: { name: string }[]; nextPageToken?: string }>(
      'GET',
      `${BASE}/${parent}/${collection}${query}`,
      undefined,
      { Authorization: `Bearer ${token}` },
      60_000,
    );
    for (const document of r.documents ?? []) {
      const path = document.name.split('/documents/')[1];
      if (path) paths.push(path);
    }
    pageToken = r.nextPageToken ?? '';
  } while (pageToken);
  return paths;
}

/** Partial update of some fields. */
export async function patchDoc(token: string, path: string, data: Record<string, unknown>): Promise<void> {
  const mask = Object.keys(data)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join('&');
  await httpJson('PATCH', `${BASE}/${path}?${mask}`, { fields: encodeFields(data) }, { Authorization: `Bearer ${token}` });
}

/** Documents of a sub-collection whose field == value. Returns [docId, data]. */
export async function queryEq(token: string, parent: string, collection: string, field: string, value: string, limit = 20): Promise<[string, Record<string, unknown>][]> {
  const r = await httpJson<{ document?: { name: string; fields?: Record<string, FsValue> } }[]>(
    'POST',
    `${BASE}/${parent}:runQuery`,
    {
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } },
        limit,
      },
    },
    { Authorization: `Bearer ${token}` },
  );
  return (r ?? []).filter((x) => x.document).map((x) => [x.document!.name.split('/').pop()!, decodeFields(x.document!.fields ?? {})]);
}
