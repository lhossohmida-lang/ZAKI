import type Database from 'better-sqlite3';

// Append-only. Never edit a shipped migration; add a new one.
// Version tracked in PRAGMA user_version.
// Dates: TEXT 'YYYY-MM-DD HH:MM:SS' local time → date() / range filters use indexes.
// Money: REAL rounded to 2 decimals in code.

const NOW = "(datetime('now','localtime'))";

const V1 = /* sql */ `
-- ───────────── users & permissions ─────────────
CREATE TABLE users (
  id               INTEGER PRIMARY KEY,
  username         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  full_name        TEXT    NOT NULL DEFAULT '',
  password_hash    TEXT    NOT NULL,
  role             TEXT    NOT NULL CHECK (role IN ('admin','worker')),
  permissions_json TEXT    NOT NULL DEFAULT '[]',
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT    NOT NULL DEFAULT ${NOW},
  last_login_at    TEXT
);

-- ───────────── products ─────────────
-- type 'carton': bought by carton, sold by unit (units_per_carton > 1)
-- type 'unit'  : bought and sold by unit
-- stock always in units; purchase_price = weighted-average cost per unit
CREATE TABLE products (
  id               INTEGER PRIMARY KEY,
  name             TEXT    NOT NULL COLLATE NOCASE,
  category         TEXT    NOT NULL DEFAULT '',
  type             TEXT    NOT NULL CHECK (type IN ('carton','unit')),
  barcode          TEXT,
  units_per_carton INTEGER NOT NULL DEFAULT 1 CHECK (units_per_carton >= 1),
  carton_price     REAL    NOT NULL DEFAULT 0,
  purchase_price   REAL    NOT NULL DEFAULT 0,
  selling_price    REAL    NOT NULL DEFAULT 0,
  stock            REAL    NOT NULL DEFAULT 0,
  min_stock        REAL    NOT NULL DEFAULT 0,
  expiry           TEXT,
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT    NOT NULL DEFAULT ${NOW},
  updated_at       TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE UNIQUE INDEX ux_products_name_active ON products(name) WHERE active = 1;
CREATE INDEX ix_products_active_id   ON products(active, id);
CREATE INDEX ix_products_category    ON products(category, id);
CREATE INDEX ix_products_barcode     ON products(barcode);
CREATE INDEX ix_products_expiry      ON products(expiry) WHERE expiry IS NOT NULL;

-- every barcode (primary + extras) → one product; PK = no duplicates anywhere
CREATE TABLE product_barcodes (
  barcode    TEXT    PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX ix_product_barcodes_product ON product_barcodes(product_id);

-- ───────────── credit customers ─────────────
CREATE TABLE credit_customers (
  id           INTEGER PRIMARY KEY,
  name         TEXT    NOT NULL,
  phone        TEXT    NOT NULL DEFAULT '',
  note         TEXT    NOT NULL DEFAULT '',
  total_debt   REAL    NOT NULL DEFAULT 0,
  credit_limit REAL    NOT NULL DEFAULT 0,   -- 0 = no limit
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_customers_name ON credit_customers(name);
CREATE INDEX ix_customers_debt ON credit_customers(total_debt) WHERE total_debt > 0;

-- ───────────── sales ─────────────
CREATE TABLE sales (
  id             INTEGER PRIMARY KEY,
  receipt_no     TEXT    NOT NULL UNIQUE,
  subtotal       REAL    NOT NULL,
  discount       REAL    NOT NULL DEFAULT 0,
  total          REAL    NOT NULL,
  paid           REAL    NOT NULL DEFAULT 0,    -- cash part
  change_given   REAL    NOT NULL DEFAULT 0,
  cost_total     REAL    NOT NULL DEFAULT 0,    -- for profit
  returned_total REAL    NOT NULL DEFAULT 0,
  payment_method TEXT    NOT NULL CHECK (payment_method IN ('cash','credit','mixed')),
  status         TEXT    NOT NULL DEFAULT 'completed'
                         CHECK (status IN ('completed','partial_return','returned')),
  customer_id    INTEGER REFERENCES credit_customers(id),
  cashier_id     INTEGER NOT NULL REFERENCES users(id),
  created_at     TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_sales_created  ON sales(created_at);
CREATE INDEX ix_sales_cashier  ON sales(cashier_id, created_at);
CREATE INDEX ix_sales_customer ON sales(customer_id) WHERE customer_id IS NOT NULL;

CREATE TABLE sale_items (
  id           INTEGER PRIMARY KEY,
  sale_id      INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id   INTEGER NOT NULL REFERENCES products(id),
  name         TEXT    NOT NULL,                -- snapshot at sale time
  qty          REAL    NOT NULL,
  unit_price   REAL    NOT NULL,
  unit_cost    REAL    NOT NULL,
  line_total   REAL    NOT NULL,
  returned_qty REAL    NOT NULL DEFAULT 0
);
CREATE INDEX ix_sale_items_sale    ON sale_items(sale_id);
CREATE INDEX ix_sale_items_product ON sale_items(product_id);

CREATE TABLE sale_returns (
  id            INTEGER PRIMARY KEY,
  sale_id       INTEGER NOT NULL REFERENCES sales(id),
  user_id       INTEGER NOT NULL REFERENCES users(id),
  amount        REAL    NOT NULL,
  cost_amount   REAL    NOT NULL,
  refund_method TEXT    NOT NULL CHECK (refund_method IN ('cash','credit')),
  items_json    TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_returns_created ON sale_returns(created_at);
CREATE INDEX ix_returns_sale    ON sale_returns(sale_id);

-- amount > 0 increases debt, < 0 decreases it
CREATE TABLE credit_transactions (
  id            INTEGER PRIMARY KEY,
  customer_id   INTEGER NOT NULL REFERENCES credit_customers(id),
  type          TEXT    NOT NULL CHECK (type IN ('sale','payment','return','adjust')),
  amount        REAL    NOT NULL,
  balance_after REAL    NOT NULL,
  sale_id       INTEGER REFERENCES sales(id),
  user_id       INTEGER REFERENCES users(id),
  note          TEXT    NOT NULL DEFAULT '',
  created_at    TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_credit_tx_customer ON credit_transactions(customer_id, id);
CREATE INDEX ix_credit_tx_created  ON credit_transactions(created_at);

-- ───────────── purchases ─────────────
CREATE TABLE purchases (
  id         INTEGER PRIMARY KEY,
  supplier   TEXT    NOT NULL DEFAULT '',
  total      REAL    NOT NULL,
  note       TEXT    NOT NULL DEFAULT '',
  user_id    INTEGER REFERENCES users(id),
  created_at TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_purchases_created ON purchases(created_at);

CREATE TABLE purchase_items (
  id          INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  cartons     REAL    NOT NULL DEFAULT 0,
  units       REAL    NOT NULL,                 -- total units received
  unit_cost   REAL    NOT NULL,
  line_total  REAL    NOT NULL
);
CREATE INDEX ix_purchase_items_purchase ON purchase_items(purchase_id);
CREATE INDEX ix_purchase_items_product  ON purchase_items(product_id);

-- ───────────── expenses ─────────────
CREATE TABLE expenses (
  id         INTEGER PRIMARY KEY,
  title      TEXT    NOT NULL,
  category   TEXT    NOT NULL DEFAULT '',
  amount     REAL    NOT NULL,
  note       TEXT    NOT NULL DEFAULT '',
  user_id    INTEGER REFERENCES users(id),
  created_at TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_expenses_created ON expenses(created_at);

-- ───────────── cash register ─────────────
CREATE TABLE cash_sessions (
  id              INTEGER PRIMARY KEY,
  opened_by       INTEGER NOT NULL REFERENCES users(id),
  opening_amount  REAL    NOT NULL DEFAULT 0,
  opened_at       TEXT    NOT NULL DEFAULT ${NOW},
  closed_by       INTEGER REFERENCES users(id),
  expected_amount REAL,
  counted_amount  REAL,
  closed_at       TEXT,
  note            TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX ix_cash_sessions_open ON cash_sessions(closed_at);

-- amount signed: + in, - out
CREATE TABLE cash_movements (
  id         INTEGER PRIMARY KEY,
  session_id INTEGER REFERENCES cash_sessions(id),
  type       TEXT    NOT NULL CHECK (type IN ('sale','refund','credit_payment','expense','purchase','deposit','withdraw','wage')),
  amount     REAL    NOT NULL,
  ref_id     INTEGER,
  note       TEXT    NOT NULL DEFAULT '',
  user_id    INTEGER REFERENCES users(id),
  created_at TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_cash_mov_session ON cash_movements(session_id);
CREATE INDEX ix_cash_mov_created ON cash_movements(created_at);

-- ───────────── employees ─────────────
CREATE TABLE employees (
  id             INTEGER PRIMARY KEY,
  name           TEXT    NOT NULL,
  phone          TEXT    NOT NULL DEFAULT '',
  pay_type       TEXT    NOT NULL CHECK (pay_type IN ('hourly','daily','monthly')),
  hourly_rate    REAL    NOT NULL DEFAULT 0,
  fixed_daily    REAL    NOT NULL DEFAULT 0,
  monthly_salary REAL    NOT NULL DEFAULT 0,
  user_id        INTEGER REFERENCES users(id),
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT    NOT NULL DEFAULT ${NOW}
);

CREATE TABLE shifts (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  clock_in    TEXT    NOT NULL,
  clock_out   TEXT,
  note        TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX ix_shifts_employee ON shifts(employee_id, clock_in);
CREATE INDEX ix_shifts_open     ON shifts(employee_id) WHERE clock_out IS NULL;

CREATE TABLE employee_payments (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  amount      REAL    NOT NULL,
  period_from TEXT,
  period_to   TEXT,
  note        TEXT    NOT NULL DEFAULT '',
  user_id     INTEGER REFERENCES users(id),
  created_at  TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_emp_payments_employee ON employee_payments(employee_id, created_at);

-- ───────────── settings, counters, audit ─────────────
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE counters (
  name  TEXT    PRIMARY KEY,
  value INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER REFERENCES users(id),
  action       TEXT    NOT NULL,
  entity       TEXT    NOT NULL DEFAULT '',
  entity_id    INTEGER,
  details_json TEXT    NOT NULL DEFAULT '{}',
  created_at   TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_audit_created ON audit_log(created_at);
CREATE INDEX ix_audit_user    ON audit_log(user_id, id);
CREATE INDEX ix_audit_action  ON audit_log(action, id);
`;

