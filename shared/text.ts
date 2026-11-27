/** Arabic-aware search key: أ إ آ → ا, ة → ه, ى → ي, strip tatweel/diacritics, lowercase latin. */
export function normalizeSearch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ً-ْٰـ]/g, '') // harakat + tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalize camera and pasted barcode text without changing barcode punctuation. */
export function normalizeBarcode(value: string): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim();
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Local date as YYYY-MM-DD */
export function isoDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const nfCache = new Map<number, Intl.NumberFormat>();
/** 1250.5 → "1 250,50" (plain spaces: Tahoma on Win7 lacks narrow NBSP glyph) */
export function formatNum(n: number, decimals = 2): string {
  let f = nfCache.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat('fr-DZ', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    nfCache.set(decimals, f);
  }
  return f.format(Number.isFinite(n) ? n : 0).replace(/[  ]/g, ' ');
}

export function formatMoneyPlain(n: number, decimals = 2, currency = 'DA'): string {
  return `${formatNum(n, decimals)} ${currency}`;
}

/** Quantity: integers without decimals, fractions up to 3 */
export function formatQty(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
