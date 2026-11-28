// PC ⇄ Firebase sync (free tier). The PC stays the source of truth and keeps working offline:
//   PC → cloud : dashboard, today/yesterday reports, products (changed only), workers + attendance,
//                AI config for the phone.             (shops/{uid}/...)
//   cloud → PC : stock entered on the phone (shops/{uid}/inbox) → real purchases here.
// Runs every few minutes when an account is linked and internet is available; errors never block the till.
import { getDb, getSetting, setSetting, audit } from '../db';
import { invokeAs } from '../ipc/registry';
import { toSessionUser } from '../modules/auth';
import { isoDate, normalizeBarcode } from '../../shared/text';
import type { SessionUser } from '../../shared/permissions';
import type { CashierRow, Dashboard, CapitalReport, Employee, Page, Product, ReportSummary, SaleDetail, SaleSummary, TopProductRow } from '../../shared/types';
import { FACTORY_RESET_CONFIRMATION, type CloudDashboard, type CloudDay, type CloudProduct, type CloudWorker, type CustomerCatalogProduct, type FactoryResetRequest, type InboxDoc, type InboxSaleDoc } from '../../shared/cloudConfig';
import { hasPermission } from '../../shared/permissions';
import { userForMember } from './workers';
import { AuthTokens, CloudError, commit, patchDoc, queryEq, refresh, signIn, Write } from './firebase';
import { readSecret, writeSecret, deleteSecret } from '../lib/secrets';
import type { CloudStatus } from '../../shared/ipc';
export type { CloudStatus };
import { geminiConfigForPhone } from './gemini';
import { resetShopFromPhone } from './reset';

const SECRET = 'cloud';
const STATE = 'cloud_state';
const INTERVAL_MS = 5 * 60_000;
const PRODUCT_WRITES_PER_RUN = 2500; // free tier: 20k writes/day
const CATALOG_WRITES_PER_RUN = 1500;

interface CloudState {
  email: string;
  uid: string;
  lastSync: string | null;
  lastError: string | null;
  productsSince: string; // updated_at watermark
  uploadCursor: number; // initial upload: last product id sent (-1 = done)
  inboxDone: string[]; // processed inbox ids (dedupe if the status write failed)
  configHash: string;
  customerCatalogEnabled?: boolean;
  catalogUploadCursor?: number;
}

let tokens: AuthTokens | null = null;
let syncing = false;
let timer: NodeJS.Timeout | null = null;
let inboxTimer: NodeJS.Timeout | null = null;
let soonTimer: NodeJS.Timeout | null = null;
let syncAgain = false;

const now = () => getDb().prepare("SELECT datetime('now','localtime') AS t").get() as { t: string };
const state = () => getSetting<CloudState>(STATE);
const saveState = (patch: Partial<CloudState>) => setSetting(STATE, { ...(state() as CloudState), ...patch });

export function cloudStatus(): CloudStatus {
  const s = state();
  return {
    linked: !!s?.uid && !!readSecret(SECRET),
    email: s?.email ?? '',
    lastSync: s?.lastSync ?? null,
    lastError: s?.lastError ?? null,
    syncing,
    initialUploadDone: (s?.uploadCursor ?? 0) < 0,
    customerCatalogEnabled: s?.customerCatalogEnabled === true,
    customerCatalogReady: s?.customerCatalogEnabled !== true || (s?.catalogUploadCursor ?? -1) < 0,
    customerCatalogUrl: s?.uid ? 'https://zaki-7yn.pages.dev/?shop=' + encodeURIComponent(s.uid) : '',
  };
}

async function token(): Promise<AuthTokens> {
  if (tokens && tokens.expiresAt > Date.now()) return tokens;
  const saved = readSecret<{ refreshToken: string; email: string }>(SECRET);
  if (!saved) throw new CloudError('الحساب غير مربوط');
  tokens = await refresh(saved);
  writeSecret(SECRET, { refreshToken: tokens.refreshToken, email: saved.email });
  return tokens;
}

