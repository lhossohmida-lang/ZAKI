// Minimal Code 128 (set B) → SVG. Used for the receipt-number barcode on receipts.
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const START_C = 105;
const CODE_B = 100; // switch C → B
const STOP = 106;

/** Symbol values. Digit runs use set C (2 digits per symbol → bars half as wide). */
function code128Codes(text: string): number[] | null {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 32 || c > 126) return null;
  }
  const codes: number[] = [];
  const pairs = /^\d+$/.test(text) && text.length >= 4 ? Math.floor(text.length / 2) : 0;
  if (pairs) {
    codes.push(START_C);
    for (let i = 0; i < pairs * 2; i += 2) codes.push(+text.slice(i, i + 2));
    if (text.length % 2) codes.push(CODE_B, text.charCodeAt(text.length - 1) - 32);
  } else {
    codes.push(START_B);
    for (let i = 0; i < text.length; i++) codes.push(text.charCodeAt(i) - 32);
  }
  let sum = codes[0];
  for (let i = 1; i < codes.length; i++) sum += codes[i] * i;
  codes.push(sum % 103, STOP);
  return codes;
}

/** Module widths (bar, space, bar, …) without quiet zones; null if text not encodable. */
export function code128Modules(text: string): number[] | null {
  const codes = text ? code128Codes(text) : null;
  if (!codes) return null;
  const widths: number[] = [];
  for (const code of codes) for (const ch of PATTERNS[code]) widths.push(+ch);
  return widths;
}

export function code128Svg(text: string, width: number, height: number, color = '#000'): string {
  const widths = code128Modules(text);
  if (!widths) return '';
  const quiet = 10;
  const total = widths.reduce((a, b) => a + b, 0) + quiet * 2;
  const m = width / total;
  let x = quiet * m;
  let rects = '';
  widths.forEach((w, i) => {
    if (i % 2 === 0) rects += `<rect x="${x.toFixed(2)}" y="0" width="${(w * m).toFixed(2)}" height="${height}"/>`;
    x += w * m;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="${color}" shape-rendering="crispEdges">${rects}</svg>`;
}

/** Sanity check used by the smoke test: every symbol is 11 modules (stop = 13). */
export function code128SelfTest(): boolean {
  return PATTERNS.every((p, i) => [...p].reduce((a, b) => a + +b, 0) === (i === STOP ? 13 : 11));
}
