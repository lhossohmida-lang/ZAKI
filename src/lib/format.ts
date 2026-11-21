export interface MoneyOpts {
  currency?: string;
  decimals?: number;
}

const nfCache = new Map<number, Intl.NumberFormat>();

function nf(decimals: number): Intl.NumberFormat {
  let f = nfCache.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat('fr-DZ', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    nfCache.set(decimals, f);
  }
  return f;
}

/** 1250 → "1 250,00 DA" */
export function formatMoney(n: number, { currency = 'DA', decimals = 2 }: MoneyOpts = {}): string {
  return `${nf(decimals).format(Number.isFinite(n) ? n : 0)} ${currency}`;
}

export function formatNumber(n: number, decimals = 0): string {
  return nf(decimals).format(n);
}

export function formatBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}
