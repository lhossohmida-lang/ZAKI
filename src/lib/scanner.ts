// USB barcode scanners are keyboards: they press the keys a US keyboard needs for each
// character. With a French (AZERTY) or Arabic Windows layout the same physical keys type
// "&é\"'(" or Arabic letters instead of "12345". English layout works by luck.
//
// Fix: recognise a scan by its speed (a burst of keys ending with Enter, far faster than any
// human) and rebuild the intended text from the PHYSICAL keys (KeyboardEvent.code), which do
// not depend on the active layout. Normal typing (Arabic names, prices…) is never touched.

/** Fired on window when a scan happens outside a text box (detail = the barcode). */
import { isWorkerCard } from '../../shared/workerCard';

export const SCAN_EVENT = 'shoppos:scan';
/** A worker card was scanned (detail = card code). Handled globally → attendance. */
export const WORKER_CARD_EVENT = 'shoppos:worker-card';

const MIN_LEN = 4; // shortest barcode accepted
const MAX_GAP = 80; // ms: slowest gap between two scanner keystrokes
const MAX_AVG = 35; // ms: average gap — no human sustains this
/** Worker cards (EMP + 7 digits) are recognised by their SHAPE, at any speed: slow scanners too. */
const CARD_LEN = 10;
const CARD_GAP = 1500; // ms between two keys of the same card

export interface Stroke {
  key: string; // character Windows produced with the active layout
  code: string; // physical key (layout independent)
  shift: boolean;
  caps: boolean;
  t: number;
}

/** Physical key → [unshifted, shifted] character on a US keyboard. */
const US: Record<string, [string, string]> = {
  Minus: ['-', '_'],
  Equal: ['=', '+'],
  BracketLeft: ['[', '{'],
  BracketRight: [']', '}'],
  Backslash: ['\\', '|'],
  IntlBackslash: ['\\', '|'],
  Semicolon: [';', ':'],
  Quote: ["'", '"'],
  Comma: [',', '<'],
  Period: ['.', '>'],
  Slash: ['/', '?'],
  Backquote: ['`', '~'],
  Space: [' ', ' '],
  NumpadDecimal: ['.', '.'],
  NumpadAdd: ['+', '+'],
  NumpadSubtract: ['-', '-'],
  NumpadMultiply: ['*', '*'],
  NumpadDivide: ['/', '/'],
};
const SHIFTED_DIGITS = ')!@#$%^&*(';
for (let d = 0; d <= 9; d++) {
  US[`Digit${d}`] = [String(d), SHIFTED_DIGITS[d]];
  US[`Numpad${d}`] = [String(d), String(d)];
}
for (let c = 65; c <= 90; c++) {
  const ch = String.fromCharCode(c);
  US[`Key${ch}`] = [ch.toLowerCase(), ch];
}

const isAsciiDigit = (s: string) => s.length === 1 && s >= '0' && s <= '9';
const isAsciiPrintable = (s: string) => s.length === 1 && s >= ' ' && s <= '~';

/** ٠١٢ / ۰۱۲ → 012 */
function asciiDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0));
}

/** The text the scanner meant to type. */
export function decodeScan(strokes: Stroke[]): string {
  // Digit keys that did not give digits ⇒ scanner set for a US keyboard while Windows uses
  // another layout (AZERTY, Arabic AZERTY…): trust the physical keys for the whole scan.
  const mismatch = strokes.some((s) => s.code.startsWith('Digit') && !isAsciiDigit(s.key));
  return strokes
    .map((s) => {
      if (mismatch && s.code.startsWith('Digit')) return s.code.slice(5);
      if (!mismatch && isAsciiPrintable(s.key)) return s.key; // layout already right
      const m = US[s.code];
      if (!m) return asciiDigits(s.key);
      if (s.code.startsWith('Key')) return s.shift !== s.caps ? m[1] : m[0];
      return s.shift ? m[1] : m[0];
    })
    .join('');
}

export function isScanBurst(strokes: Stroke[], enterAt: number): boolean {
  if (strokes.length < MIN_LEN) return false;
  let total = 0;
  for (let i = 1; i <= strokes.length; i++) {
    const gap = (i === strokes.length ? enterAt : strokes[i].t) - strokes[i - 1].t;
    if (gap < 0 || gap > MAX_GAP) return false;
    total += gap;
  }
  return total / strokes.length <= MAX_AVG;
}

// ───────────── global keyboard guard ─────────────

type Field = HTMLInputElement | HTMLTextAreaElement;
const TEXT_TYPES = new Set(['text', 'search', 'tel', 'number', 'password', 'email', 'url']);

function asField(el: Element | null): Field | null {
  if (el instanceof HTMLTextAreaElement) return el.readOnly || el.disabled ? null : el;
  if (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type)) return el.readOnly || el.disabled ? null : el;
  return null;
}