export async function link(email: string, password: string, create: boolean, actor: SessionUser): Promise<CloudStatus> {
  const t = await signIn(email.trim(), password, create);
  tokens = t;
  writeSecret(SECRET, { refreshToken: t.refreshToken, email: t.email });
  const prev = state();
  // another account → upload everything again
  const same = prev?.uid === t.uid;
  const productWatermark = (getDb().prepare("SELECT COALESCE(MAX(updated_at), '') AS m FROM products").get() as { m: string }).m;
  setSetting(STATE, {
    email: t.email,
    uid: t.uid,
    lastSync: same ? prev!.lastSync : null,
    lastError: null,
    // Keep a watermark from the beginning of the initial ID-paged upload. Any
    // product changed while later pages upload will be sent in the next pass.
    productsSince: same ? prev!.productsSince : productWatermark,
    uploadCursor: same ? prev!.uploadCursor : 0,
    inboxDone: same ? prev!.inboxDone : [],
    configHash: '',
    customerCatalogEnabled: same ? prev!.customerCatalogEnabled === true : false,
    catalogUploadCursor: same ? (prev!.catalogUploadCursor ?? -1) : -1,
  } satisfies CloudState);
  audit(actor.id, 'cloud.link', 'settings', null, { email: t.email });
  startCloudSync();
  void syncNow().catch(() => undefined);
  return cloudStatus();
}

export function unlink(actor: SessionUser): CloudStatus {
  tokens = null;
  deleteSecret(SECRET);
  const s = state();
  if (s) setSetting(STATE, { ...s, lastError: null });
  audit(actor.id, 'cloud.unlink', 'settings', null, {});
  if (timer) clearInterval(timer);
  if (inboxTimer) clearInterval(inboxTimer);
  if (soonTimer) clearTimeout(soonTimer);
  soonTimer = null;
  timer = inboxTimer = null;
  return cloudStatus();
}

export function setCustomerCatalog(enabled: boolean, actor: SessionUser): CloudStatus {
  if (typeof enabled !== 'boolean') throw new CloudError('اختيار نشر الكتالوج غير صالح');
  const s = state();
  if (!s?.uid || !readSecret(SECRET)) throw new CloudError('اربط حساب Firebase أولاً');
  if (s.customerCatalogEnabled === enabled) return cloudStatus();
  saveState({ customerCatalogEnabled: enabled, catalogUploadCursor: enabled ? 0 : -1, lastError: null });
  audit(actor.id, enabled ? 'cloud.customer_catalog_enable' : 'cloud.customer_catalog_disable', 'settings', null, {});
  syncSoon();
  return cloudStatus();
}

/** Push local changes shortly after a product is saved, without waiting for the five-minute cycle. */
export function syncSoon(): void {
  if (!cloudStatus().linked) return;
  if (soonTimer) clearTimeout(soonTimer);
  soonTimer = setTimeout(() => {
    soonTimer = null;
    void syncNow().catch(() => undefined);
  }, 1200);
}

/** The shop owner's view (all permissions): first active admin. */
function ownerUser(): SessionUser {
  const row = getDb().prepare("SELECT * FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1").get();
  if (!row) throw new CloudError('لا يوجد مدير نشط');
  return toSessionUser(row as Parameters<typeof toSessionUser>[0]);
}

function dayRange(day: string) {
  return { from: day, to: day };
}
function shiftDay(day: string, delta: number): string {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + delta);
  return isoDate(d);
}

async function buildDay(owner: SessionUser, day: string, updatedAt: string): Promise<CloudDay> {
  const r = dayRange(day);
  const [summary, top, cashiers, sales] = await Promise.all([
    invokeAs<ReportSummary>(owner, 'reports:summary', r),
    invokeAs<Page<TopProductRow>>(owner, 'reports:topProducts', { ...r, limit: 15 }),
    invokeAs<CashierRow[]>(owner, 'reports:byCashier', r),
    invokeAs<Page<SaleSummary>>(owner, 'sales:list', { ...r, limit: 200 }),
  ]);
  return {
    day,
    updatedAt,
    summary: summary as unknown as Record<string, number | null>,
    topProducts: top.rows.map((t) => ({ name: t.name, qty: t.qty, total: t.total, profit: t.profit })),
    byCashier: cashiers.map((c) => ({ name: c.name, salesCount: c.salesCount, total: c.total })),
    sales: sales.rows.map((s) => ({
      receiptNo: s.receiptNo,
      time: s.createdAt.slice(11, 16),
      total: s.total,
      method: s.paymentMethod,
      cashier: s.cashierName,
      status: s.status,
    })),
  };
}

