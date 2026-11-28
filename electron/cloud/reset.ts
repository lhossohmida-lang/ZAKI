// The manager-phone factory reset is executed by the linked PC, which owns the local SQLite database.
import { clearLocalBackups } from '../modules/backup';
import { audit, getDb, getSetting, setSetting } from '../db';
import { deleteSecret } from '../lib/secrets';
import { FACTORY_RESET_CONFIRMATION } from '../../shared/cloudConfig';
import type { SessionUser } from '../../shared/permissions';
import { CloudError, commit, listCollection, patchDoc } from './firebase';

async function deleteCollection(token: string, parent: string, collection: string): Promise<number> {
  let paths: string[];
  try {
    paths = await listCollection(token, parent, collection);
  } catch (e) {
    if (e instanceof CloudError && e.status === 404) return 0;
    throw e;
  }
  if (paths.length) await commit(token, paths.map((del) => ({ del })));
  return paths.length;
}

async function clearCloudShop(token: string, base: string, requestId: string): Promise<number> {
  let deleted = 0;
  // Firestore does not cascade deletes into subcollections.
  deleted += await deleteCollection(token, `${base}/publicCatalog/info`, 'items');
  for (const collection of ['state', 'days', 'products', 'public', 'workers', 'attendance', 'private', 'members', 'inbox', 'publicCatalog']) {
    deleted += await deleteCollection(token, base, collection);
  }
  const oldRequests = await listCollection(token, base, 'factoryResetRequests');
  const oldOnly = oldRequests.filter((path) => path !== `${base}/factoryResetRequests/${requestId}`);
  if (oldOnly.length) {
    await commit(token, oldOnly.map((del) => ({ del })));
    deleted += oldOnly.length;
  }
  return deleted;
}

function clearLocalShop(actor: SessionUser): void {
  const db = getDb();
  const reset = db.transaction(() => {
    // Delete dependants before the rows they reference. Admin accounts and printer/store setup stay available.
    for (const table of [
      'credit_transactions',
      'sale_returns',
      'sale_items',
      'purchase_items',
      'stock_movements',
      'cash_movements',
      'employee_payments',
      'attendance',
      'shifts',
      'purchases',
      'sales',
      'credit_customers',
      'expenses',
      'cash_sessions',
      'employees',
      'product_barcodes',
      'products',
      'audit_log',
    ]) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    db.prepare("DELETE FROM users WHERE role = 'worker'").run();
    db.prepare('DELETE FROM counters').run();
    db.prepare("INSERT INTO counters(name, value) VALUES ('receipt', 0)").run();
    db.prepare("DELETE FROM settings WHERE key NOT IN ('shop', 'printer', 'receipt_template', 'label_template', 'worker_default_permissions', 'cloud_state')").run();

    const cloud = getSetting<Record<string, unknown>>('cloud_state') ?? {};
    setSetting('cloud_state', {
      ...cloud,
      lastSync: null,
      lastError: null,
      productsSince: '',
      uploadCursor: 0,
      inboxDone: [],
      configHash: '',
      customerCatalogEnabled: false,
      catalogUploadCursor: -1,
    });
    setSetting('cloud_members', []);
    setSetting('ai_settings', { shareWithPhone: false });
    audit(actor.id, 'factory_reset', 'shop', null, { keepAdminAccounts: true, keepStoreAndPrinterSettings: true });
  });
  reset();
}

/** Clear the shop only after the owner confirmed from the manager phone. */
export async function resetShopFromPhone(token: string, uid: string, requestId: string, request: Record<string, unknown>, actor: SessionUser): Promise<void> {
  if (request.requestedBy !== uid || request.confirmation !== FACTORY_RESET_CONFIRMATION) {
    throw new Error('طلب إعادة الضبط غير صالح أو لم يؤكده المدير');
  }
  const base = `shops/${uid}`;
  const deletedCloudDocs = await clearCloudShop(token, base, requestId);
  clearLocalShop(actor);
  deleteSecret('gemini');
  clearLocalBackups();
  await patchDoc(token, `${base}/factoryResetRequests/${requestId}`, {
    status: 'done',
    completedAt: new Date().toISOString(),
    result: `اكتمل المسح؛ حُذف ${deletedCloudDocs} مستنداً من Firebase، وصُفّرت قاعدة الحاسوب وحُذفت النسخ الاحتياطية داخل مجلد ShopPOS.`,
    error: '',
  });
}
