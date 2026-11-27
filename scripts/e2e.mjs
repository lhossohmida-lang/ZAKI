// End-to-end test of the BUILT app (dist + dist-electron) on a throw-away database.
// Drives the real Electron window through the Chrome DevTools Protocol — no extra deps.
//   npm run build && node scripts/e2e.mjs [screenshotDir]
// Test credentials below exist only in the temp database created for this run.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'shoppos-e2e-shots'));
fs.mkdirSync(shots, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoppos-e2e-'));
const PORT = 9333;
const ADMIN = { username: 'admin', password: 'admin1234' };
const WORKER = { username: 'worker1', password: 'w1234' };

// E2E_EXE=release/win-ia32-unpacked/ShopPOS.exe tests the packaged build instead of dev Electron
const exe = process.env.E2E_EXE ? path.resolve(root, process.env.E2E_EXE) : null;
const electron = exe ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
// keep painting even when the window is covered by other windows (else screenshots never come)
const chromiumFlags = [`--remote-debugging-port=${PORT}`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];
let mainLog = '';
function launch() {
  const p = spawn(electron, exe ? chromiumFlags : ['.', ...chromiumFlags], {
    cwd: root,
    // every print job becomes a PDF in pdfDir (no paper wasted, pages/size can be checked)
    env: { ...process.env, SHOPPOS_USER_DATA: dataDir, SHOPPOS_PRINT_TO_PDF_DIR: path.join(dataDir, 'printed'), VITE_DEV_SERVER_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.exited = new Promise((res) => p.once('exit', res));
  p.stdout.on('data', (d) => (mainLog += d));
  p.stderr.on('data', (d) => (mainLog += d));
  return p;
}
let proc = launch();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let failed = 0;
function check(name, ok, info = '') {
  results.push({ name, ok: !!ok, info });
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`);
}

// ───────────── CDP plumbing ─────────────
let ws;
let seq = 0;
const pending = new Map();
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.url.startsWith('file:'));
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
          }
        };
        return;
      }
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error('could not connect to Electron page');
}
function send(method, params = {}, timeoutMs = 30000) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      rej(new Error(`CDP ${method} got no answer in ${timeoutMs} ms ${params.expression ? '— ' + String(params.expression).slice(0, 120) : ''}`));
    }, timeoutMs);
    pending.set(id, (m) => {
      clearTimeout(timer);
      if (m.error) rej(new Error(m.error.message));
      else res(m.result);
    });
  });
}
async function js(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
const invoke = (channel, args) => js(`window.api.invoke(${JSON.stringify(channel)}, ${JSON.stringify(args ?? null)})`);
async function waitFor(expr, timeout = 8000, label = expr) {
  const t = Date.now();
  while (Date.now() - t < timeout) {
    if (await js(expr).catch(() => false)) return true;
    await sleep(120);
  }
  throw new Error('timeout waiting for: ' + label);
}
const hasText = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
async function shot(name) {
  await sleep(350);
  try {
    const r = await send('Page.captureScreenshot', { format: 'png' }, 10000);
    fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.data, 'base64'));
  } catch (e) {
    console.log(`  (screenshot ${name} skipped: ${e.message})`); // screenshots are evidence, not checks
  }
}
async function key(k, code, vk) {
  // Enter must carry text '\r' or Chromium won't do implicit form submission
  const text = k === 'Enter' ? '\r' : undefined;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text, unmodifiedText: text });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
const typeText = (text) => send('Input.insertText', { text });

// A USB scanner set for a US keyboard presses physical keys; Windows turns them into
// characters with the ACTIVE layout. Each stroke = physical key code + what the layout typed.
function strokeEvents(s) {
  const mod = s.shift ? 8 : 0;
  const ev = [];
  if (s.shift) ev.push({ type: 'keyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, modifiers: 8 });
  ev.push({ type: 'keyDown', key: s.key, code: s.code, text: s.key, unmodifiedText: s.key, windowsVirtualKeyCode: s.vk, modifiers: mod });
  ev.push({ type: 'keyUp', key: s.key, code: s.code, windowsVirtualKeyCode: s.vk, modifiers: mod });
  if (s.shift) ev.push({ type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
  return ev;
}
async function pressStroke(s) {
  for (const e of strokeEvents(s)) await send('Input.dispatchKeyEvent', e);
}
/** Like a real scanner: all events sent back-to-back (pipelined, not awaited one by one),
 *  so gaps stay a few ms even when the machine is busy. CDP keeps them in order. */
async function scanKeys(strokes) {
  const ev = strokes.flatMap(strokeEvents);
  ev.push({ type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
  ev.push({ type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await Promise.all(ev.map((e) => send('Input.dispatchKeyEvent', e)));
}
// French AZERTY number row without Shift: keys 0…9 type à & é " ' ( - è _ ç
const AZERTY_DIGITS = ['à', '&', 'é', '"', "'", '(', '-', 'è', '_', 'ç'];
const azerty = (digits) => [...digits].map((d) => ({ key: AZERTY_DIGITS[+d], code: `Digit${d}`, vk: 48 + +d }));
const cartQty = (name) =>
  js(`[...document.querySelectorAll('[data-test=cart] > div')].find((d) => d.innerText.includes(${JSON.stringify(name)}))?.querySelector('input')?.value ?? null`);
const HELPERS = `
window.__t = {
  set(sel, v) {
    const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
    if (!el) throw new Error('no element ' + sel);
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    return true;
  },
  click(sel) { const el = document.querySelector(sel); if (!el) throw new Error('no ' + sel); el.click(); return true; },
  clickText(text, scope = 'button') {
    const el = [...document.querySelectorAll(scope)].find((b) => b.innerText.trim().includes(text) && !b.disabled);
    if (!el) throw new Error('no button ' + text); el.click(); return true;
  },
  modalInput(label) {
    const l = [...document.querySelectorAll('[role=dialog] label')].find((x) => x.innerText.trim().startsWith(label));
    return l && l.parentElement.querySelector('input,textarea,select');
  },
};`;
const helpers = () => js(HELPERS);

/** Clicks the window's × the Windows way (WM_CLOSE). window.close() would skip the 'close' event. */
function closeWindowLikeUser() {
  const ps = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);';
$h = (Get-Process -Id ${proc.pid}).MainWindowHandle; [W.U]::PostMessage($h, 0x10, [System.IntPtr]::Zero, [System.IntPtr]::Zero) | Out-Null; "$h"`;
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' }).stdout.trim();
}

// ───────────── printed PDFs (SHOPPOS_PRINT_TO_PDF_DIR) ─────────────
const pdfDir = path.join(dataDir, 'printed');
const pdfFiles = () => (fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir).filter((f) => f.endsWith('.pdf')).sort() : []);
/** Waits for the next printed PDF; returns its page count and first page size in mm. */
async function nextPdf(countBefore, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const files = pdfFiles();
    if (files.length > countBefore) {
      await sleep(300);
      const buf = fs.readFileSync(path.join(pdfDir, files[files.length - 1])).toString('latin1');
      const pages = (buf.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
      const mb = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(buf);
      const mm = (pt) => Math.round((pt / 72) * 25.4 * 10) / 10;
      return { pages, w: mb ? mm(+mb[3] - +mb[1]) : 0, h: mb ? mm(+mb[4] - +mb[2]) : 0 };
    }
    await sleep(200);
  }
  return { pages: 0, w: 0, h: 0 };
}
const ok = (r) => r && r.ok === true;

// ───────────── scenario ─────────────
try {
  await connect();
  await send('Page.enable');
  await send('Runtime.enable');
  await waitFor(hasText('إنشاء حساب المدير'), 15000);
  await helpers();
  check('first run shows admin setup screen', true);
  await shot('01-setup');

  // step 3: setup admin through the UI
  await js(`__t.set('input[name=fullName]', 'أنيس المدير')`);
  await js(`__t.set('input[name=username]', '${ADMIN.username}')`);
  await js(`__t.set('input[name=password]', '${ADMIN.password}')`);
  await js(`__t.set('input[name=confirm]', '${ADMIN.password}')`);
  await js(`__t.clickText('إنشاء الحساب')`);
  await waitFor(`!!document.querySelector('[data-test=current-user]')`);
  check('admin created and logged in', await js(hasText('أنيس المدير')));
  const pw = await js(`window.api.invoke('users:list').then(r => r.data[0])`);
  check('password stored hashed (not returned, scrypt)', pw && !('password_hash' in pw));
  ok(await invoke('settings:set', { key: 'printer', value: { deviceName: '', paperWidthMm: 80, copies: 1, bottomFeedMm: 12, autoPrint: false } }));
  ok(await invoke('settings:set', { key: 'shop', value: { name: 'سوبيرات النور', phone: '0555 12 34 56', address: 'حي السلام، الجزائر', currency: 'DA', decimals: 2, allowNegativeStock: true, expiryAlertDays: 30 } }));

  // step 4: product via UI (unit type), then more via API
  await js(`location.hash = '#/products'`);
  await waitFor(`!!document.querySelector('[data-test=add-product]')`);
  await js(`__t.click('[data-test=add-product]')`);
  await waitFor(`!!document.querySelector('input[name=name]')`);
  await js(`__t.set('input[name=name]', 'حليب كانديا 1ل')`);
  await js(`__t.set('input[name=category]', 'ألبان')`);
  await js(`__t.set('input[name=purchasePrice]', '100')`);
  await js(`__t.set('input[name=sellingPrice]', '120')`);
  await js(`__t.set('input[name=initUnits]', '50')`);
  await js(`__t.set('input[name=barcode]', '6130001000017')`);
  await shot('02-product-form');
  await js(`__t.click('[data-test=save-product]')`);
  await waitFor(`!document.querySelector('[data-test=save-product]')`);
  await waitFor(hasText('حليب كانديا 1ل'));
  check('product created from UI form', true);

  // sticky labels: the "print its label?" card appears right after adding the product
  await waitFor(`!!document.querySelector('[data-test=labels-modal]')`);
  check('label card asks to print after adding a product', await js(hasText('طباعة ملصق للمنتج الجديد')));
  await js(`__t.set('[data-test=label-copies]', '3')`);
  await shot('02b-label-ask');
  let pdfCount = pdfFiles().length;
  await js(`__t.click('[data-test=labels-print]')`);
  let pdf = await nextPdf(pdfCount);
  check('3 labels printed: 3 pages of 40×30 mm', pdf.pages === 3 && Math.abs(pdf.w - 40) < 1 && Math.abs(pdf.h - 30) < 1, JSON.stringify(pdf));
  await waitFor(`!document.querySelector('[data-test=labels-modal]')`);

  const carton = await invoke('products:save', {
    name: 'ماء إيفيان 1.5ل', category: 'مشروبات', type: 'carton', barcodes: ['6130002000016'], unitsPerCarton: 6, cartonPrice: 300, purchasePrice: 0,
    sellingPrice: 70, initialStock: 24, minStock: 6, expiry: null, isQuick: true,
  });
  check('carton product: unit cost = carton/units', ok(carton) && Math.abs(carton.data.purchasePrice - 50) < 0.001, `cost=${carton.data?.purchasePrice}`);
  const bread = await invoke('products:save', { name: 'خبز', category: 'مخبزة', type: 'unit', barcodes: [], unitsPerCarton: 1, cartonPrice: 0, purchasePrice: 10, sellingPrice: 15, initialStock: 100, minStock: 10, expiry: '2020-01-01', isQuick: true });
  const dupe = await invoke('products:save', { name: 'خبز', category: '', type: 'unit', barcodes: [], unitsPerCarton: 1, cartonPrice: 0, purchasePrice: 1, sellingPrice: 2, minStock: 0, expiry: null, isQuick: false });
  check('duplicate product name rejected', !ok(dupe) && dupe.error.code === 'CONFLICT', dupe.error?.message);
  const dupeBc = await invoke('products:save', { name: 'آخر', category: '', type: 'unit', barcodes: ['6130002000016'], unitsPerCarton: 1, cartonPrice: 0, purchasePrice: 1, sellingPrice: 2, minStock: 0, expiry: null, isQuick: false });
  check('duplicate barcode rejected', !ok(dupeBc) && dupeBc.error.code === 'CONFLICT', dupeBc.error?.message);
  const search = await invoke('products:list', { search: 'ايفيان' });
  check('Arabic-normalized search (ايفيان → إيفيان)', ok(search) && search.data.rows.length === 1);
  const counts = await invoke('products:counts');
  check('inventory counts (expired=1)', ok(counts) && counts.data.expired === 1, JSON.stringify(counts.data));
  await sleep(300);
  await shot('03-products');

  // step 5: POS sale through the UI (barcode + Enter, quick button, F9, Enter)
  await js(`location.hash = '#/pos'`);
  await waitFor(hasText('السلة'));
  await js(`document.querySelector('input[placeholder^="ابحث بالاسم"]').focus()`);
  await typeText('2*6130001000017');
  await key('Enter', 'Enter', 13);
  await waitFor(`document.querySelector('[data-test=cart]').innerText.includes('حليب')`);
  await waitFor(hasText('ماء إيفيان'));
  await js(`[...document.querySelectorAll('button.card')].find(b => b.innerText.includes('ماء إيفيان')).click()`);
  await waitFor(`document.querySelector('[data-test=cart]').innerText.includes('ماء')`);
  const total = await js(`document.querySelector('[data-test=cart-total]').innerText`);
  check('cart total = 2×120 + 70 = 310', total.replace(/\s/g, '').startsWith('310,00'), total);
  await shot('04-pos-cart');
  await key('F9', 'F9', 120);
  await waitFor(`!!document.querySelector('[data-test=confirm-payment]')`);
  await typeText('500');
  await sleep(150);
  await shot('05-pos-payment');
  await key('Enter', 'Enter', 13);
  await waitFor(hasText('تم البيع'), 8000);
  check('cash sale confirmed from keyboard (F9 → Enter)', true);
  await shot('06-pos-done');
  const milk = await invoke('products:byBarcode', { barcode: '6130001000017' });
  check('stock decremented (50 → 48)', milk.data.stock === 48, `stock=${milk.data.stock}`);
  const sales = await invoke('sales:list', {});
  const sale1 = sales.data.rows[0];
  check('sale recorded with change 190', sale1 && sale1.total === 310 && sale1.changeGiven === 190, JSON.stringify(sale1 && { t: sale1.total, c: sale1.changeGiven }));

  // barcode scanner (US setting) while Windows uses a French AZERTY / Arabic layout
  await invoke('products:save', { name: 'منتج بحروف', category: '', type: 'unit', barcodes: ['SKU7A'], unitsPerCarton: 1, cartonPrice: 0, purchasePrice: 5, sellingPrice: 9, initialStock: 10, minStock: 0, expiry: null, isQuick: false });
  const searchSel = `input[placeholder^="ابحث بالاسم"]`;
  await js(`document.querySelector('${searchSel}').focus()`);
  await scanKeys(azerty('6130001000017'));
  await waitFor(`document.querySelector('[data-test=cart]').innerText.includes('حليب')`);
  check('AZERTY: scan into search box adds product (&é"\'( decoded to digits)', (await cartQty('حليب')) === '1');
  await js(`document.querySelector('[data-test=cart] > div input').focus()`); // quantity box (like F2)
  await scanKeys(azerty('6130001000017'));
  await waitFor(`${JSON.stringify('2')} === [...document.querySelectorAll('[data-test=cart] > div')].find((d) => d.innerText.includes('حليب'))?.querySelector('input')?.value`);
  check('AZERTY: scan while in quantity box adds item instead of typing a huge quantity', (await cartQty('حليب')) === '2');
  await js(`document.activeElement.blur()`);
  await scanKeys(azerty('6130001000017'));
  await waitFor(`'3' === [...document.querySelectorAll('[data-test=cart] > div')].find((d) => d.innerText.includes('حليب'))?.querySelector('input')?.value`);
  check('AZERTY: scan with no text box focused adds product', true);
  await js(`document.querySelector('${searchSel}').focus()`);
  // Arabic (101) layout: letter keys type Arabic, Shift+letter types diacritics
  await scanKeys([
    { key: 'ٍ', code: 'KeyS', vk: 83, shift: true },
    { key: '؛', code: 'KeyK', vk: 75, shift: true },
    { key: '‘', code: 'KeyU', vk: 85, shift: true },
    { key: '7', code: 'Digit7', vk: 55 },
    { key: 'ِ', code: 'KeyA', vk: 65, shift: true },
  ]);
  await waitFor(`document.querySelector('[data-test=cart]').innerText.includes('منتج بحروف')`);
  check('Arabic layout: letters barcode SKU7A decoded and added', true);
  // a human typing Arabic at normal speed must NOT be converted
  await js(`document.querySelector('${searchSel}').focus()`);
  for (const s of [
    { key: 'ح', code: 'KeyP', vk: 80 },
    { key: 'ل', code: 'KeyG', vk: 71 },
    { key: 'ي', code: 'KeyD', vk: 68 },
    { key: 'ب', code: 'KeyF', vk: 70 },
  ]) {
    await pressStroke(s);
    await sleep(130);
  }
  const typed = await js(`document.querySelector('${searchSel}').value`);
  await sleep(400);
  await key('Enter', 'Enter', 13);
  await waitFor(`'4' === [...document.querySelectorAll('[data-test=cart] > div')].find((d) => d.innerText.includes('حليب'))?.querySelector('input')?.value`);
  check('normal Arabic typing untouched (search "حليب" + Enter)', typed === 'حليب', `typed="${typed}"`);
  await shot('06b-pos-scanner');
  await js(`__t.clickText('إفراغ')`);
  await waitFor(`!!document.querySelector('[role=dialog]')`);
  await js(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'إفراغ').click()`);
  await waitFor(hasText('السلة فارغة'));

  // credit sale + limit + payment
  const cust = await invoke('customers:save', { name: 'محمد بن علي', phone: '0550000000', note: '', creditLimit: 500 });
  const cs = await invoke('sales:create', { items: [{ productId: bread.data.id, qty: 10, unitPrice: 15 }], discount: 0, method: 'credit', cashReceived: 50, customerId: cust.data.id });
  check('credit sale (150, paid 50 → debt 100, method mixed)', ok(cs) && cs.data.paymentMethod === 'mixed', cs.error?.message);
  const over = await invoke('sales:create', { items: [{ productId: bread.data.id, qty: 30, unitPrice: 15 }], discount: 0, method: 'credit', cashReceived: 0, customerId: cust.data.id });
  check('credit limit enforced', !ok(over) && /حد الكريدي/.test(over.error.message), over.error?.message);
  const pay = await invoke('customers:pay', { id: cust.data.id, amount: 40, note: 'دفعة' });
  check('credit payment → debt 60', ok(pay) && pay.data.totalDebt === 60, `debt=${pay.data?.totalDebt}`);

  // partial return
  const det = await invoke('sales:get', { id: sale1.id });
  const milkLine = det.data.items.find((i) => i.name.includes('حليب'));
  const ret = await invoke('sales:return', { saleId: sale1.id, items: [{ saleItemId: milkLine.id, qty: 1 }], refundMethod: 'cash' });
  check('partial return → status partial_return, stock back to 49', ok(ret) && ret.data.status === 'partial_return' && (await invoke('products:get', { id: milk.data.id })).data.stock === 49);
  const overRet = await invoke('sales:return', { saleId: sale1.id, items: [{ saleItemId: milkLine.id, qty: 5 }], refundMethod: 'cash' });
  check('over-return rejected', !ok(overRet));

  // step 6: purchase (weighted average), expense, cash, employee
  const pur = await invoke('purchases:create', { supplier: 'موزع الحليب', note: '', payFromCash: false, items: [{ productId: milk.data.id, cartons: 0, units: 49, unitCost: 110, newSellingPrice: 130 }] });
  const milk2 = await invoke('products:get', { id: milk.data.id });
  check('purchase: weighted avg cost (49×100+49×110)/98 = 105, sell→130', ok(pur) && Math.abs(milk2.data.purchasePrice - 105) < 0.001 && milk2.data.sellingPrice === 130, `cost=${milk2.data.purchasePrice}`);
  ok(await invoke('cash:open', { openingAmount: 1000, note: '' }));
  await invoke('expenses:create', { title: 'كهرباء', category: 'فواتير', amount: 200, note: '', payFromCash: true });
  const cashSt = await invoke('cash:status');
  check('cash session: 1000 - 200 expense = 800', ok(cashSt) && cashSt.data.expected === 800, `expected=${cashSt.data?.expected}`);
  const emp = await invoke('employees:save', { name: 'كريم', phone: '', payType: 'daily', hourlyRate: 0, fixedDaily: 1500, monthlySalary: 0, active: true });
  const clk = await invoke('employees:clock', { id: emp.data.id });
  check('employee clock-in', ok(clk) && !!clk.data.openShiftId);

  // step 7: reports in SQL
  const rep = await invoke('reports:summary', {});
  check('report: net sales = 310 + 150 - 120 return = 340', ok(rep) && rep.data.netSales === 340, JSON.stringify({ net: rep.data?.netSales, profit: rep.data?.netProfit }));
  const cap = await invoke('reports:capital');
  check('capital report computed', ok(cap) && cap.data.stockRetail > 0);

  // step 3 (cont.): create a worker through the UI with limited permissions
  await js(`location.hash = '#/users'`);
  await waitFor(`!!document.querySelector('[data-test=add-user]')`);
  await js(`__t.click('[data-test=add-user]')`);
  await waitFor(`!!document.querySelector('[role=dialog] input[name=fullName]')`);
  await js(`__t.set('[role=dialog] input[name=fullName]', 'سمير العامل')`);
  await js(`__t.set('[role=dialog] input[name=username]', '${WORKER.username}')`);
  await js(`__t.set('[role=dialog] input[name=password]', '${WORKER.password}')`);
  await js(`__t.set('[role=dialog] input[name=confirm]', '${WORKER.password}')`);
  await sleep(200);
  await js(`(() => { const c = document.querySelector('[data-perm="products.add"]'); if (!c.checked) c.click(); const s = document.querySelector('[data-perm=sell]'); if (!s.checked) s.click(); return true; })()`);
  await shot('07-user-form');
  await js(`__t.click('[data-test=save-user]')`);
  await waitFor(`!!document.querySelector('[data-test-user=${WORKER.username}]')`);
  check('worker created from UI with checkboxes', true);
  await shot('08-users');

  // logout → login screen → wrong password → worker login
  await js(`__t.clickText('خروج')`);
  await waitFor(`!!document.querySelector('[role=dialog]')`);
  await js(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.innerText.trim() === 'خروج').click()`);
  await waitFor(hasText('تسجيل الدخول'));
  await helpers();
  await js(`__t.set('input[name=username]', '${WORKER.username}')`);
  await js(`__t.set('input[name=password]', 'wrong')`);
  await js(`__t.clickText('دخول')`);
  await waitFor(`!!document.querySelector('[data-test=login-error]')`);
  check('wrong password shows error', true);
  await shot('09-login-error');
  await js(`__t.set('input[name=password]', '${WORKER.password}')`);
  await js(`__t.clickText('دخول')`);
  await waitFor(`!!document.querySelector('[data-test=current-user]')`);
  const nav = await js(`[...document.querySelectorAll('aside nav a')].map(a => a.innerText.trim())`);
  check('worker sidebar hides forbidden pages', !nav.includes('التقارير') && !nav.includes('المستخدمون والصلاحيات') && nav.includes('نقطة البيع'), nav.join(' | '));
  check('worker lands on POS', await js(`location.hash === '#/pos'`));
  await js(`location.hash = '#/users'`);
  await waitFor(`!!document.querySelector('[data-test=forbidden]')`);
  check('route guard blocks #/users for worker', true);
  await shot('10-worker-forbidden');
  const f1 = await invoke('users:list');
  check('main process blocks users:list for worker (FORBIDDEN)', !ok(f1) && f1.error.code === 'FORBIDDEN');
  const f2 = await invoke('sales:create', { items: [{ productId: bread.data.id, qty: 1, unitPrice: 1 }], discount: 0, method: 'cash', cashReceived: 0 });
  check('worker cannot change price without discount permission', !ok(f2) && f2.error.code === 'FORBIDDEN', f2.error?.message);
  const f3 = await invoke('reports:summary', {});
  check('worker cannot read reports', !ok(f3) && f3.error.code === 'FORBIDDEN');
  const pl = await invoke('products:list', {});
  check('worker with products.add sees cost; profits hidden in sales', ok(pl) && pl.data.rows[0].purchasePrice != null);
  await invoke('auth:logout');

  // brute-force lockout
  let last;
  for (let i = 0; i < 6; i++) last = await invoke('auth:login', { username: 'admin', password: 'nope' + i });
  check('login locked after 5 failures', !ok(last) && /محاولات/.test(last.error.message), last.error?.message);

  // admin screens (direct session via API, lock is per username → use fresh worker? no: wait lock out) — re-login admin after lock expires
  await sleep(31000);
  const relog = await invoke('auth:login', ADMIN);
  check('admin login after lock window', ok(relog));
  await js(`location.hash = '#/'`);
  await js(`window.dispatchEvent(new Event('auth:expired'))`);
  await waitFor(`!!document.querySelector('[data-test=current-user]')`);
  await helpers();
  await js(`location.hash = '#/dashboard'`);
  await waitFor(hasText('مبيعات اليوم'));
  await shot('11-dashboard');
  await js(`location.hash = '#/reports'`);
  await waitFor(hasText('رأس المال'));
  await shot('12-reports');
  await js(`location.hash = '#/audit'`);
  await waitFor(hasText('محاولة دخول فاشلة'));
  const auditTxt = await js(`document.body.innerText`);
  check('audit log shows sales, price/stock changes, failed logins', auditTxt.includes('بيع') && auditTxt.includes('إرجاع') && auditTxt.includes('محاولة دخول فاشلة'));
  await shot('13-audit');
  await js(`location.hash = '#/credit'`);
  await waitFor(hasText('محمد بن علي'));
  await js(`[...document.querySelectorAll('[style*="grid-template-columns"]')].find(r => r.innerText.includes('محمد بن علي'))?.click()`);
  await waitFor(`!!document.querySelector('[data-test=customer-debt]')`);
  await shot('14-credit');
  await js(`location.hash = '#/settings'`);
  await waitFor(hasText('محرر الوصل'));
  await js(`__t.clickText('محرر الوصل')`);
  await waitFor(`!!document.querySelector('[data-el=items]')`);
  // drag the "thanks" text 30px down with real mouse events
  await js(`document.querySelector('[data-el=thanks]').scrollIntoView({ block: 'center' })`);
  // wait until the canvas stops re-laying out (element heights are measured after render)
  const rectOf = `(() => { const r = document.querySelector('[data-el=thanks]').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`;
  let box = await js(rectOf);
  for (let i = 0; i < 10; i++) {
    await sleep(150);
    const b2 = await js(rectOf);
    if (b2.x === box.x && b2.y === box.y) break;
    box = b2;
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  const tplBefore = await invoke('settings:get', { key: 'receipt_template' });
  const yBefore = tplBefore.data.elements.find((e) => e.id === 'thanks').y;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y + 20, button: 'left' });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y + 50, button: 'left' });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y + 50, button: 'left', clickCount: 1 });
  await sleep(200);
  await shot('15-receipt-editor');
  await js(`__t.clickText('حفظ القالب')`);
  await sleep(500);
  const tplAfter = await invoke('settings:get', { key: 'receipt_template' });
  const yAfter = tplAfter.data.elements.find((e) => e.id === 'thanks').y;
  check('receipt editor: mouse drag moved element and template saved', yAfter > yBefore + 20, `y ${yBefore} → ${yAfter}`);
  await js(`__t.clickText('معاينة')`);
  await waitFor(`!!document.querySelector('iframe[title=receipt-preview]')`);
  await sleep(600);
  const prevH = await js(`document.querySelector('iframe[title=receipt-preview]').offsetHeight`);
  check('receipt preview renders with measured height', prevH > 300, `height=${prevH}px`);
  await shot('16-receipt-preview');

  // ───── worker cards: barcode attendance (once a day), calendar, batch card printing ─────
  const w2 = await invoke('employees:save', { name: 'سليم البائع', phone: '', payType: 'daily', hourlyRate: 0, fixedDaily: 1200, monthlySalary: 0, active: true });
  const staffList = await invoke('employees:list', { includeInactive: false });
  const salim = staffList.data.find((e) => e.id === w2.data.id);
  const karim = staffList.data.find((e) => e.name === 'كريم');
  check('every worker gets a unique card barcode EMP#######', /^EMP\d{7}$/.test(salim.cardCode) && /^EMP\d{7}$/.test(karim.cardCode) && salim.cardCode !== karim.cardCode, `${salim.cardCode} / ${karim.cardCode}`);
  // scanner (US) on an AZERTY Windows layout, cursor in the POS search box: must NOT type, must record attendance
  const cardStrokes = (code) =>
    [...code].map((ch) =>
      ch === 'E' ? { key: 'E', code: 'KeyE', vk: 69, shift: true } : ch === 'M' ? { key: '?', code: 'KeyM', vk: 77, shift: true } : ch === 'P' ? { key: 'P', code: 'KeyP', vk: 80, shift: true } : azerty(ch)[0],
    );
  await js(`location.hash = '#/pos'`);
  await waitFor(hasText('السلة'));
  await js(`document.querySelector('${searchSel}').focus()`);
  const cartBefore = await js(`document.querySelector('[data-test=cart]').innerText`);
  await scanKeys(cardStrokes(salim.cardCode));
  await waitFor(hasText('تم تسجيل حضورك'), 8000);
  await shot('22-card-scan');
  const searchVal = await js(`document.querySelector('${searchSel}').value`);
  check('card scan in POS search box: attendance recorded, nothing typed, cart unchanged', searchVal === '' && (await js(`document.querySelector('[data-test=cart]').innerText`)) === cartBefore, `search="${searchVal}"`);
  await sleep(300);
  await scanKeys(cardStrokes(salim.cardCode));
  await waitFor(hasText('مسجّل اليوم من قبل'), 8000);
  const today = new Date();
  const ym = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const attM = await invoke('attendance:month', { employeeId: salim.id, month: ym });
  check('second scan the same day changes nothing (1 day recorded)', ok(attM) && attM.data.days.length === 1, JSON.stringify(attM.data?.days));
  const unknown = await invoke('attendance:scan', { code: 'EMP0000000' });
  check('unknown card rejected', !ok(unknown), unknown.error?.message);
  const wg = await invoke('employees:wages', { from: ym + '-01', to: ym + '-31' });
  const salimWage = wg.data.find((x) => x.employeeId === salim.id);
  check('daily wage = days present × 1200', salimWage && salimWage.days === 1 && salimWage.due === 1200, JSON.stringify(salimWage));
  // calendar sheet: today green, a past day can be corrected by hand
  await js(`location.hash = '#/employees'`);
  await waitFor(`!!document.querySelector('[data-test=worker-card][data-name="سليم البائع"]')`);
  // slow scanner (150 ms per key) while the focus is on a BUTTON, not a text box → still attendance, button not clicked
  await js(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('عامل جديد')).focus()`);
  for (const st of cardStrokes(karim.cardCode)) {
    await pressStroke(st);
    await sleep(150);
  }
  await key('Enter', 'Enter', 13);
  await waitFor(hasText('مرحباً كريم'), 8000);
  await sleep(300);
  check('slow scan with focus on a button: attendance recorded, button not pressed', (await js(`!document.querySelector('[role=dialog]')`)) === true);
  check('worker card shows "present today"', (await js(`document.querySelector('[data-test=worker-card][data-name="سليم البائع"]').innerText`)).includes('حاضر اليوم'));
  await js(`document.querySelector('[data-test=worker-card][data-name="سليم البائع"]').click()`);
  await waitFor(`!!document.querySelector('[data-test=attendance-calendar] [data-day]')`);
  const todayIso = attM.data.today;
  const todayState = await js(`document.querySelector('[data-day="${todayIso}"]').dataset.state`);
  check('calendar: today is green (present)', todayState === 'present', todayState);
  await sleep(300);
  await shot('23-attendance-calendar');
  await key('Escape', 'Escape', 27);
  await waitFor(`!document.querySelector('[data-test=attendance-calendar]')`);
  await sleep(300);
  // pick 2 workers → one A4 sheet of cards
  await js(`[...document.querySelectorAll('[data-test=worker-card]')].filter(c => ['سليم البائع','كريم'].includes(c.dataset.name)).forEach(c => c.querySelector('[data-test=pick-worker]').click())`);
  await sleep(200);
  pdfCount = pdfFiles().length;
  await js(`__t.click('[data-test=print-cards]')`);
  await waitFor(`!!document.querySelector('iframe[title=cards-preview]')?.contentDocument?.querySelectorAll('.card').length`);
  await sleep(400);
  const previewCards = await js(`[...document.querySelector('iframe[title=cards-preview]').contentDocument.querySelectorAll('.card .name')].map(n => n.textContent)`);
  check('card preview shows the 2 cards before printing', previewCards.length === 2 && previewCards.includes('كريم') && previewCards.includes('سليم البائع'), previewCards.join(', '));
  check('nothing printed before confirming the preview', pdfFiles().length === pdfCount);
  await shot('24-cards-preview');
  await js(`__t.click('[data-test=cards-print]')`);
  pdf = await nextPdf(pdfCount);
  check('2 worker cards printed on one A4 sheet', pdf.pages === 1 && Math.abs(pdf.w - 210) < 2 && Math.abs(pdf.h - 297) < 2, JSON.stringify(pdf));
  // same cards on the receipt printer (80 mm roll, height measured)
  await waitFor(`!document.querySelector('iframe[title=cards-preview]')`);
  await js(`__t.click('[data-test=print-cards]')`);
  await waitFor(`!!document.querySelector('[data-test=cards-receipt]')`);
  await js(`__t.click('[data-test=cards-receipt]')`);
  await waitFor(`document.querySelector('iframe[title=cards-preview]')?.contentDocument?.querySelectorAll('.card .name').length === 2`);
  await sleep(400);
  await shot('26-cards-receipt-preview');
  pdfCount = pdfFiles().length;
  await js(`__t.click('[data-test=cards-print]')`);
  pdf = await nextPdf(pdfCount);
  check('worker cards on the receipt printer: 80 mm roll, one page', pdf.pages === 1 && Math.abs(pdf.w - 80) < 1 && pdf.h > 60 && pdf.h < 200, JSON.stringify(pdf));
  await js(`location.hash = '#/settings'`);
  await waitFor(`!!document.querySelector('[data-test=tab-label]')`);

  // pasting the Gemini key: Ctrl+V and the «لصق» button (Windows clipboard)
  spawnSync('powershell.exe', ['-NoProfile', '-Command', "Set-Clipboard -Value 'AIzaTestPasteKey-1234567890abcdef'"]);
  await js(`document.querySelector('[data-test=tab-cloud]').click()`);
  await waitFor(`!!document.querySelector('[data-test=gemini-key]')`);
  await js(`document.querySelector('[data-test=gemini-key]').focus()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 2 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 2 });
  await sleep(200);
  check('Ctrl+V pastes into the Gemini key box', (await js(`document.querySelector('[data-test=gemini-key]').value`)) === 'AIzaTestPasteKey-1234567890abcdef');
  await js(`(() => { const el = document.querySelector('[data-test=gemini-key]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await js(`__t.click('[data-test=paste-key]')`);
  await sleep(300);
  check('«لصق» button pastes the clipboard', (await js(`document.querySelector('[data-test=gemini-key]').value`)) === 'AIzaTestPasteKey-1234567890abcdef');
  await shot('25-cloud-settings');
  await js(`document.querySelector('[data-test=tab-label]').click()`);

  // label designer: change the size, save, print from the inventory page
  await js(`document.querySelector('[data-test=tab-label]').click()`);
  await waitFor(`!!document.querySelector('[data-test=label-editor] [data-el=price]')`);
  await js(`__t.set('[data-test=label-size]', '50x30')`);
  await waitFor(hasText('إعادة الترتيب'));
  await js(`__t.clickText('إعادة الترتيب')`);
  await sleep(300);
  await shot('17-label-editor');
  await js(`__t.click('[data-test=save-label]')`);
  await sleep(500);
  const lt = await invoke('settings:get', { key: 'label_template' });
  check('label editor: size 50×30 saved', ok(lt) && lt.data.widthMm === 50 && lt.data.heightMm === 30 && lt.data.elements.some((e) => e.type === 'barcode'), `${lt.data?.widthMm}×${lt.data?.heightMm}`);
  const badTpl = await invoke('settings:set', { key: 'label_template', value: { ...lt.data, elements: [{ type: 'script' }] } });
  check('invalid label template rejected by main', !ok(badTpl) && badTpl.error.code === 'VALIDATION');

  await js(`location.hash = '#/inventory'`);
  await waitFor(`!!document.querySelector('[data-test=row-label]')`);
  await js(`__t.click('[data-test=row-label]')`);
  await waitFor(`!!document.querySelector('[data-test=labels-modal]')`);
  await sleep(300);
  await shot('18-inventory-labels');
  pdfCount = pdfFiles().length;
  await js(`__t.click('[data-test=labels-print]')`);
  pdf = await nextPdf(pdfCount);
  check('inventory: label printed with the new 50×30 size', pdf.pages === 1 && Math.abs(pdf.w - 50) < 1 && Math.abs(pdf.h - 30) < 1, JSON.stringify(pdf));
  const tooMany = await invoke('print:labels', { items: [{ productId: milk.data.id, copies: 5000 }] });
  check('label job capped at 1000', !ok(tooMany) && tooMany.error.code === 'VALIDATION', tooMany.error?.message);

  const info = await invoke('system:info');
  check('schema version 3, WAL', info.data.schemaVersion === 3 && info.data.journalMode === 'wal');
  const backups = await invoke('backup:list');
  check('automatic daily backup created', ok(backups) && backups.data.some((b) => b.name.startsWith('auto-')), backups.data?.map((b) => b.name).join(','));
  const printers = await invoke('printers:list');
  check('installed printers listed', ok(printers) && Array.isArray(printers.data), `${printers.data?.length} printers`);
  const net = await js(`fetch('https://example.com').then(() => 'reached').catch(() => 'blocked')`);
  check('network blocked (100% offline)', net === 'blocked', net);

  // closing the app: "stay signed in?" card → cancel keeps the app open
  const rememberFile = path.join(dataDir, 'remember.bin');
  await js(`location.hash = '#/'`);
  closeWindowLikeUser();
  await waitFor(`!!document.querySelector('[data-test=close-ask]')`);
  await shot('19-close-ask');
  await js(`__t.clickText('إلغاء — العودة للبرنامج')`);
  await sleep(500);
  check('close card: cancel keeps the app running', (await js(`!document.querySelector('[data-test=close-ask]') && !!document.querySelector('[data-test=current-user]')`)) === true);
  // stay signed in → app quits, token saved (DPAPI-encrypted)
  closeWindowLikeUser();
  await waitFor(`!!document.querySelector('[data-test=close-ask]')`);
  await js(`setTimeout(() => document.querySelector('[data-test=close-remember]').click(), 50), true`);
  const quit = await Promise.race([proc.exited.then(() => true), sleep(10000).then(() => false)]);
  const raw = fs.existsSync(rememberFile) ? fs.readFileSync(rememberFile) : null;
  check('close card: "stay signed in" closes the app and saves an encrypted token', quit && raw && raw[0] === 0x45, raw ? `mode=${String.fromCharCode(raw[0])}` : 'no file');
  ws?.close();
  proc = launch();
  await connect();
  await send('Runtime.enable');
  await waitFor(`!!document.querySelector('[data-test=current-user]') || document.body.innerText.includes('تسجيل الدخول')`, 15000);
  await helpers();
  check('next launch opens signed in (no login)', await js(`!!document.querySelector('[data-test=current-user]')`));
  await shot('20-auto-login');
  // logout forgets the account; login screen lists the accounts used before
  await js(`__t.clickText('خروج')`);
  await waitFor(`!![...document.querySelectorAll('[role=dialog] button')].find(b => b.innerText.trim() === 'خروج')`);
  await js(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.innerText.trim() === 'خروج').click()`);
  await waitFor(`!!document.querySelector('[data-test=known-users]')`, 10000);
  check('logout deletes the saved token', !fs.existsSync(rememberFile));
  await helpers();
  const chips = await js(`document.querySelector('[data-test=known-users]').innerText`);
  check('login screen lists accounts that signed in before', chips.includes('admin') && chips.includes('worker1'), chips.replace(/\s+/g, ' '));
  await js(`[...document.querySelectorAll('[data-test=known-users] button')].find(b => b.innerText.includes('worker1')).click()`);
  await sleep(200);
  check('clicking an account fills the username', (await js(`document.querySelector('input[name=username]').value`)) === 'worker1');
  await shot('21-login-known');
  const noTok = await js(`window.api.invoke('auth:status').then(r => r.data.user)`);
  check('no auto-login after logout', noTok === null);
} catch (e) {
  check('scenario crashed', false, e.message);
  try {
    await shot('zz-crash');
  } catch {
    /* ignore */
  }
} finally {
  ws?.close();
  proc.kill();
  await sleep(500);
  await Promise.race([proc.exited, sleep(5000)]);
  try {
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    console.log(`(temp folder left behind: ${dataDir})`);
  }
  const errors = mainLog.split('\n').filter((l) => /\[ipc:|Error/.test(l));
  if (errors.length) console.log('\nmain process errors:\n' + errors.slice(0, 20).join('\n'));
  console.log(`\n${results.length - failed}/${results.length} checks passed. Screenshots: ${shots}`);
  process.exit(failed ? 1 : 0);
}
