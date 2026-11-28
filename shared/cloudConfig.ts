// Firebase web config of the shop's project. These values are PUBLIC by design (they identify the
// project, they do not grant access): Firestore rules protect private shop data; the separate,
// sanitized publicCatalog collection is readable without sign-in only while the owner enables it.
// The Gemini API key is NOT here: it is a secret, entered in the app settings and stored encrypted.
export const FIREBASE = {
  apiKey: 'AIzaSyASTGkJVIVt3c8W0PaR61AzNcxiCJi1tXk',
  authDomain: 'lma-a80d9.firebaseapp.com',
  projectId: 'lma-a80d9',
  storageBucket: 'lma-a80d9.firebasestorage.app',
  messagingSenderId: '1041647129437',
  appId: '1:1041647129437:web:bb307cc9f607c3cf224eb4',
};

/**
 * Gemini models in order; the next one is tried when a model is overloaded (503/429), slow or retired (404).
 * "lite" first: ~1 s answers, correct tool calls, and the largest free daily quota.
 */
export const GEMINI_MODELS = ['gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'gemini-flash-latest', 'gemini-3.5-flash'];

// ───────────── shared cloud data shapes (PC writes, phone reads) ─────────────
export interface CloudDashboard {
  updatedAt: string; // local 'YYYY-MM-DD HH:MM:SS' of the PC
  shopName: string;
  currency: string;
  decimals: number;
  today: string;
  todayCount: number;
  todayTotal: number;
  todayProfit: number | null;
  yesterdayTotal: number;
  last7: { day: string; salesCount: number; total: number; profit: number | null }[];
  lowStock: number;
  outOfStock: number;
  expiring: number;
  totalDebts: number | null;
  cashExpected: number | null;
  stockCost: number | null;
  stockRetail: number;
  workersPresent: number;
  workersTotal: number;
}

export interface CloudDay {
  day: string;
  updatedAt: string;
  summary: Record<string, number | null>;
  topProducts: { name: string; qty: number; total: number; profit: number | null }[];
  byCashier: { name: string; salesCount: number; total: number }[];
  sales: { receiptNo: string; time: string; total: number; method: string; cashier: string; status: string }[];
}

export interface CloudProduct {
  id: number;
  name: string;
  category: string;
  type: 'carton' | 'unit';
  unitsPerCarton: number;
  barcode: string;
  barcodes: string[];
  price: number;
  cost: number;
  stock: number;
  minStock: number;
  expiry: string | null;
}

export interface CloudWorker {
  id: number;
  name: string;
  payType: string;
  dailyWage: number;
  monthlySalary: number;
  presentToday: boolean;
  active: boolean;
  since: string;
}

/** Public fields for the customer price lookup page. Never include cost or stock here. */
export interface CustomerCatalogInfo {
  enabled: boolean;
  shopName: string;
  currency: string;
  decimals: number;
  updatedAt: string;
}
export interface CustomerCatalogProduct {
  id: number;
  name: string;
  category: string;
  barcode: string;
  barcodes: string[];
  price: number;
}

/** Phone → PC request (collection shops/{uid}/inbox). */
export interface InboxStockLine {
  productId: number | null; // null = new product to create
  name: string;
  barcode: string;
  category: string;
  qty: number; // units
  unitCost: number;
  sellPrice: number | null; // new selling price (optional)
}
export interface InboxDoc {
  type: 'stock_in' | 'sale';
  status: 'pending' | 'done' | 'error';
  source: 'manual' | 'invoice';
  supplier: string;
  note: string;
  createdAt: string; // ISO
  items: InboxStockLine[];
  result?: string;
  purchaseId?: number;
  /** Ask the linked PC to print one current price/barcode label per product after applying this stock entry. */
  printLabels?: boolean;
  printStatus?: 'pending' | 'printed' | 'error' | 'none';
  printProductIds?: number[];
  printResult?: string;
}

/** Manager-phone request to clear this shop on the linked PC and in Firebase. */
export const FACTORY_RESET_CONFIRMATION = 'أوافق على مسح بيانات المحل';
export interface FactoryResetRequest {
  status: 'pending' | 'error' | 'done';
  confirmation: string;
  requestedBy: string;
  createdAt: string;
  completedAt?: string;
  result?: string;
  error?: string;
}

/** Phone sale (worker app): cash, current prices; becomes a real sale on the PC under the worker's name. */
export interface InboxSaleDoc {
  type: 'sale';
  status: 'pending' | 'done' | 'error';
  source: 'manual';
  supplier: string;
  note: string;
  createdAt: string; // ISO (phone clock)
  day: string; // YYYY-MM-DD (phone) — lets the worker list "my sales today" without a composite index
  by: string; // worker phone uid (rules check it)
  byName: string;
  items: { productId: number; name: string; qty: number; unitPrice: number }[];
  cashReceived: number;
  result?: string;
}
/** Pairing text in the QR code (SHOPPOS1:<base64url json>). */
export interface PairingPayload {
  v: 1;
  s: string; // shop = owner uid
  e: string;
  p: string;
  n: string; // shop name
  w: string; // worker name
}
