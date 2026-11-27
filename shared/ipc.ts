// IPC contract between renderer and main.
// Every handler returns IpcResult; renderer unwraps it (src/lib/api.ts).
import type { SessionUser } from './permissions';
import type * as T from './types';

export type { Page, PageRequest } from './types';

export interface CloudStatus {
  linked: boolean;
  email: string;
  lastSync: string | null;
  lastError: string | null;
  syncing: boolean;
  initialUploadDone: boolean;
  customerCatalogEnabled: boolean;
  customerCatalogReady: boolean;
  customerCatalogUrl: string;
}

export interface IpcError {
  code: 'UNAUTHENTICATED' | 'FORBIDDEN' | 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'INTERNAL';
  message: string;
}

export type IpcResult<R> = { ok: true; data: R } | { ok: false; error: IpcError };

export interface TableStat {
  name: string;
  rows: number;
}

export interface SystemInfo {
  appVersion: string;
  isDev: boolean;
  electron: string;
  chrome: string;
  node: string;
  sqlite: string;
  platform: string;
  arch: string;
  osRelease: string;
  dbPath: string;
  dbSizeBytes: number;
  schemaVersion: number;
  journalMode: string;
  tables: TableStat[];
  indexCount: number;
}

type C<A, R> = { args: A; result: R };

/** Channel → args/result map. */
export interface ApiChannels {
  // system / settings
  'system:info': C<void, SystemInfo>;
  'settings:get': C<{ key: string }, unknown>;
  'settings:set': C<{ key: string; value: unknown }, true>;

  // auth / users / audit
  'auth:status': C<void, T.AuthStatus>;
  'auth:setup': C<{ fullName: string; username: string; password: string }, SessionUser>;
  'auth:login': C<{ username: string; password: string }, SessionUser>;
  'auth:logout': C<void, true>;
  'auth:knownUsers': C<void, { username: string; fullName: string }[]>;
  /** reply to the "stay signed in?" card shown when closing: true/false = close, null = cancel */
  'app:clipboardText': C<void, string>;
  'app:closeAnswer': C<{ remember: boolean | null }, true>;
  'auth:changePassword': C<{ current: string; next: string }, true>;
  'users:list': C<void, T.UserRow[]>;
  'users:create': C<T.UserCreateInput, T.UserRow>;
  'users:update': C<T.UserUpdateInput, T.UserRow>;
  'users:resetPassword': C<{ id: number; password: string }, true>;
  'audit:list': C<T.AuditQuery, T.Page<T.AuditRow>>;

  // products / inventory
  'products:list': C<T.ProductQuery, T.Page<T.Product>>;
  'products:get': C<{ id: number }, T.Product>;
  'products:byBarcode': C<{ barcode: string }, T.Product | null>;
  'products:quick': C<void, T.Product[]>;
  'products:categories': C<void, string[]>;
  'products:save': C<T.ProductInput, T.Product>;
  'products:delete': C<{ id: number }, true>;
  'products:adjustStock': C<{ id: number; newStock: number; note: string }, T.Product>;
  'products:movements': C<{ id: number } & T.PageRequest, T.Page<T.StockMovement>>;
  'products:counts': C<void, T.InventoryCounts>;
  'products:newBarcode': C<void, string>;

  // sales
  'sales:create': C<T.SaleInput, T.SaleDetail>;
  'sales:list': C<T.SaleQuery, T.Page<T.SaleSummary>>;
  'sales:get': C<{ id: number }, T.SaleDetail>;
  'sales:return': C<T.ReturnInput, T.SaleDetail>;

  // credit
  'customers:list': C<T.CustomerQuery, T.Page<T.Customer>>;
  'customers:search': C<{ search: string }, T.Customer[]>;
  'customers:get': C<{ id: number }, T.Customer>;
  'customers:save': C<T.CustomerInput, T.Customer>;
  'customers:delete': C<{ id: number }, true>;
  'customers:ledger': C<{ id: number } & T.PageRequest, T.Page<T.CreditTx>>;
  'customers:pay': C<{ id: number; amount: number; note: string }, T.Customer>;
  'customers:adjust': C<{ id: number; amount: number; note: string }, T.Customer>;
  'customers:statementHtml': C<{ id: number }, string>;

