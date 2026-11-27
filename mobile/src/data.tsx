// Live data from Firestore (pushed by the PC) shared by all phone screens.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getDocs, onSnapshot } from 'firebase/firestore';
import type { CloudDashboard, CloudProduct } from '../../shared/cloudConfig';
import { formatMoneyPlain } from '../../shared/text';
import { errText, shopCol, shopDoc } from './firebase';

interface Data {
  uid: string;
  email: string;
  dash: CloudDashboard | null;
  dashError: string;
  money: (n: number | null | undefined) => string;
  products: () => Promise<CloudProduct[]>;
  reloadProducts: () => void;
}
const Ctx = createContext<Data | null>(null);

export function DataProvider({ uid, email, children }: { uid: string; email: string; children: ReactNode }) {
  const [dash, setDash] = useState<CloudDashboard | null>(null);
  const [dashError, setDashError] = useState('');
  const cache = useRef<Promise<CloudProduct[]> | null>(null);

  useEffect(
    () =>
      onSnapshot(
        shopDoc(uid, 'state', 'dashboard'),
        (s) => {
          setDash((s.data() as CloudDashboard) ?? null);
          setDashError(s.exists() ? '' : 'لا توجد بيانات بعد: اربط برنامج الحاسوب بنفس الحساب (الإعدادات ← السحابة) وانتظر المزامنة');
        },
        (e) => setDashError(errText(e)),
      ),
    [uid],
  );

  const products = useCallback(() => {
    cache.current ??= getDocs(shopCol(uid, 'products'))
      .then((s) => s.docs.map((d) => d.data() as CloudProduct).sort((a, b) => a.name.localeCompare(b.name, 'ar')))
      .catch((e) => {
        cache.current = null;
        throw e;
      });
    return cache.current;
  }, [uid]);

  const value = useMemo<Data>(
    () => ({
      uid,
      email,
      dash,
      dashError,
      // LRI … PDI: keeps "2 040,00 DA" in order inside Arabic text
      money: (n) => (n == null ? '—' : '⁦' + formatMoneyPlain(n, dash?.decimals ?? 2, dash?.currency ?? 'DA') + '⁩'),
      products,
      reloadProducts: () => (cache.current = null),
    }),
    [uid, email, dash, dashError, products],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): Data {
  const v = useContext(Ctx);
  if (!v) throw new Error('DataProvider missing');
  return v;
}

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