function productWrites(base: string, st: CloudState): { writes: Write[]; since: string; cursor: number; catalogCursor: number } {
  const conn = getDb();
  const writes: Write[] = [];
  const barcodes = conn.prepare('SELECT barcode FROM product_barcodes WHERE product_id = ?');
  const barcodesFor = (id: unknown) => (barcodes.all(id) as { barcode: string }[]).map((b) => b.barcode);
  const toDoc = (p: Record<string, unknown>): CloudProduct => ({
    id: p.id as number,
    name: p.name as string,
    category: p.category as string,
    type: p.type as 'carton' | 'unit',
    unitsPerCarton: p.units_per_carton as number,
    barcode: (p.barcode as string) ?? '',
    barcodes: barcodesFor(p.id),
    price: p.selling_price as number,
    cost: p.purchase_price as number,
    stock: p.stock as number,
    minStock: p.min_stock as number,
    expiry: (p.expiry as string) ?? null,
  });
  const toPublicDoc = (p: Record<string, unknown>): CustomerCatalogProduct => ({
    id: p.id as number,
    name: p.name as string,
    category: p.category as string,
    barcode: (p.barcode as string) ?? '',
    barcodes: barcodesFor(p.id),
    price: p.selling_price as number,
  });
  const publicPath = (id: unknown) => `${base}/publicCatalog/info/items/p${id}`;
  let catalogCursor = st.catalogUploadCursor ?? -1;
  const appendCatalogPage = () => {
    if (!st.customerCatalogEnabled || catalogCursor < 0) return;
    const rows = conn.prepare('SELECT * FROM products WHERE active = 1 AND id > ? ORDER BY id LIMIT ?').all(catalogCursor, CATALOG_WRITES_PER_RUN) as Record<string, unknown>[];
    for (const p of rows) writes.push({ set: publicPath(p.id), data: toPublicDoc(p) as unknown as Record<string, unknown> });
    catalogCursor = rows.length < CATALOG_WRITES_PER_RUN ? -1 : (rows[rows.length - 1].id as number);
  };
  let cursor = st.uploadCursor;
  if (cursor >= 0) {
    // first upload, in slices (big catalogues take several runs / days on the free tier)
    const rows = conn.prepare('SELECT * FROM products WHERE active = 1 AND id > ? ORDER BY id LIMIT ?').all(cursor, PRODUCT_WRITES_PER_RUN) as Record<string, unknown>[];
    for (const p of rows) writes.push({ set: `${base}/products/p${p.id}`, data: toDoc(p) as unknown as Record<string, unknown> });
    cursor = rows.length < PRODUCT_WRITES_PER_RUN ? -1 : (rows[rows.length - 1].id as number);
    appendCatalogPage();
    // productsSince is the watermark captured when the initial upload began. Keeping it
    // lets the next incremental pass pick up edits made to already-uploaded IDs meanwhile.
    return { writes, since: st.productsSince, cursor, catalogCursor };
  }
  const rows = conn.prepare('SELECT * FROM products WHERE updated_at > ? ORDER BY updated_at LIMIT ?').all(st.productsSince, PRODUCT_WRITES_PER_RUN) as Record<string, unknown>[];
  for (const p of rows) {
    if (p.active === 1) {
      writes.push({ set: `${base}/products/p${p.id}`, data: toDoc(p) as unknown as Record<string, unknown> });
      if (st.customerCatalogEnabled) writes.push({ set: publicPath(p.id), data: toPublicDoc(p) as unknown as Record<string, unknown> });
    } else {
      writes.push({ del: `${base}/products/p${p.id}` });
      // Keep deleted products out of a later re-enabled public catalogue too.
      writes.push({ del: publicPath(p.id) });
    }
  }
  appendCatalogPage();
  const since = rows.length ? (rows[rows.length - 1].updated_at as string) : st.productsSince;
  return { writes, since, cursor, catalogCursor };
}