  // purchases
  'purchases:create': C<T.PurchaseInput, T.PurchaseDetail>;
  'purchases:list': C<T.PageRequest & T.DateRange & { search?: string }, T.Page<T.PurchaseSummary>>;
  'purchases:get': C<{ id: number }, T.PurchaseDetail>;

  // expenses
  'expenses:list': C<T.ExpenseQuery, T.ExpensePage>;
  'expenses:create': C<T.ExpenseInput, T.Expense>;
  'expenses:delete': C<{ id: number }, true>;
  'expenses:categories': C<void, string[]>;

  // cash register
  'cash:status': C<void, T.CashStatus>;
  'cash:open': C<{ openingAmount: number; note: string }, T.CashStatus>;
  'cash:close': C<{ countedAmount: number; note: string }, T.CashSession>;
  'cash:move': C<{ type: 'deposit' | 'withdraw'; amount: number; note: string }, T.CashStatus>;
  'cash:movements': C<{ sessionId?: number | null } & T.PageRequest, T.Page<T.CashMovement>>;
  'cash:sessions': C<T.PageRequest, T.Page<T.CashSession>>;

  // employees
  'employees:list': C<{ includeInactive?: boolean }, T.Employee[]>;
  'employees:save': C<T.EmployeeInput, T.Employee>;
  'employees:clock': C<{ id: number }, T.Employee>;
  'employees:shifts': C<{ employeeId?: number | null } & T.PageRequest & T.DateRange, T.Page<T.Shift>>;
  'employees:wages': C<T.DateRange, T.WageRow[]>;
  'employees:newCard': C<{ id: number }, T.Employee>;
  'attendance:scan': C<{ code: string }, T.AttendanceScan>;
  'attendance:set': C<{ employeeId: number; day: string; present: boolean }, true>;
  'attendance:month': C<{ employeeId: number; month: string }, T.AttendanceMonth>;
  'employees:pay': C<{ id: number; amount: number; note: string; payFromCash: boolean } & T.DateRange, true>;

  // reports
  'reports:dashboard': C<void, T.Dashboard>;
  'reports:summary': C<T.DateRange, T.ReportSummary>;
  'reports:capital': C<void, T.CapitalReport>;
  'reports:byDay': C<T.DateRange & T.PageRequest, T.Page<T.DayRow>>;
  'reports:topProducts': C<T.DateRange & T.PageRequest, T.Page<T.TopProductRow>>;
  'reports:byCashier': C<T.DateRange, T.CashierRow[]>;
  'reports:exportCsv': C<{ kind: T.CsvKind } & T.DateRange, { path: string; rows: number } | null>;

  // printing
  'printers:list': C<void, T.PrinterInfo[]>;
  'print:receipt': C<{ saleId: number }, true>;
  'print:test': C<{ template?: T.ReceiptTemplate | null }, true>;
  'print:html': C<{ html: string; landscape?: boolean }, true>;
  'print:workerCards': C<{ ids: number[] }, { cards: number }>;
  'print:labels': C<{ items: T.LabelPrintItem[] }, { labels: number }>;
  'print:labelTest': C<{ template: T.LabelTemplate }, true>;

  // backup
  'cloud:status': C<void, CloudStatus>;
  'cloud:link': C<{ email: string; password: string; create: boolean }, CloudStatus>;
  'cloud:unlink': C<void, CloudStatus>;
  'cloud:syncNow': C<void, CloudStatus>;
  'cloud:setCustomerCatalog': C<{ enabled: boolean }, CloudStatus>;
  'cloud:workerPhones': C<void, { userId: number; username: string; fullName: string; active: boolean; paired: boolean; pairedAt: string | null }[]>;
  'cloud:pairWorker': C<{ userId: number }, { code: string; fullName: string }>;
  'cloud:unpairWorker': C<{ userId: number }, true>;
  'ai:settings': C<void, T.AiSettings>;
  'ai:saveSettings': C<{ apiKey?: string | null; shareWithPhone?: boolean }, T.AiSettings>;
  'ai:ask': C<{ history: T.AiMessage[]; question: string }, { answer: string; tools: string[]; model: string }>;
  'ai:transcribe': C<{ mimeType: string; audioBase64: string }, { text: string }>;
  'backup:export': C<void, { path: string } | null>;
  'backup:import': C<void, true | null>;
  'backup:list': C<void, T.BackupFile[]>;
  'backup:restoreAuto': C<{ name: string }, true>;
  'backup:openFolder': C<void, true>;
}

export type Channel = keyof ApiChannels;
