const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'expenses.db');

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('employee','manager','finance','admin')),
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1
);

-- rate_to_base: how many units of the base currency 1 unit of this currency is worth
CREATE TABLE IF NOT EXISTS fx_rates (
  currency TEXT PRIMARY KEY,
  rate_to_base REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  category TEXT,
  merchant TEXT,
  expense_date TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount REAL NOT NULL,
  exchange_rate REAL NOT NULL,
  base_currency TEXT NOT NULL,
  base_amount REAL NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected','paid')),
  rule_id INTEGER REFERENCES approval_rules(id) ON DELETE SET NULL,
  submitted_at TEXT,
  decided_at TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_expenses_user ON expenses(user_id);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);

CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  original_name TEXT,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_receipts_expense ON receipts(expense_id);

-- Approval matrix: a rule matches on department / category / amount range (in base currency)
CREATE TABLE IF NOT EXISTS approval_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  category TEXT,
  min_amount REAL NOT NULL DEFAULT 0,
  max_amount REAL,
  priority INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS approval_rule_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id INTEGER NOT NULL REFERENCES approval_rules(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  approver_type TEXT NOT NULL CHECK (approver_type IN ('manager','role','user')),
  approver_role TEXT,
  approver_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Per-expense approval chain, snapshotted from the matching rule at submit time
CREATE TABLE IF NOT EXISTS expense_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  approver_type TEXT NOT NULL,
  approver_role TEXT,
  approver_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting','pending','approved','rejected','skipped')),
  acted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  acted_at TEXT,
  comment TEXT
);
CREATE INDEX IF NOT EXISTS idx_approvals_expense ON expense_approvals(expense_id);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON expense_approvals(status);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id INTEGER REFERENCES expenses(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

function seed() {
  const userCount = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (userCount > 0) return;

  const tx = db.transaction(() => {
    setSetting('company_name', process.env.COMPANY_NAME || 'MysticMap');
    setSetting('base_currency', process.env.BASE_CURRENCY || 'INR');
    setSetting('enabled_currencies', 'INR,USD,EUR,GBP,AED,SGD,AUD,CAD,JPY,CHF,THB,MYR');
    setSetting('max_receipt_mb', '10');

    for (const c of ['Travel', 'Meals', 'Accommodation', 'Local Conveyance', 'Office Supplies', 'Software', 'Client Entertainment', 'Training', 'Other']) {
      db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)').run(c);
    }
    const deptIds = {};
    for (const d of ['Engineering', 'Sales', 'Operations', 'Finance']) {
      deptIds[d] = db.prepare('INSERT INTO departments (name) VALUES (?)').run(d).lastInsertRowid;
    }

    // Fallback rates (1 unit = X INR). Replaced by live rates when the server can reach the FX API.
    const rates = { INR: 1, USD: 84.5, EUR: 89.0, GBP: 107.0, AED: 23.0, SGD: 63.0, AUD: 55.0, CAD: 60.0, JPY: 0.56, CHF: 96.0, THB: 2.45, MYR: 19.0 };
    for (const [cur, r] of Object.entries(rates)) {
      db.prepare("INSERT INTO fx_rates (currency, rate_to_base, source) VALUES (?, ?, 'seed')").run(cur, r);
    }

    const adminEmail = process.env.ADMIN_EMAIL || 'admin@mysticmap.com';
    const adminPass = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
    const adminId = db.prepare(`INSERT INTO users (name, email, password_hash, role, department_id) VALUES (?, ?, ?, 'admin', ?)`)
      .run('Administrator', adminEmail, bcrypt.hashSync(adminPass, 10), deptIds.Finance).lastInsertRowid;

    // Default approval matrix (amounts in base currency)
    const addRule = (name, min, max, steps, priority = 100) => {
      const id = db.prepare('INSERT INTO approval_rules (name, min_amount, max_amount, priority) VALUES (?, ?, ?, ?)').run(name, min, max, priority).lastInsertRowid;
      steps.forEach((s, i) => db.prepare('INSERT INTO approval_rule_steps (rule_id, step_order, approver_type, approver_role, approver_user_id) VALUES (?, ?, ?, ?, ?)')
        .run(id, i + 1, s.type, s.role || null, s.user || null));
    };
    addRule('Up to 10,000', 0, 10000, [{ type: 'manager' }]);
    addRule('10,000 to 50,000', 10000, 50000, [{ type: 'manager' }, { type: 'role', role: 'finance' }]);
    addRule('Above 50,000', 50000, null, [{ type: 'manager' }, { type: 'role', role: 'finance' }, { type: 'role', role: 'admin' }]);

    if (process.env.SEED_DEMO === '1') {
      const pw = bcrypt.hashSync('Demo123!', 10);
      const ins = db.prepare('INSERT INTO users (name, email, password_hash, role, department_id, manager_id) VALUES (?, ?, ?, ?, ?, ?)');
      const fin = ins.run('Farah Finance', 'finance@mysticmap.com', pw, 'finance', deptIds.Finance, adminId).lastInsertRowid;
      const mgr = ins.run('Maya Manager', 'manager@mysticmap.com', pw, 'manager', deptIds.Engineering, adminId).lastInsertRowid;
      ins.run('Eli Employee', 'employee@mysticmap.com', pw, 'employee', deptIds.Engineering, mgr);
      void fin;
    }
  });
  tx();
}
seed();

module.exports = { db, getSetting, setSetting, DATA_DIR };
