// End-to-end test of the cloud features against the LOCAL Firebase emulators (never the real project):
//   PC app → Firestore sync, security rules, phone app (dev server in a phone-sized window) → stock entry
//   → PC turns it into a purchase. Optional Gemini checks with a real key (SHOPPOS_TEST_GEMINI_KEY).
//
//   1) npx firebase-tools emulators:start --only auth,firestore --project lma-a80d9   (needs Java)
//   2) npm run build && node scripts/e2e-cloud.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EMU = '127.0.0.1';
const PROJECT = 'lma-a80d9';
const FS = `http://${EMU}:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH = `http://${EMU}:9099/identitytoolkit.googleapis.com/v1`;
const FKEY = 'fake-key';
const OWNER = { email: `owner${Date.now()}@test.local`, password: 'secret123' };
const GEMINI = process.env.SHOPPOS_TEST_GEMINI_KEY || '';
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoppos-cloud-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let failed = 0;
function check(name, ok, info = '') {
  results.push(ok);
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`);
}
const procs = [];
let debugPage = null; // page whose text is printed if the scenario crashes
let logs = '';
function run(cmd, args, env = {}, opts = {}) {
  const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  p.stdout.on('data', (d) => (logs += d));
  p.stderr.on('data', (d) => (logs += d));
  procs.push(p);
  return p;
}

// ───────────── tiny CDP client (one per window) ─────────────
async function cdp(port, match) {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && match(t.url));
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
        let seq = 0;
        const pending = new Map();
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) (pending.get(msg.id)(msg), pending.delete(msg.id));
        };
        const send = (method, params = {}) =>
          new Promise((res, rej) => {
            const id = ++seq;
            const t = setTimeout(() => (pending.delete(id), rej(new Error('CDP timeout ' + method))), 240000);
            pending.set(id, (m) => (clearTimeout(t), m.error ? rej(new Error(m.error.message)) : res(m.result)));
            ws.send(JSON.stringify({ id, method, params }));
          });
        const js = async (expression) => {
          const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
          return r.result.value;
        };
        const waitFor = async (expr, timeout = 15000) => {
          const t = Date.now();
          while (Date.now() - t < timeout) {
            if (await js(expr).catch(() => false)) return true;
            await sleep(200);
          }
          throw new Error('timeout waiting for: ' + expr.slice(0, 140));
        };
        const shot = async (file) => {
          try {
            const r = await send('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
          } catch {
            /* evidence only */
          }
        };
        return { ws, send, js, waitFor, shot };
      }
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error('no CDP page on port ' + port);
}

// ───────────── emulator REST helpers ─────────────
async function rest(method, url, body, token) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, json: text ? JSON.parse(text) : null };
}
const val = (v) =>
  v == null
    ? null
    : 'integerValue' in v
      ? Number(v.integerValue)
      : 'doubleValue' in v
        ? v.doubleValue
        : 'stringValue' in v
          ? v.stringValue
          : 'booleanValue' in v
            ? v.booleanValue
            : 'nullValue' in v
              ? null
              : 'arrayValue' in v
                ? (v.arrayValue.values ?? []).map(val)
                : 'mapValue' in v
                  ? Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, val(x)]))
                  : null;
const docData = (j) => Object.fromEntries(Object.entries(j?.fields ?? {}).map(([k, v]) => [k, val(v)]));
const asOwner = (p) => rest('GET', `${FS}/${p}`, null, 'owner'); // emulator admin bypass

const shots = path.join(os.tmpdir(), 'shoppos-cloud-shots');
fs.mkdirSync(shots, { recursive: true });
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

try {
  const up = await fetch(`http://${EMU}:8080/`).then(() => true).catch(() => false);
  if (!up) throw new Error('Firestore emulator not running on :8080 (see header of this file)');

  // ───── PC app ─────
  run(electron, ['.', '--remote-debugging-port=9334', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], {
    SHOPPOS_USER_DATA: dataDir,
    SHOPPOS_FIREBASE_EMULATOR: EMU,
    VITE_DEV_SERVER_URL: '',
  });
  const pc = await cdp(9334, (u) => u.startsWith('file:'));
  await pc.waitFor(`!!window.api`);
  const invoke = (c, a) => pc.js(`window.api.invoke(${JSON.stringify(c)}, ${JSON.stringify(a ?? null)})`);
  await pc.waitFor(`document.body.innerText.includes('إنشاء حساب المدير')`);
  await invoke('auth:setup', { fullName: 'المدير', username: 'admin', password: 'admin1234' });
  await invoke('settings:set', { key: 'shop', value: { name: 'محل التجربة', phone: '', address: '', currency: 'DA', decimals: 2, allowNegativeStock: true, expiryAlertDays: 30 } });
  const milk = (await invoke('products:save', { name: 'حليب كانديا', category: 'ألبان', type: 'unit', barcodes: ['6130001000017'], unitsPerCarton: 1, cartonPrice: 0, purchasePrice: 100, sellingPrice: 120, initialStock: 20, minStock: 5, expiry: null, isQuick: false })).data;
  const emp = (await invoke('employees:save', { name: 'سليم', phone: '', payType: 'daily', hourlyRate: 0, fixedDaily: 1500, monthlySalary: 0, active: true })).data;
  await invoke('attendance:scan', { code: emp.cardCode });
  const sale = await invoke('sales:create', { items: [{ productId: milk.id, qty: 3, unitPrice: 120 }], discount: 0, method: 'cash', cashReceived: 400 });
  check('PC: test data (product, worker present, sale 360)', sale.ok && sale.data.total === 360, sale.error?.message);

  // ───── link + first sync ─────
  const bad = await invoke('cloud:link', { email: OWNER.email, password: OWNER.password, create: false });
  check('link with unknown account → readable error', !bad.ok && /لا يوجد حساب|غير صحيحة/.test(bad.error.message), bad.error?.message);
  const linked = await invoke('cloud:link', { email: OWNER.email, password: OWNER.password, create: true });
  check('PC: new cloud account created and linked', linked.ok && linked.data.linked, linked.error?.message);
  let st = await invoke('cloud:syncNow');
  for (let i = 0; i < 20 && st.data?.syncing; i++) (await sleep(500), (st = await invoke('cloud:status')));
  check('PC: sync without error', st.ok && !st.data.lastError && !!st.data.lastSync, st.data?.lastError ?? st.error?.message);
  const signIn = await rest('POST', `${AUTH}/accounts:signInWithPassword?key=${FKEY}`, { ...OWNER, returnSecureToken: true });
  const uid = signIn.json.localId;
  const ownerToken = signIn.json.idToken;

  const dash = docData((await asOwner(`shops/${uid}/state/dashboard`)).json);
  check('cloud: dashboard (today 360, 1 sale, 1/1 worker present)', dash.todayTotal === 360 && dash.todayCount === 1 && dash.workersPresent === 1 && dash.shopName === 'محل التجربة', JSON.stringify({ t: dash.todayTotal, w: dash.workersPresent }));
  const day = docData((await asOwner(`shops/${uid}/days/${today}`)).json);
  check('cloud: today report with the receipt and best seller', day.sales?.length === 1 && day.topProducts?.[0]?.name === 'حليب كانديا', JSON.stringify(day.summary?.netSales));
  const prod = docData((await asOwner(`shops/${uid}/products/p${milk.id}`)).json);
  check('cloud: product with stock 17 after the sale', prod.stock === 17 && prod.price === 120, `stock=${prod.stock}`);
  const att = docData((await asOwner(`shops/${uid}/attendance/${today.slice(0, 7)}`)).json);
  check('cloud: attendance of the month', att.workers?.[`w${emp.id}`]?.[0] === today, JSON.stringify(att.workers));
  const cfg = docData((await asOwner(`shops/${uid}/private/config`)).json);
  check('cloud: private config doc present (no key yet)', cfg.apiKey === '' && Array.isArray(cfg.models));

  // ───── security rules ─────
  const stranger = await rest('POST', `${AUTH}/accounts:signUp?key=${FKEY}`, { email: `x${Date.now()}@test.local`, password: 'secret123', returnSecureToken: true });
  const r1 = await rest('GET', `${FS}/shops/${uid}/state/dashboard`, null, stranger.json.idToken);
  const r2 = await rest('GET', `${FS}/shops/${uid}/state/dashboard`);
  const r3 = await rest('GET', `${FS}/shops/${uid}/state/dashboard`, null, ownerToken);
  check('rules: another account cannot read this shop', r1.status === 403, `status ${r1.status}`);
  check('rules: no account cannot read', r2.status === 403, `status ${r2.status}`);
  check('rules: the owner account can read', r3.status === 200, `status ${r3.status}`);
  const r4 = await rest('PATCH', `${FS}/shops/${uid}/inbox/hack`, { fields: { type: { stringValue: 'stock_in' } } }, stranger.json.idToken);
  check('rules: another account cannot write to the inbox', r4.status === 403, `status ${r4.status}`);

  // ───── phone app (dev server, phone-sized window) ─────
  run(process.execPath, [path.join(root, 'mobile', 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', '5180', '--strictPort'], {}, { cwd: path.join(root, 'mobile') });
  for (let i = 0; i < 60; i++) {
    if (await fetch('http://127.0.0.1:5180/').then((r) => r.ok).catch(() => false)) break;
    await sleep(500);
  }
  run(electron, [path.join(root, 'scripts', 'phone-window.cjs'), '--remote-debugging-port=9335', 'http://127.0.0.1:5180/?emulator=127.0.0.1']);
  const ph = await cdp(9335, (u) => u.startsWith('http://127.0.0.1:5180'));
  const set = (sel, v) =>
    ph.js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = (t) => ph.js(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.innerText.includes(${JSON.stringify(t)}) && !x.disabled); if (!b) throw new Error('no button ${t}'); b.click(); return true; })()`);
  await ph.waitFor(`!!document.querySelector('input[type=email]')`, 30000);
  await set('input[type=password]', 'wrong-pass');
  await set('input[type=email]', OWNER.email);
  await clickText('دخول');
  await ph.waitFor(`document.body.innerText.includes('غير صحيحة')`);
  check('phone: wrong password refused', true);
  await set('input[type=password]', OWNER.password);
  await clickText('دخول');
  await ph.waitFor(`document.body.innerText.includes('محل التجربة') && document.body.innerText.includes('360')`, 30000);
  await sleep(500);
  await ph.shot(path.join(shots, 'phone-home.png'));
  check('phone: home shows the shop and today 360 DA', true);
  await clickText('العمال');
  await ph.waitFor(`document.body.innerText.includes('سليم') && document.body.innerText.includes('حاضر اليوم')`);
  await clickText('سليم');
  await ph.waitFor(`[...document.querySelectorAll('.bg-emerald-500')].some(e => e.innerText.trim() === '${Number(today.slice(8))}')`);
  await ph.shot(path.join(shots, 'phone-workers.png'));
  check('phone: worker present today, green day in the calendar', true);
  await clickText('التقارير');
  await ph.waitFor(`document.body.innerText.includes('الأكثر مبيعاً') && document.body.innerText.includes('حليب كانديا')`);
  await ph.shot(path.join(shots, 'phone-report.png'));
  check('phone: today report with best seller', true);

  // stock entry: existing product + a new one
  await clickText('المخزون');
  await ph.waitFor(`document.body.innerText.includes('حليب كانديا')`);
  await clickText('إدخال مخزون');
  await ph.waitFor(`!!document.querySelector('input[placeholder^="أو أضف منتجاً"]')`);
  await set('input[placeholder^="أو أضف منتجاً"]', 'حليب');
  await ph.waitFor(`[...document.querySelectorAll('button')].some(b => b.innerText.includes('حليب كانديا') && b.innerText.includes('مخزون'))`);
  await ph.js(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('حليب كانديا') && b.innerText.includes('مخزون')).click()`);
  await set('input[placeholder^="أو أضف منتجاً"]', 'عصير برتقال 1ل');
  await ph.waitFor(`[...document.querySelectorAll('button')].some(b => b.innerText.includes('منتج جديد'))`);
  await clickText('منتج جديد');
  await sleep(200);
  // qty / cost / sell: line 1 → 10 × 95 ; line 2 → 6 × 80, sell 110
  await ph.js(`(() => {
    const cards = [...document.querySelectorAll('.card')].filter(c => c.querySelectorAll('input[inputmode=decimal]').length === 3);
    const put = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    const [a, b] = cards.map(c => [...c.querySelectorAll('input[inputmode=decimal]')]);
    put(a[0], '10'); put(a[1], '95');
    put(b[0], '6'); put(b[1], '80'); put(b[2], '110');
    return cards.length;
  })()`);
  await set('input[placeholder^="اسم المورد"]', 'مورد التجربة');
  await sleep(300);
  await ph.shot(path.join(shots, 'phone-entry.png'));
  await ph.js(`document.querySelector('[data-test=send-stock]').click()`);
  await ph.waitFor(`document.body.innerText.includes('في انتظار الحاسوب')`);
  check('phone: stock entry sent (pending)', true);

  // PC picks it up
  st = await invoke('cloud:syncNow');
  check('PC: second sync without error', st.ok && !st.data.lastError, st.data?.lastError);
  const milk2 = (await invoke('products:get', { id: milk.id })).data;
  const juice = (await invoke('products:list', { search: 'عصير برتقال', limit: 5 })).data.rows[0];
  check('PC: phone entry became a purchase (milk 17 → 27, cost averaged)', milk2.stock === 27 && Math.abs(milk2.purchasePrice - (17 * 100 + 10 * 95) / 27) < 0.01, `stock=${milk2.stock} cost=${milk2.purchasePrice}`);
  check('PC: new product from the phone created with stock 6, sell 110', juice && juice.stock === 6 && juice.sellingPrice === 110, JSON.stringify(juice && { s: juice.stock, p: juice.sellingPrice }));
  const purchases = (await invoke('purchases:list', {})).data.rows;
  check('PC: purchase noted as coming from the phone, supplier kept', purchases[0]?.supplier === 'مورد التجربة' && purchases[0]?.note.includes('الهاتف'), purchases[0]?.note);
  await ph.waitFor(`document.body.innerText.includes('تم: مشتريات')`, 20000);
  await ph.shot(path.join(shots, 'phone-requests.png'));
  check('phone: request shows done', true);
  st = await invoke('cloud:syncNow');
  const again = (await invoke('products:get', { id: milk.id })).data;
  check('PC: a processed request is never applied twice', again.stock === 27, `stock=${again.stock}`);

  // ───── worker phone app: pairing, rules, selling, adding a product ─────
  const wUser = await invoke('users:create', { fullName: 'سمير العامل', username: 'samir', password: 'w1234', role: 'worker', permissions: ['sell', 'products.add'] });
  check('PC: worker user created', wUser.ok, wUser.error?.message);
  const pairRes = await invoke('cloud:pairWorker', { userId: wUser.data.id });
  check('PC: worker phone paired (pairing code)', pairRes.ok && pairRes.data.code.startsWith('SHOPPOS1:'), pairRes.error?.message);
  const pay = JSON.parse(Buffer.from(pairRes.data.code.slice(9), 'base64url').toString('utf8'));
  const wSign = await rest('POST', `${AUTH}/accounts:signInWithPassword?key=${FKEY}`, { email: pay.e, password: pay.p, returnSecureToken: true });
  const wTok = wSign.json.idToken;
  const wUid = wSign.json.localId;
  check('pairing code holds this shop and a working worker account', pay.s === uid && !!wTok);
  const g = (p2) => rest('GET', `${FS}/shops/${uid}/${p2}`, null, wTok);
  check('rules (worker): can read products', (await g(`products/p${milk.id}`)).status === 200);
  check('rules (worker): cannot read reports/dashboard', (await g('state/dashboard')).status === 403);
  check('rules (worker): cannot read the AI key', (await g('private/config')).status === 403);
  check('rules (worker): cannot read the day reports', (await g(`days/${today}`)).status === 403);
  const fsv = (o) => ({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : Array.isArray(v) ? { arrayValue: { values: v.map((x) => ({ mapValue: { fields: Object.fromEntries(Object.entries(x).map(([a, b]) => [a, typeof b === 'number' ? { integerValue: String(b) } : { stringValue: String(b) }])) } })) } } : { stringValue: String(v) }])) });
  const saleDoc = { type: 'sale', status: 'pending', source: 'manual', supplier: '', note: '', createdAt: new Date().toISOString(), day: today, by: wUid, byName: 'سمير العامل', items: [{ productId: milk.id, name: 'حليب كانديا', qty: 1, unitPrice: 120 }], cashReceived: 200 };
  const forged = await rest('POST', `${FS}/shops/${uid}/inbox`, fsv({ ...saleDoc, by: uid }), wTok);
  check('rules (worker): cannot send a request in someone else\'s name', forged.status === 403, `status ${forged.status}`);
  const badStatus = await rest('POST', `${FS}/shops/${uid}/inbox`, fsv({ ...saleDoc, status: 'done' }), wTok);
  check('rules (worker): cannot mark a request as done', badStatus.status === 403, `status ${badStatus.status}`);
  const okSale = await rest('POST', `${FS}/shops/${uid}/inbox`, fsv(saleDoc), wTok);
  check('rules (worker): can send his own sale', okSale.status === 200, `status ${okSale.status}`);
  const ownerInbox = (await rest('GET', `${FS}/shops/${uid}/inbox?pageSize=50`, null, 'owner')).json.documents ?? [];
  const ownersDoc = ownerInbox.find((d) => !d.fields.by);
  check('rules (worker): cannot read the owner\'s requests', ownersDoc && (await rest('GET', `http://${EMU}:8080/v1/${ownersDoc.name}`, null, wTok)).status === 403);
  const prodWrite = await rest('PATCH', `${FS}/shops/${uid}/products/p${milk.id}`, fsv({ name: 'hack' }), wTok);
  check('rules (worker): cannot change products directly', prodWrite.status === 403, `status ${prodWrite.status}`);

  // the worker app UI (built with --mode worker)
  run(process.execPath, [path.join(root, 'mobile', 'node_modules', 'vite', 'bin', 'vite.js'), '--mode', 'worker', '--host', '127.0.0.1', '--port', '5181', '--strictPort'], {}, { cwd: path.join(root, 'mobile') });
  for (let i = 0; i < 60; i++) {
    if (await fetch('http://127.0.0.1:5181/').then((r) => r.ok).catch(() => false)) break;
    await sleep(500);
  }
  run(electron, [path.join(root, 'scripts', 'phone-window.cjs'), '--remote-debugging-port=9336', 'http://127.0.0.1:5181/?emulator=127.0.0.1']);
  const wk = await cdp(9336, (u) => u.startsWith('http://127.0.0.1:5181'));
  debugPage = wk;
  const wSet = (sel, v) =>
    wk.js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const wClick = (t) => wk.js(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.innerText.includes(${JSON.stringify(t)}) && !x.disabled); if (!b) throw new Error('no button ${t}'); b.click(); return true; })()`);
  await wk.waitFor(`!!document.querySelector('[data-test=pair-text]')`, 30000);
  await wSet('[data-test=pair-text]', pairRes.data.code);
  await wk.js(`[...document.querySelectorAll('form button')].find(b => b.innerText.trim() === 'ربط').click()`);
  await wk.waitFor(`document.body.innerText.includes('سمير العامل') && !!document.querySelector('[data-test=sell-search]')`, 30000);
  check('worker app: paired with the text code, shows the worker name', true);
  await wSet('[data-test=sell-search]', 'حليب');
  await wk.waitFor(`[...document.querySelectorAll('button')].some(b => b.innerText.includes('حليب كانديا'))`);
  await wk.js(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('حليب كانديا')).click()`);
  await wk.js(`[...document.querySelectorAll('.card button')].find(b => b.querySelector('svg') && b.innerHTML.includes('M5 12h14') && b.innerHTML.includes('M12 5v14'))?.click()`); // + → qty 2
  await wk.waitFor(`document.querySelector('[data-test=sell-total]')?.innerText.includes('240')`);
  await wk.js(`document.querySelector('[data-test=sell-pay]').click()`);
  await wSet('[data-test=sell-cash]', '300');
  await wk.js(`document.querySelector('[data-test=sell-confirm]').click()`);
  await wk.waitFor(`!!document.querySelector('[data-test=sale-msg]')`);
  const saleMsg = await wk.js(`document.querySelector('[data-test=sale-msg]').innerText`);
  check('worker app: sale of 2 × 120 confirmed, change 60 shown', saleMsg.includes('60'), saleMsg);
  await wk.shot(path.join(shots, 'worker-sell.png'));
  await wClick('إضافة منتج');
  await wk.waitFor(`!!document.querySelector('[data-test=add-name]')`);
  await wSet('[data-test=add-name]', 'بسكويت بالشوكولاتة');
  await wSet('[data-test=add-barcode]', '6130009990011');
  await wSet('[data-test=add-qty]', '12');
  await wSet('[data-test=add-cost]', '30');
  await wSet('[data-test=add-price]', '50');
  await wk.js(`document.querySelector('[data-test=add-send]').click()`);
  await wk.waitFor(`document.body.innerText.includes('أُرسل المنتج الجديد')`);
  await wk.shot(path.join(shots, 'worker-add.png'));
  check('worker app: new product sent', true);
  await sleep(1500); // let the phone SDK push its writes

  // PC applies them as the worker
  const before = (await invoke('products:get', { id: milk.id })).data.stock;
  st = await invoke('cloud:syncNow');
  check('PC: sync after worker phone without error', st.ok && !st.data.lastError, st.data?.lastError);
  const after = (await invoke('products:get', { id: milk.id })).data.stock;
  check('PC: both worker sales applied (stock −3)', before - after === 3, `${before} → ${after}`);
  const sales2 = (await invoke('sales:list', { limit: 10 })).data.rows.filter((r) => r.cashierName === 'سمير العامل');
  check('PC: the sales are recorded under the worker\'s name', sales2.length === 2 && sales2.some((r) => r.total === 240), JSON.stringify(sales2.map((r) => [r.receiptNo, r.total])));
  const bisc = (await invoke('products:list', { search: 'بسكويت', limit: 5 })).data.rows[0];
  check('PC: worker\'s new product created (stock 12, sell 50, barcode)', bisc && bisc.stock === 12 && bisc.sellingPrice === 50 && bisc.barcodes.includes('6130009990011'), JSON.stringify(bisc && { s: bisc.stock, p: bisc.sellingPrice }));
  await wClick('عملياتي');
  await wk.waitFor(`[...document.querySelectorAll('[data-test=my-op]')].filter(e => e.innerText.includes('مسجّل')).length >= 3`, 30000);
  const ops = await wk.js(`[...document.querySelectorAll('[data-test=my-op]')].map(e => e.innerText).join(' | ')`);
  check('worker app: operations show "recorded" with the receipt number', /وصل رقم/.test(ops), ops.slice(0, 160).replace(/\n/g, ' '));
  await wk.shot(path.join(shots, 'worker-mine.png'));

  // a worker without the permission is refused (stock for an existing product needs «purchases»)
  const noPerm = await rest('POST', `${FS}/shops/${uid}/inbox`, fsv({ type: 'stock_in', status: 'pending', source: 'manual', supplier: '', note: '', createdAt: new Date().toISOString(), day: today, by: wUid, byName: 'سمير العامل', items: [{ productId: milk.id, name: 'حليب كانديا', qty: 5, unitCost: 90 }] }), wTok);
  await invoke('cloud:syncNow');
  const np = docData((await asOwner(noPerm.json.name.split('/documents/')[1])).json);
  check('PC: request beyond the worker\'s permissions refused with a reason', np.status === 'error' && /صلاحية/.test(np.result), np.result);

  // unpair: the phone stops working at once
  const un = await invoke('cloud:unpairWorker', { userId: wUser.data.id });
  check('PC: worker phone unpaired', un.ok, un.error?.message);
  check('rules: unpaired phone cannot read products any more', (await g(`products/p${milk.id}`)).status === 403);
  await wk.waitFor(`document.body.innerText.includes('موقوف')`, 20000);
  check('worker app: shows it was stopped by the manager', true);

  // ───── Gemini (real key, optional) ─────
  if (GEMINI) {
    const saved = await invoke('ai:saveSettings', { apiKey: GEMINI, shareWithPhone: true });
    check('AI: key saved encrypted (only a hint is returned)', saved.ok && saved.data.hasKey && !JSON.stringify(saved.data).includes(GEMINI.slice(5, 20)));
    const a = await invoke('ai:ask', { history: [], question: 'كم بقي في المخزون من حليب كانديا؟ وما سعر بيعه؟ أجب بالأرقام.' });
    if (!a.ok && /مشغولة|الحصة/.test(a.error.message)) console.log('  (Gemini busy/quota — PC assistant check skipped: ' + a.error.message + ')');
    else check('AI (PC): answers from the real data (27 in stock, 120)', a.ok && /27/.test(a.data.answer) && /120/.test(a.data.answer), a.ok ? a.data.answer.slice(0, 160).replace(/\n/g, ' ') : a.error.message);
    await invoke('cloud:syncNow');
    const cfg2 = docData((await asOwner(`shops/${uid}/private/config`)).json);
    check('AI: key shared with the phone through the private doc', cfg2.apiKey === GEMINI);

    // phone assistant (reads the synced Firestore data)
    await ph.js(`location.reload()`); // drop the cached (empty) AI config
    await ph.waitFor(`[...document.querySelectorAll('nav button')].length === 5`, 30000);
    await clickText('المساعد');
    await ph.waitFor(`[...document.querySelectorAll('button')].some(b => b.innerText.includes('كم بعت اليوم'))`);
    await clickText('كم بعت اليوم');
    await ph.waitFor(`!!document.querySelector('.ai-answer') || document.body.innerText.includes('مشغولة') || document.body.innerText.includes('الحصة')`, 200000);
    const phoneAnswer = await ph.js(`document.querySelector('.ai-answer')?.innerText ?? document.body.innerText.slice(-200)`);
    if (/مشغولة|الحصة/.test(phoneAnswer) && !/360/.test(phoneAnswer)) console.log('  (Gemini busy — phone assistant check skipped)');
    else check('AI (phone): answers today total from synced data (360)', /360/.test(phoneAnswer), phoneAnswer.slice(0, 160).replace(/\n/g, ' '));
    await ph.shot(path.join(shots, 'phone-assistant.png'));

    // invoice photo → Gemini → lines matched to products
    const invHtml = path.join(dataDir, 'invoice.html');
    const invPng = path.join(dataDir, 'invoice.png');
    fs.writeFileSync(
      invHtml,
      `<!doctype html><html dir="rtl"><meta charset="utf-8"><body style="font-family:Tahoma;padding:30px;background:#fff;width:640px">
<h2>شركة التوزيع الجزائرية</h2><div>فاتورة رقم 4581 — التاريخ 2026-11-26</div><br>
<table border="1" cellpadding="8" style="border-collapse:collapse;width:100%;font-size:18px">
<tr><th>المنتج</th><th>الكمية</th><th>سعر الوحدة</th><th>المجموع</th></tr>
<tr><td>حليب كانديا 1 لتر</td><td>12</td><td>96</td><td>1152</td></tr>
<tr><td>سكر أبيض 1 كغ</td><td>5</td><td>140</td><td>700</td></tr>
</table><h3>المجموع: 1852 دج</h3></body></html>`,
    );
    const capJs = path.join(dataDir, 'cap.cjs');
    fs.writeFileSync(
      capJs,
      `const { app, BrowserWindow } = require('electron');
app.whenReady().then(async () => { const w = new BrowserWindow({ show: false, width: 700, height: 520, webPreferences: { offscreen: true } });
await w.loadFile(${JSON.stringify(invHtml)}); await new Promise(r => setTimeout(r, 500));
require('fs').writeFileSync(${JSON.stringify(invPng)}, (await w.webContents.capturePage()).toPNG()); app.exit(0); });`,
    );
    await new Promise((res) => run(electron, [capJs]).once('exit', res));
    await clickText('المخزون');
    await clickText('إدخال مخزون');
    await ph.waitFor(`!!document.querySelector('input[type=file]')`);
    await ph.send('DOM.enable');
    const { root: domRoot } = await ph.send('DOM.getDocument', {});
    const { nodeId } = await ph.send('DOM.querySelector', { nodeId: domRoot.nodeId, selector: 'input[type=file]' });
    await ph.send('DOM.setFileInputFiles', { nodeId, files: [invPng] });
    await ph.waitFor(`document.body.innerText.includes('في الفاتورة') || document.body.innerText.includes('مشغولة') || document.body.innerText.includes('سكر')`, 200000);
    const entryText = await ph.js(`document.body.innerText`);
    await ph.shot(path.join(shots, 'phone-invoice.png'));
    if (/مشغولة|الحصة/.test(entryText) && !/سكر/.test(entryText)) console.log('  (Gemini busy — invoice check skipped)');
    else {
      const lines = await ph.js(`[...document.querySelectorAll('.card')].filter(c => c.querySelectorAll('input[inputmode=decimal]').length === 3).map(c => ({ t: c.innerText, v: [...c.querySelectorAll('input[inputmode=decimal]')].map(i => i.value), name: c.querySelector('input:not([inputmode])')?.value ?? '' }))`);
      const milkLine = lines.find((l) => l.t.includes('حليب كانديا'));
      const sugar = lines.find((l) => (l.name + l.t).includes('سكر'));
      check('AI (phone): invoice read — 2 lines, milk matched to the existing product (12 × 96)', lines.length === 2 && milkLine && milkLine.v[0] === '12' && milkLine.v[1] === '96', JSON.stringify(lines.map((l) => l.v)));
      check('AI (phone): unknown invoice item proposed as a new product (sugar 5 × 140)', sugar && !sugar.t.includes('مخزون') && sugar.v[0] === '5' && sugar.v[1] === '140', JSON.stringify(sugar?.v));
    }
  } else console.log('  (SHOPPOS_TEST_GEMINI_KEY not set — Gemini checks skipped)');
} catch (e) {
  check('scenario crashed', false, e.message);
  if (debugPage) console.log('  page text: ' + (await debugPage.js('document.body.innerText').catch(() => '?')).slice(0, 400).replace(/\n/g, ' | '));
} finally {
  for (const p of procs) p.kill();
  await sleep(800);
  try {
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    /* left behind */
  }
  const errs = logs.split('\n').filter((l) => /\[ipc:|Error/.test(l) && !/DevTools|Autofill/.test(l));
  if (errs.length) console.log('\nlogs:\n' + errs.slice(0, 15).join('\n'));
  console.log(`\n${results.length - failed}/${results.length} cloud checks passed. Screenshots: ${shots}`);
  process.exit(failed ? 1 : 0);
}