/** Who sent a request: the owner (no `by`, or his uid) or a paired worker phone → that PC user. */
function actorFor(doc: { by?: string }, ownerUid: string, owner: SessionUser): SessionUser {
  if (!doc.by || doc.by === ownerUid) return owner;
  const u = userForMember(doc.by);
  if (!u) throw new Error('هاتف غير مربوط أو عامل موقوف — أعد ربط الهاتف من الحاسوب');
  return u;
}

async function applyStockIn(doc: InboxDoc, actor: SessionUser): Promise<{ result: string; productIds: number[] }> {
  const canBuy = hasPermission(actor, 'purchases');
  const lines = [];
  const productIds = new Set<number>();
  let created = 0;
  for (const it of doc.items) {
    let productId = it.productId;
    if (!productId) {
      // new product typed on the phone (or read from an invoice)
      const byName = getDb().prepare('SELECT id FROM products WHERE active = 1 AND name = ? COLLATE NOCASE').get(String(it.name ?? '').trim()) as { id: number } | undefined;
      if (byName) productId = byName.id;
      else {
        // without the «purchases» permission the quantity becomes the new product's initial stock
        const p = await invokeAs<Product>(actor, 'products:save', {
          name: it.name,
          category: it.category ?? '',
          type: 'unit',
          barcodes: it.barcode ? [it.barcode] : [],
          unitsPerCarton: 1,
          cartonPrice: 0,
          purchasePrice: Number(it.unitCost) || 0,
          sellingPrice: Number(it.sellPrice ?? it.unitCost) || 0,
          initialStock: canBuy ? 0 : Number(it.qty) || 0,
          minStock: 0,
          expiry: null,
          isQuick: false,
        });
        created++;
        if (!canBuy) {
          productIds.add(p.id);
          continue;
        }
        productId = p.id;
      }
    }
    if (!canBuy) throw new Error('إضافة كمية لمنتج موجود تحتاج صلاحية «المشتريات» لهذا العامل');
    const barcode = normalizeBarcode(String(it.barcode ?? ''));
    if (productId && barcode) {
      const existing = getDb()
        .prepare('SELECT b.product_id AS productId, p.name FROM product_barcodes b JOIN products p ON p.id = b.product_id WHERE b.barcode = ?')
        .get(barcode) as { productId: number; name: string } | undefined;
      if (existing && existing.productId !== productId) throw new Error('الباركود ' + barcode + ' مرتبط بالمنتج «' + existing.name + '»، لم تتم إضافة الوصل');
      if (!existing) {
        if (!hasPermission(actor, 'products.edit')) throw new Error('إضافة باركود لمنتج موجود تحتاج صلاحية تعديل المنتجات');
        const product = await invokeAs<Product>(actor, 'products:get', { id: productId });
        await invokeAs<Product>(actor, 'products:save', {
          id: product.id,
          name: product.name,
          category: product.category,
          type: product.type,
          barcodes: [...product.barcodes, barcode],
          unitsPerCarton: product.unitsPerCarton,
          cartonPrice: product.cartonPrice ?? 0,
          purchasePrice: product.purchasePrice ?? 0,
          sellingPrice: product.sellingPrice,
          minStock: product.minStock,
          expiry: product.expiry,
          isQuick: product.isQuick,
        });
      }
    }
    if (productId) productIds.add(productId);
    lines.push({ productId, cartons: 0, units: Number(it.qty), unitCost: Number(it.unitCost) || 0, newSellingPrice: it.sellPrice ?? null });
  }
  if (!lines.length) return { result: `تم: ${created} منتج جديد`, productIds: [...productIds] };
  const p = await invokeAs<{ id: number; total: number }>(actor, 'purchases:create', {
    supplier: String(doc.supplier ?? '').slice(0, 100),
    note: `📱 من الهاتف${actor.role === 'worker' ? ' — ' + actor.fullName : ''}${doc.source === 'invoice' ? ' (صورة فاتورة)' : ''}${doc.note ? ' — ' + String(doc.note).slice(0, 200) : ''}`,
    items: lines,
    payFromCash: false,
  });
  return { result: `تم: مشتريات رقم ${p.id}${created ? ` + ${created} منتج جديد` : ''}`, productIds: [...productIds] };
}

