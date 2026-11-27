// Firebase on the phone: same project and same account as the PC ("cloud" settings on the PC).
// All data lives under shops/{uid}/ (see ../firestore.rules). Offline cache keeps the last data visible without internet.
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth';
import { collection, connectFirestoreEmulator, doc, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { FIREBASE } from '../../shared/cloudConfig';

export const app = initializeApp(FIREBASE);

function makeAuth() {
  try {
    return initializeAuth(app, { persistence: indexedDBLocalPersistence });
  } catch {
    return getAuth(app);
  }
}
export const auth = makeAuth();

export const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

// tests (dev server only, never in the APK): open with ?emulator=127.0.0.1 → local Firebase emulators
const emu = !import.meta.env.DEV ? null : new URLSearchParams(location.search).get('emulator') || sessionStorage.getItem('emulator');
if (emu) {
  sessionStorage.setItem('emulator', emu);
  connectAuthEmulator(auth, `http://${emu}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, emu, 8080);
}

export const shopDoc = (uid: string, ...path: string[]) => doc(db, 'shops', uid, ...path);
export const shopCol = (uid: string, ...path: string[]) => collection(db, 'shops', uid, ...path);

export const AUTH_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'البريد أو كلمة المرور غير صحيحة',
  'auth/invalid-email': 'بريد إلكتروني غير صالح',
  'auth/user-not-found': 'لا يوجد حساب بهذا البريد',
  'auth/wrong-password': 'كلمة المرور غير صحيحة',
  'auth/too-many-requests': 'محاولات كثيرة — انتظر قليلاً',
  'auth/network-request-failed': 'لا يوجد اتصال بالإنترنت',
};

export function errText(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (AUTH_ERRORS[code]) return AUTH_ERRORS[code];
  if (code === 'permission-denied') return 'Firebase يرفض الوصول: تأكد من لصق قواعد الأمان (firestore.rules) ومن تسجيل الدخول بنفس حساب الحاسوب';
  if (code === 'unavailable') return 'لا يوجد اتصال بالإنترنت (تُعرض آخر بيانات محفوظة)';
  return e instanceof Error ? e.message : String(e);
}