const V2 = /* sql */ `
-- quick-sale buttons + Arabic-normalized search key
ALTER TABLE products ADD COLUMN is_quick   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN search_key TEXT    NOT NULL DEFAULT '';
CREATE INDEX ix_products_quick ON products(id) WHERE is_quick = 1 AND active = 1;
CREATE INDEX ix_products_stock ON products(active, stock);

-- every stock change, for inventory history
CREATE TABLE stock_movements (
  id          INTEGER PRIMARY KEY,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  type        TEXT    NOT NULL CHECK (type IN ('initial','sale','return','purchase','adjust')),
  qty         REAL    NOT NULL,          -- signed
  stock_after REAL    NOT NULL,
  ref_id      INTEGER,
  user_id     INTEGER REFERENCES users(id),
  note        TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL DEFAULT ${NOW}
);
CREATE INDEX ix_stock_mov_product ON stock_movements(product_id, id);
CREATE INDEX ix_stock_mov_created ON stock_movements(created_at);

CREATE INDEX ix_expenses_category ON expenses(category);
CREATE INDEX ix_purchases_supplier ON purchases(supplier);
CREATE INDEX ix_shifts_clock_in ON shifts(clock_in);
CREATE INDEX ix_emp_payments_created ON employee_payments(created_at);
`;