async function applySale(doc: InboxSaleDoc, actor: SessionUser): Promise<string> {
  const sale = await invokeAs<SaleDetail>(actor, 'sales:create', {
    items: doc.items.map((i) => ({ productId: Number(i.productId), qty: Number(i.qty), unitPrice: Number(i.unitPrice) })),
    discount: 0,
    method: 'cash',
    cashReceived: Number(doc.cashReceived) || 0,
  });
  return `تم: وصل رقم ${sale.receiptNo}`;
}

/** Phone → PC: stock entries become purchases / products, phone sales become real sales (as that worker). */
async function processInbox(tok: string, base: string, ownerUid: string, owner: SessionUser): Promise<number> {
  const pending = await queryEq(tok, base, 'inbox', 'status', 'pending', 30);
  let done = 0;
  for (const [id, raw] of pending) {
    const doc = raw as unknown as (InboxDoc | InboxSaleDoc) & { by?: string };
    const st = state()!;
    if (st.inboxDone.includes(id)) {
      await patchDoc(tok, `${base}/inbox/${id}`, { status: 'done' });
      continue;
    }
    try {
      if (!Array.isArray(doc.items) || doc.items.length === 0) throw new Error('طلب فارغ');
      const actor = actorFor(doc, ownerUid, owner);
      let result: string;
      let productIds: number[] = [];
      if (doc.type === 'sale') result = await applySale(doc as InboxSaleDoc, actor);
      else if (doc.type === 'stock_in') {
        const applied = await applyStockIn(doc, actor);
        result = applied.result;
        productIds = applied.productIds;
      }
      else throw new Error('طلب غير معروف');
      saveState({ inboxDone: [...st.inboxDone.slice(-499), id] });
      await patchDoc(tok, `${base}/inbox/${id}`, {
        status: 'done',
        result,
        ...(doc.type === 'stock_in'
          ? {
              printProductIds: productIds,
              printStatus: doc.printLabels ? (productIds.length ? 'pending' : 'error') : 'none',
              ...(doc.printLabels && !productIds.length ? { printResult: 'لا توجد منتجات للطباعة' } : {}),
            }
          : {}),
      });
      done++;
    } catch (e) {
      await patchDoc(tok, `${base}/inbox/${id}`, { status: 'error', result: e instanceof Error ? e.message : String(e) }).catch(() => undefined);
    }
  }
  return done;
}

/** Print requests are independent from stock posting, so printer failures never repeat a purchase. */
async function processPrintQueue(tok: string, base: string, owner: SessionUser): Promise<number> {
  const pending = await queryEq(tok, base, 'inbox', 'printStatus', 'pending', 30);
  let printed = 0;
  for (const [id, raw] of pending) {
    const doc = raw as unknown as InboxDoc;
    if (doc.status !== 'done' || !Array.isArray(doc.printProductIds) || !doc.printProductIds.length) continue;
    try {
      await invokeAs(owner, 'print:labels', {
        items: [...new Set(doc.printProductIds)].map((productId) => ({ productId, copies: 1 })),
      });
      await patchDoc(tok, `${base}/inbox/${id}`, { printStatus: 'printed', printResult: 'أرسل الحاسوب الملصقات إلى الطابعة' });
      printed++;
    } catch (e) {
      await patchDoc(tok, `${base}/inbox/${id}`, {
        printStatus: 'error',
        printResult: e instanceof Error ? e.message : String(e),
      }).catch(() => undefined);
    }
  }
  return printed;
}