/** Price / quantity / money boxes: a barcode never belongs there. */
const isNumeric = (f: Field) => f instanceof HTMLInputElement && (f.type === 'number' || f.inputMode === 'decimal' || f.inputMode === 'numeric');

/** Set a (React-controlled) field's value so React's onChange sees it. */
function setFieldValue(f: Field, value: string, caret: number): void {
  const proto = f instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(f, value);
  try {
    f.setSelectionRange(caret, caret);
  } catch {
    /* not supported for this input type */
  }
  f.dispatchEvent(new Event('input', { bubbles: true }));
}

interface Snapshot {
  field: Field;
  value: string;
  before: string; // text before the caret / selection when the burst started
  after: string;
}

function snapshot(f: Field): Snapshot {
  const v = f.value;
  let a = v.length;
  let b = v.length;
  try {
    a = f.selectionStart ?? v.length;
    b = f.selectionEnd ?? v.length;
  } catch {
    /* no selection API for this input type */
  }
  return { field: f, value: v, before: v.slice(0, a), after: v.slice(b) };
}

let installed = false;

/**
 * Install once at startup. Watches every keystroke (capture phase, before React):
 * - scan into a text box (search, barcode field…): the box gets the real barcode, then Enter
 *   continues to that box's own handler;
 * - scan anywhere else, or into a price/quantity box: what the scanner typed is undone, the
 *   Enter is swallowed (no button click / dialog confirm) and SCAN_EVENT is fired.
 */
export function installScannerGuard(): void {
  if (installed) return;
  installed = true;
  let strokes: Stroke[] = [];
  let snap: Snapshot | null = null;
  // last keys whatever their speed, each with the focused box as it was BEFORE that key
  let recent: { s: Stroke; before: Snapshot | null }[] = [];
  const reset = () => {
    strokes = [];
    snap = null;
  };

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || e.isComposing) return;
      if (e.key === 'Shift' || e.key === 'CapsLock') return; // scanners hold Shift for capitals
      const t = e.timeStamp;

      if (e.key === 'Enter') {
        // worker card first: wherever the focus is (box, button, list, nothing) and at any scan speed
        const tail = recent.slice(-CARD_LEN);
        recent = [];
        if (tail.length === CARD_LEN && t - tail[CARD_LEN - 1].s.t <= CARD_GAP) {
          const card = decodeScan(tail.map((x) => x.s)).toUpperCase();
          if (isWorkerCard(card)) {
            reset();
            const start = tail[0].before;
            const field = asField(document.activeElement);
            if (start && field && start.field === field) setFieldValue(field, start.value, start.before.length);
            e.preventDefault();
            e.stopImmediatePropagation();
            window.dispatchEvent(new CustomEvent<string>(WORKER_CARD_EVENT, { detail: card }));
            return;
          }
        }
        const burst = strokes;
        const s = snap;
        reset();
        if (!isScanBurst(burst, t)) return;
        const code = decodeScan(burst);
        const field = asField(document.activeElement);
        const sameField = !!field && !!s && s.field === field;
        if (isWorkerCard(code)) {
          // never typed into a box (POS search, login…): undo what the scanner typed, record attendance
          if (sameField) setFieldValue(field!, s!.value, s!.value.length);
          e.preventDefault();
          e.stopImmediatePropagation();
          window.dispatchEvent(new CustomEvent<string>(WORKER_CARD_EVENT, { detail: code.toUpperCase() }));
          return;
        }
        if (sameField && !isNumeric(field!)) {
          const value = s!.before + code + s!.after;
          if (field!.value !== value) setFieldValue(field!, value, s!.before.length + code.length);
          return;
        }
        if (sameField) setFieldValue(field!, s!.value, s!.value.length);
        e.preventDefault();
        e.stopImmediatePropagation();
        window.dispatchEvent(new CustomEvent<string>(SCAN_EVENT, { detail: code }));
        return;
      }

      if (e.ctrlKey || e.altKey || e.metaKey || (e.key.length !== 1 && !US[e.code])) {
        reset();
        recent = [];
        return;
      }
      const lastAny = recent[recent.length - 1];
      if (lastAny && t - lastAny.s.t > CARD_GAP) recent = [];
      const focused = asField(document.activeElement);
      const last = strokes[strokes.length - 1];
      if (!last || t - last.t > MAX_GAP) {
        // new burst: remember the field before the scanner starts typing into it
        const f = asField(document.activeElement);
        strokes = [];
        snap = f ? snapshot(f) : null;
      }
      const stroke = { key: e.key, code: e.code, shift: e.shiftKey, caps: e.getModifierState('CapsLock'), t };
      strokes.push(stroke);
      recent.push({ s: stroke, before: focused ? snapshot(focused) : null });
      if (recent.length > 40) recent = recent.slice(-CARD_LEN);
    },
    true,
  );
}