// V3: worker cards (unique barcode per worker) + daily attendance (one row per worker per day).
const V3 = /* sql */ `
ALTER TABLE employees ADD COLUMN card_code TEXT;
CREATE UNIQUE INDEX ux_employees_card ON employees(card_code) WHERE card_code IS NOT NULL;

CREATE TABLE attendance (
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  day         TEXT    NOT NULL,             -- YYYY-MM-DD (local)
  at          TEXT    NOT NULL DEFAULT ${NOW},
  source      TEXT    NOT NULL DEFAULT 'card' CHECK (source IN ('card','manual','shift')),
  PRIMARY KEY (employee_id, day)
) WITHOUT ROWID;
CREATE INDEX ix_attendance_day ON attendance(day);

-- history: every day with a clock-in counts as a day worked
INSERT OR IGNORE INTO attendance(employee_id, day, at, source)
  SELECT employee_id, date(clock_in), MIN(clock_in), 'shift' FROM shifts GROUP BY employee_id, date(clock_in);
`;

const MIGRATIONS: string[] = [V1, V2, V3];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function migrate(db: Database.Database): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current > MIGRATIONS.length) {
    throw new Error(
      `قاعدة البيانات أحدث من البرنامج (v${current} > v${MIGRATIONS.length}). حدّث البرنامج.`,
    );
  }
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}