type FactoryResetResult = 'none' | 'done' | 'waiting';

/** The manager app can request a global reset; only the PC performs the local database wipe. */
async function processFactoryReset(tok: string, uid: string, owner: SessionUser): Promise<FactoryResetResult> {
  const base = `shops/${uid}`;
  const pending = await queryEq(tok, base, 'factoryResetRequests', 'status', 'pending', 1);
  const first = pending[0];
  if (!first) return 'none';
  const [id, raw] = first;
  const request = raw as unknown as FactoryResetRequest;
  if (request.requestedBy !== uid || request.confirmation !== FACTORY_RESET_CONFIRMATION) {
    await patchDoc(tok, `${base}/factoryResetRequests/${id}`, { status: 'error', error: 'طلب إعادة الضبط غير صالح أو لم يؤكده المدير' }).catch(() => undefined);
    return 'none';
  }
  try {
    await resetShopFromPhone(tok, uid, id, request as unknown as Record<string, unknown>, owner);
    return 'done';
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Leave it pending so a temporary network or printer-free reset failure retries next cycle.
    await patchDoc(tok, `${base}/factoryResetRequests/${id}`, { error: message }).catch(() => undefined);
    return 'waiting';
  }
}

let inboxBusy = false;
/** Fast path (every 30 s): only the inbox, so phone sales reach the PC quickly; a full sync follows when something arrived. */
async function pollInbox(): Promise<void> {
  if (inboxBusy || syncing || !cloudStatus().linked) return;
  inboxBusy = true;
  try {
    const t = await token();
    const owner = ownerUser();
    const reset = await processFactoryReset(t.idToken, t.uid, owner);
    if (reset === 'waiting') return;
    if (reset === 'done') {
      await syncNow();
      return;
    }
    const base = `shops/${t.uid}`;
    const n = await processInbox(t.idToken, base, t.uid, owner);
    await processPrintQueue(t.idToken, base, owner);
    if (n > 0) await syncNow();
  } catch {
    /* offline: next round */
  } finally {
    inboxBusy = false;
  }
}

/** For the worker-phone pairing (needs the owner's account). */
export async function ownerSession(): Promise<{ uid: string; idToken: string }> {
  const t = await token();
  return { uid: t.uid, idToken: t.idToken };
}

