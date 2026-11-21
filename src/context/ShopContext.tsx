import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ShopSettings } from '../../shared/types';
import { formatMoneyPlain, formatNum } from '../../shared/text';
import { api } from '../lib/api';

const DEFAULT: ShopSettings = {
  name: 'محلي',
  phone: '',
  address: '',
  currency: 'DA',
  decimals: 2,
  allowNegativeStock: true,
  expiryAlertDays: 30,
};

interface ShopApi {
  shop: ShopSettings;
  /** 1250 → "1 250,00 DA" */
  money: (n: number | null | undefined) => string;
  /** 1250 → "1 250,00" */
  amount: (n: number | null | undefined) => string;
  refresh: () => Promise<void>;
}

const Ctx = createContext<ShopApi | null>(null);

export function ShopProvider({ children }: { children: ReactNode }) {
  const [shop, setShop] = useState<ShopSettings>(DEFAULT);
  const refresh = useCallback(async () => {
    try {
      const s = (await api('settings:get', { key: 'shop' })) as ShopSettings | null;
      if (s) setShop({ ...DEFAULT, ...s });
    } catch {
      /* keep defaults */
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    document.title = `${shop.name} — نقطة البيع`;
  }, [shop.name]);
  const value = useMemo<ShopApi>(
    () => ({
      shop,
      money: (n) => (n == null ? '—' : formatMoneyPlain(n, shop.decimals, shop.currency)),
      amount: (n) => (n == null ? '—' : formatNum(n, shop.decimals)),
      refresh,
    }),
    [shop, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useShop(): ShopApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('ShopProvider missing');
  return c;
}
