// Domain types shared by main + renderer.
import type { Permission, Role } from './permissions';

// ───────────── paging ─────────────
/** Keyset page request: rows with id < cursor (or offset for aggregated reports). */
export interface PageRequest {
  cursor?: number | null;
  limit?: number;
}
export interface Page<T> {
  rows: T[];
  nextCursor: number | null;
}
export interface DateRange {
  from?: string; // YYYY-MM-DD
  to?: string; // YYYY-MM-DD
}

// ───────────── settings ─────────────
export interface ShopSettings {
  name: string;
  phone: string;
  address: string;
  currency: string;
  decimals: number;
  allowNegativeStock: boolean;
  expiryAlertDays: number;
}
export interface PrinterSettings {
  deviceName: string;
  paperWidthMm: number;
  copies: number;
  marginsMm: { top: number; right: number; bottom: number; left: number };
  bottomFeedMm: number;
  autoPrint: boolean;
}
export type ReceiptElementType = 'logo' | 'text' | 'meta' | 'items' | 'totals' | 'customer' | 'barcode' | 'divider';
export interface ReceiptElement {
  id: string;
  type: ReceiptElementType;
  x: number; // px from left edge of paper
  y: number; // px from top
  width: number;
  height: number; // measured in editor
  text?: string; // text elements; supports {shop.name} {shop.phone} {shop.address}
  color: string;
  fontSize: number;
  bold: boolean;
  align: 'right' | 'center' | 'left';
  visible: boolean;
  imageData?: string; // data: URL for logo
}
export interface ReceiptTemplate {
  version: 1;
  paperWidthMm: number;
  elements: ReceiptElement[];
}
export interface ReceiptData {
  receiptNo: string;
  date: string;
  cashier: string;
  items: { name: string; qty: number; unitPrice: number; total: number }[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  change: number;
  paymentMethod: 'cash' | 'credit' | 'mixed';
  customer: { name: string; phone: string; balance: number } | null;
}
// ───────────── sticky labels (price tags) ─────────────
export type LabelElementType = 'name' | 'price' | 'barcode' | 'text' | 'category' | 'expiry' | 'logo' | 'divider';
export interface LabelElement {
  id: string;
  type: LabelElementType;
  x: number; // px (96 dpi) from the label's left edge
  y: number;
  width: number;
  height: number;
  text?: string; // text elements; supports {shop.name} {shop.phone} {shop.address}
  color: string;
  fontSize: number;
  bold: boolean;
  align: 'right' | 'center' | 'left';
  visible: boolean;
  imageData?: string; // logo data URL
  showDigits?: boolean; // barcode: print the code under the bars
}
export interface LabelTemplate {
  version: 1;
  widthMm: number;
  heightMm: number;
  mode?: 'standard' | 'barcode_pair';
  /** label printer ('' = Windows default printer) */
  deviceName: string;
  /** after adding a product, ask whether to print its label */
  askOnCreate: boolean;
  elements: LabelElement[];
}
export interface LabelData {
  name: string;
  price: number;
  barcode: string;
  category: string;
  expiry: string | null;
}
export interface LabelPrintItem {
  productId: number;
  copies: number;
}
// ───────────── AI assistant ─────────────
export interface AiMessage {
  role: 'user' | 'assistant';
  text: string;
}
export interface AiSettings {
  hasKey: boolean;
  keyHint: string;
  shareWithPhone: boolean;
}
export interface PrinterInfo {
  name: string;
  displayName: string;
  isDefault: boolean;
}

// ───────────── auth / users / audit ─────────────
export interface AuthStatus {
  needsSetup: boolean;
  user: import('./permissions').SessionUser | null;
}
export interface UserRow {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  permissions: Permission[];
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}
export interface UserCreateInput {
  fullName: string;
  username: string;
  password: string;
  role: Role;
  permissions: Permission[];
}
export interface UserUpdateInput {
  id: number;
  fullName: string;
  username: string;
  role: Role;
  permissions: Permission[];
  active: boolean;
}
export interface AuditRow {
  id: number;
  userId: number | null;
  userName: string | null;
  action: string;
  entity: string;
  entityId: number | null;
  details: Record<string, unknown>;
  createdAt: string;
}
export interface AuditQuery extends PageRequest, DateRange {
  userId?: number | null;
  action?: string;
}

// ───────────── products / inventory ─────────────
export type ProductType = 'carton' | 'unit';
export type StockFilter = 'all' | 'low' | 'out' | 'expiring' | 'expired';
export interface Product {
  id: number;
  name: string;
  category: string;
  type: ProductType;
  barcode: string | null;
  barcodes: string[];
  unitsPerCarton: number;
  cartonPrice: number | null; // null = hidden (no cost permission)
  purchasePrice: number | null;
  sellingPrice: number;
  stock: number;
  minStock: number;
  expiry: string | null;
  isQuick: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface ProductInput {
  id?: number;
  name: string;
  category: string;
  type: ProductType;
  barcodes: string[];
  unitsPerCarton: number;
  cartonPrice: number;
  purchasePrice: number;
  sellingPrice: number;
  initialStock?: number; // create only, in units
  minStock: number;
  expiry: string | null;
  isQuick: boolean;
}
export interface ProductQuery extends PageRequest {
  search?: string;
  category?: string;
  filter?: StockFilter;
}
export interface InventoryCounts {
  all: number;
  low: number;
  out: number;
  expiring: number;
  expired: number;
}
export interface StockMovement {
  id: number;
  type: 'initial' | 'sale' | 'return' | 'purchase' | 'adjust';
  qty: number;
  stockAfter: number;
  refId: number | null;
  userName: string | null;
  note: string;
  createdAt: string;
}

// ───────────── sales ─────────────
export type PaymentMethod = 'cash' | 'credit' | 'mixed';
export interface SaleLineInput {
  productId: number;
  qty: number;
  unitPrice: number;
}
export interface SaleInput {
  items: SaleLineInput[];
  discount: number;
  method: 'cash' | 'credit';
  cashReceived: number; // cash: money handed over (≥ total). credit: part paid now.
  customerId?: number | null;
}
export interface SaleSummary {
  id: number;
  receiptNo: string;
  total: number;
  paid: number;
  changeGiven: number;
  paymentMethod: PaymentMethod;
  status: 'completed' | 'partial_return' | 'returned';
  returnedTotal: number;
  customerName: string | null;
  cashierName: string;
  itemsCount: number;
  profit: number | null;
  createdAt: string;
}
export interface SaleItemRow {
  id: number;
  productId: number;
  name: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  returnedQty: number;
}
export interface SaleDetail extends SaleSummary {
  subtotal: number;
  discount: number;
  costTotal: number | null;
  customerId: number | null;
  items: SaleItemRow[];
  returns: { id: number; amount: number; refundMethod: 'cash' | 'credit'; userName: string; createdAt: string; items: { name: string; qty: number }[] }[];
}
export interface SaleQuery extends PageRequest, DateRange {
  search?: string;
  cashierId?: number | null;
  method?: PaymentMethod | '';
}
export interface ReturnInput {
  saleId: number;
  items: { saleItemId: number; qty: number }[];
  refundMethod: 'cash' | 'credit';
}

// ───────────── credit ─────────────
export interface Customer {
  id: number;
  name: string;
  phone: string;
  note: string;
  totalDebt: number;
  creditLimit: number;
  createdAt: string;
  lastTxAt: string | null;
}
export interface CustomerInput {
  id?: number;
  name: string;
  phone: string;
  note: string;
  creditLimit: number;
}
export interface CustomerQuery extends PageRequest {
  search?: string;
  onlyDebt?: boolean;
}
export interface CreditTx {
  id: number;
  type: 'sale' | 'payment' | 'return' | 'adjust';
  amount: number;
  balanceAfter: number;
  saleId: number | null;
  receiptNo: string | null;
  userName: string | null;
  note: string;
  createdAt: string;
}

// ───────────── purchases ─────────────
export interface PurchaseLineInput {
  productId: number;
  cartons: number;
  units: number;
  unitCost: number;
  newSellingPrice?: number | null;
}
export interface PurchaseInput {
  supplier: string;
  note: string;
  items: PurchaseLineInput[];
  payFromCash: boolean;
}
export interface PurchaseSummary {
  id: number;
  supplier: string;
  total: number;
  note: string;
  userName: string | null;
  itemsCount: number;
  createdAt: string;
}
export interface PurchaseDetail extends PurchaseSummary {
  items: { productId: number; name: string; cartons: number; units: number; unitCost: number; lineTotal: number }[];
}

// ───────────── expenses ─────────────
export interface Expense {
  id: number;
  title: string;
  category: string;
  amount: number;
  note: string;
  userName: string | null;
  createdAt: string;
}
export interface ExpenseInput {
  title: string;
  category: string;
  amount: number;
  note: string;
  payFromCash: boolean;
}
export interface ExpenseQuery extends PageRequest, DateRange {
  search?: string;
}
export interface ExpensePage extends Page<Expense> {
  sum: number;
  count: number;
}

// ───────────── cash register ─────────────
export type CashMovementType =
  | 'sale'
  | 'refund'
  | 'credit_payment'
  | 'expense'
  | 'purchase'
  | 'deposit'
  | 'withdraw'
  | 'wage';
export interface CashSession {
  id: number;
  openedBy: string;
  openingAmount: number;
  openedAt: string;
  closedBy: string | null;
  expectedAmount: number | null;
  countedAmount: number | null;
  closedAt: string | null;
  note: string;
}
export interface CashStatus {
  session: CashSession | null;
  expected: number;
  totals: Record<CashMovementType, number>;
}
export interface CashMovement {
  id: number;
  sessionId: number | null;
  type: CashMovementType;
  amount: number;
  note: string;
  userName: string | null;
  createdAt: string;
}

// ───────────── employees ─────────────
export type PayType = 'hourly' | 'daily' | 'monthly';
export interface Employee {
  id: number;
  name: string;
  phone: string;
  payType: PayType;
  hourlyRate: number;
  fixedDaily: number;
  monthlySalary: number;
  active: boolean;
  openShiftId: number | null;
  openShiftStart: string | null;
  /** barcode printed on the worker's card (unique) */
  cardCode: string;
  /** scanned / marked present today */
  presentToday: boolean;
  createdAt: string;
}
export interface AttendanceScan {
  employeeId: number;
  name: string;
  day: string;
  /** true = was already recorded today (nothing changed) */
  already: boolean;
}
export interface AttendanceMonth {
  employeeId: number;
  month: string; // YYYY-MM
  days: string[]; // YYYY-MM-DD present
  since: string; // YYYY-MM-DD worker created
  today: string;
}
export interface EmployeeInput {
  id?: number;
  name: string;
  phone: string;
  payType: PayType;
  hourlyRate: number;
  fixedDaily: number;
  monthlySalary: number;
  active: boolean;
}
export interface Shift {
  id: number;
  employeeId: number;
  employeeName: string;
  clockIn: string;
  clockOut: string | null;
  hours: number | null;
}
export interface WageRow {
  employeeId: number;
  name: string;
  payType: PayType;
  hours: number;
  days: number;
  due: number;
  paid: number;
  balance: number;
}

// ───────────── reports ─────────────
export interface ReportSummary {
  salesCount: number;
  grossSales: number;
  returns: number;
  netSales: number;
  discounts: number;
  cost: number | null;
  grossProfit: number | null;
  expenses: number;
  wages: number;
  netProfit: number | null;
  creditSales: number;
  creditPayments: number;
  cashIn: number;
  purchases: number;
}
export interface CapitalReport {
  stockCost: number | null;
  stockRetail: number;
  expectedProfit: number | null;
  totalDebts: number;
  productsInStock: number;
  unitsInStock: number;
}
export interface DayRow {
  day: string;
  salesCount: number;
  total: number;
  profit: number | null;
}
export interface TopProductRow {
  productId: number;
  name: string;
  qty: number;
  total: number;
  profit: number | null;
}
export interface CashierRow {
  userId: number;
  name: string;
  salesCount: number;
  total: number;
}
export interface Dashboard {
  todayCount: number;
  todayTotal: number;
  todayProfit: number | null;
  yesterdayTotal: number;
  last7: DayRow[];
  lowStock: number;
  outOfStock: number;
  expiring: number;
  totalDebts: number | null;
  cashExpected: number | null;
  recentSales: SaleSummary[];
}
export type CsvKind = 'sales' | 'saleItems' | 'products' | 'expenses' | 'customers' | 'topProducts';

// ───────────── backup ─────────────
export interface BackupFile {
  name: string;
  size: number;
  createdAt: string;
}