export async function syncNow(): Promise<CloudStatus> {
  if (syncing) {
    syncAgain = true;
    return cloudStatus();
  }
  if (soonTimer) {
    clearTimeout(soonTimer);
    soonTimer = null;
  }
  let st = state();
  if (!st?.uid || !readSecret(SECRET)) return cloudStatus();
  syncing = true;
  try {
    const t = await token();
    const base = `shops/${t.uid}`;
    const owner = ownerUser();
    const stamp = now().t;
    const today = isoDate();

    const reset = await processFactoryReset(t.idToken, t.uid, owner);
    if (reset === 'waiting') return cloudStatus();
    if (reset === 'done') st = state()!;

    // inbox first: phone purchases change stock that is uploaded right after
    await processInbox(t.idToken, base, t.uid, owner);
    await processPrintQueue(t.idToken, base, owner);

    const [dash, capital, workers] = await Promise.all([
      invokeAs<Dashboard>(owner, 'reports:dashboard'),
      invokeAs<CapitalReport>(owner, 'reports:capital'),
      invokeAs<Employee[]>(owner, 'employees:list', { includeInactive: false }),
    ]);
    const shop = getSetting<{ name: string; currency: string; decimals: number }>('shop');
    const cd: CloudDashboard = {
      updatedAt: stamp,
      shopName: shop?.name ?? '',
      currency: shop?.currency ?? 'DA',
      decimals: shop?.decimals ?? 2,
      today,
      todayCount: dash.todayCount,
      todayTotal: dash.todayTotal,
      todayProfit: dash.todayProfit,
      yesterdayTotal: dash.yesterdayTotal,
      last7: dash.last7,
      lowStock: dash.lowStock,
      outOfStock: dash.outOfStock,
      expiring: dash.expiring,
      totalDebts: dash.totalDebts,
      cashExpected: dash.cashExpected,
      stockCost: capital.stockCost,
      stockRetail: capital.stockRetail,
      workersPresent: workers.filter((w) => w.presentToday).length,
      workersTotal: workers.length,
    };
    const writes: Write[] = [
      { set: `${base}/state/dashboard`, data: cd as unknown as Record<string, unknown> },
      // what worker phones may read about the shop
      { set: `${base}/public/info`, data: { shopName: cd.shopName, currency: cd.currency, decimals: cd.decimals, updatedAt: stamp } },
    ];

    // reports: today + yesterday every time; the last 30 days on the first sync
    const days = st.lastSync ? [today, shiftDay(today, -1)] : Array.from({ length: 30 }, (_, i) => shiftDay(today, -i));
    for (const d of days) writes.push({ set: `${base}/days/${d}`, data: (await buildDay(owner, d, stamp)) as unknown as Record<string, unknown> });

    // workers + attendance (this month and the previous one)
    for (const w of workers) {
      const cw: CloudWorker = {
        id: w.id,
        name: w.name,
        payType: w.payType,
        dailyWage: w.fixedDaily,
        monthlySalary: w.monthlySalary,
        presentToday: w.presentToday,
        active: w.active,
        since: w.createdAt.slice(0, 10),
      };
      writes.push({ set: `${base}/workers/w${w.id}`, data: cw as unknown as Record<string, unknown> });
    }
    for (const month of [today.slice(0, 7), shiftDay(today.slice(0, 7) + '-01', -1).slice(0, 7)]) {
      const rows = getDb().prepare("SELECT employee_id AS id, day FROM attendance WHERE day LIKE ? || '-%' ORDER BY day").all(month) as { id: number; day: string }[];
      const map: Record<string, string[]> = {};
      for (const r of rows) (map[`w${r.id}`] ??= []).push(r.day);
      writes.push({ set: `${base}/attendance/${month}`, data: { month, workers: map } });
    }

    // AI key/model for the phone (only when changed)
    const cfg = geminiConfigForPhone();
    const hash = JSON.stringify(cfg);
    if (hash !== st.configHash) writes.push({ set: `${base}/private/config`, data: cfg as unknown as Record<string, unknown> });

    const pw = productWrites(base, st);
    writes.push(...pw.writes);
    // Keep the public catalog closed until its final upload batch is committed.
    // When disabling it, close reads in the first commit chunk before other sync writes.
    const catalogInfoWrite: Write = {
      set: `${base}/publicCatalog/info`,
      data: { enabled: st.customerCatalogEnabled === true && pw.catalogCursor < 0, shopName: cd.shopName, currency: cd.currency, decimals: cd.decimals, updatedAt: stamp },
    };
    if (st.customerCatalogEnabled === true) writes.push(catalogInfoWrite);
    else writes.unshift(catalogInfoWrite);
    await commit(t.idToken, writes);
    saveState({ lastSync: stamp, lastError: null, productsSince: pw.since, uploadCursor: pw.cursor, catalogUploadCursor: pw.catalogCursor, configHash: hash });
  } catch (e) {
    const msg =
      e instanceof CloudError && e.status === 403
        ? 'Firestore يرفض الكتابة: الصق قواعد الأمان (firestore.rules) في Firebase Console'
        : e instanceof Error
          ? e.message
          : String(e);
    saveState({ lastError: msg });
    if (e instanceof CloudError && e.status === 400 && /TOKEN|INVALID_REFRESH/i.test(e.message)) {
      tokens = null;
    }
  } finally {
    syncing = false;
    if (syncAgain) {
      syncAgain = false;
      syncSoon();
    }
  }
  return cloudStatus();
}

export function startCloudSync(): void {
  if (timer || !cloudStatus().linked) return;
  timer = setInterval(() => void syncNow().catch(() => undefined), INTERVAL_MS);
  inboxTimer = setInterval(() => void pollInbox(), 30_000);
  setTimeout(() => void syncNow().catch(() => undefined), 20_000);
}
