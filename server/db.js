// Database layer: PostgreSQL everywhere.
// - DATABASE_URL set (e.g. a free Neon database): uses a normal Postgres connection.
// - DATABASE_URL not set: uses PGlite, an embedded Postgres that stores its files in DATA_DIR. Good for local use.
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

let driver; // { query(sql, params) -> rows, tx(fn) }

// Accept the connection string the way it is often pasted: with quotes around it, or as Neon's "psql '...'" command.
function cleanUrl(raw) {
  let u = String(raw).trim();
  const m = /^psql\s+(.+)$/i.exec(u);
  if (m) u = m[1].trim();
  u = u.replace(/^['"]|['"]$/g, '');
  return u;
}

// Where we're connecting, without the password, for log messages
function describeUrl(u) {
  try { const x = new URL(cleanUrl(u)); return `${x.hostname}${x.pathname}`; } catch { return '(DATABASE_URL is not a valid postgresql:// address)'; }
}

async function connect() {
  if (process.env.DATABASE_URL) {
    const { Pool, types } = require('pg');
    types.setTypeParser(20, (v) => Number(v)); // int8 -> number
    types.setTypeParser(1700, (v) => Number(v)); // numeric -> number
    const url = cleanUrl(process.env.DATABASE_URL);
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    // Connections per server instance. With Neon, use the "pooled" connection string (host contains -pooler),
    // so many instances can share the database's connection limit.
    const pool = new Pool({
      connectionString: url,
      max: Number(process.env.DB_POOL_MAX || 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000, // a sleeping free Neon database can take a few seconds to wake
      ssl: local || /sslmode=disable/.test(url) ? false : { rejectUnauthorized: false },
    });
    pool.on('error', (e) => console.error('[db] idle client error', e.message));
    const run = (c) => async (sql, params = []) => (await c.query(sql, params)).rows;
    driver = {
      kind: 'postgres',
      query: run(pool),
      exec: (sql) => pool.query(sql),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const out = await fn(run(client));
          await client.query('COMMIT');
          return out;
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally { client.release(); }
      },
      // Run first-start setup in one transaction holding a transaction-level lock, so several instances
      // starting at once don't race. Transaction-level (not session) locks also work through Neon's pooler.
      async setup(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('SELECT pg_advisory_xact_lock(472911)');
          await fn(run(client), (sql) => client.query(sql));
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally { client.release(); }
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const pg = new PGlite(path.join(DATA_DIR, 'pgdata'));
    await pg.waitReady;
    const fix = (rows) => rows.map((r) => {
      for (const k of Object.keys(r)) if (typeof r[k] === 'bigint') r[k] = Number(r[k]);
      return r;
    });
    const run = (c) => async (sql, params = []) => fix((await c.query(sql, params)).rows);
    let chain = Promise.resolve(); // PGlite is single-connection: serialise transactions
    driver = {
      kind: 'pglite',
      query: run(pg),
      exec: (sql) => pg.exec(sql),
      tx(fn) {
        const p = chain.then(() => pg.transaction((t) => fn(run(t))));
        chain = p.catch(() => {});
        return p;
      },
      setup: (fn) => fn(run(pg), (sql) => pg.exec(sql)),
      close: () => pg.close(),
    };
  }
}

const q = (sql, params) => driver.query(sql, params);
const one = async (sql, params) => (await driver.query(sql, params))[0];
const tx = (fn) => driver.tx(fn);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS departments (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('employee','manager','finance','admin')),
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email));

CREATE TABLE IF NOT EXISTS categories (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE, active BOOLEAN NOT NULL DEFAULT TRUE);

-- rate_to_base: how many units of the base currency 1 unit of this currency is worth
CREATE TABLE IF NOT EXISTS fx_rates (
  currency TEXT PRIMARY KEY,
  rate_to_base DOUBLE PRECISION NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Approval matrix: a rule matches on department / category / amount range (in base currency)
CREATE TABLE IF NOT EXISTS approval_rules (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  category TEXT,
  min_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  max_amount DOUBLE PRECISION,
  priority INTEGER NOT NULL DEFAULT 100,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS approval_rule_steps (
  id SERIAL PRIMARY KEY,
  rule_id INTEGER NOT NULL REFERENCES approval_rules(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  approver_type TEXT NOT NULL CHECK (approver_type IN ('manager','role','user')),
  approver_role TEXT,
  approver_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  category TEXT,
  merchant TEXT,
  expense_date TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL,
  exchange_rate DOUBLE PRECISION NOT NULL,
  base_currency TEXT NOT NULL,
  base_amount DOUBLE PRECISION NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected','paid')),
  rule_id INTEGER REFERENCES approval_rules(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_expenses_user ON expenses(user_id);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, expense_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date DESC, id DESC);

-- Receipt images and PDFs: in the database (data), or in object storage (storage_key) when S3_BUCKET is set
CREATE TABLE IF NOT EXISTS receipts (
  id SERIAL PRIMARY KEY,
  expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  original_name TEXT,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_receipts_expense ON receipts(expense_id);
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS storage_key TEXT;
ALTER TABLE receipts ALTER COLUMN data DROP NOT NULL;

-- Per-expense approval chain, snapshotted from the matching rule at submit time
CREATE TABLE IF NOT EXISTS expense_approvals (
  id SERIAL PRIMARY KEY,
  expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  approver_type TEXT NOT NULL,
  approver_role TEXT,
  approver_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting','pending','approved','rejected','skipped')),
  acted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  acted_at TIMESTAMPTZ,
  comment TEXT
);
CREATE INDEX IF NOT EXISTS idx_approvals_expense ON expense_approvals(expense_id);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON expense_approvals(status);
CREATE INDEX IF NOT EXISTS idx_approvals_pending_user ON expense_approvals(approver_user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_approvals_pending_role ON expense_approvals(approver_role) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_approvals_acted_by ON expense_approvals(acted_by, acted_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  expense_id INTEGER REFERENCES expenses(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_expense ON audit_log(expense_id);
CREATE INDEX IF NOT EXISTS idx_users_manager ON users(manager_id);

-- Sign-in throttle, kept in the database so it works across several server instances
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

// Short-lived in-memory cache for settings, which are read on most requests.
// Entries expire after SETTINGS_TTL_MS so that, with several server instances, a change made on one reaches the others.
const SETTINGS_TTL_MS = Number(process.env.SETTINGS_TTL_MS || 30000);
const settingsCache = new Map(); // key -> { value, at }
async function getSetting(key, fallback = null, run = q) {
  const hit = settingsCache.get(key);
  if (hit && Date.now() - hit.at < SETTINGS_TTL_MS) return hit.value ?? fallback;
  const row = (await run('SELECT value FROM settings WHERE key = $1', [key]))[0];
  if (row) settingsCache.set(key, { value: row.value, at: Date.now() });
  return row ? row.value : fallback;
}
async function setSetting(key, value, run = q) {
  await run('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, String(value)]);
  settingsCache.set(key, { value: String(value), at: Date.now() });
}

async function seed(run) {
  const [{ c }] = await run('SELECT COUNT(*)::int AS c FROM users');
  if (c > 0) return;
  {
    await setSetting('company_name', process.env.COMPANY_NAME || 'MysticMap', run);
    await setSetting('base_currency', process.env.BASE_CURRENCY || 'INR', run);
    await setSetting('enabled_currencies', 'INR,USD,EUR,GBP,AED,SGD,AUD,CAD,JPY,CHF,THB,MYR', run);

    for (const name of ['Travel', 'Meals', 'Accommodation', 'Local Conveyance', 'Office Supplies', 'Software', 'Client Entertainment', 'Training', 'Other']) {
      await run('INSERT INTO categories (name) VALUES ($1) ON CONFLICT DO NOTHING', [name]);
    }
    const dept = {};
    for (const d of ['Engineering', 'Sales', 'Operations', 'Finance']) {
      dept[d] = (await run('INSERT INTO departments (name) VALUES ($1) RETURNING id', [d]))[0].id;
    }

    // Fallback rates (1 unit = X INR). Replaced by live rates when the server can reach the FX API.
    const rates = { INR: 1, USD: 84.5, EUR: 89.0, GBP: 107.0, AED: 23.0, SGD: 63.0, AUD: 55.0, CAD: 60.0, JPY: 0.56, CHF: 96.0, THB: 2.45, MYR: 19.0 };
    for (const [cur, r] of Object.entries(rates)) {
      await run("INSERT INTO fx_rates (currency, rate_to_base, source) VALUES ($1, $2, 'seed') ON CONFLICT DO NOTHING", [cur, r]);
    }

    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@mysticmap.com').toLowerCase();
    const adminPass = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
    const adminId = (await run(`INSERT INTO users (name, email, password_hash, role, department_id) VALUES ($1, $2, $3, 'admin', $4) RETURNING id`,
      ['Administrator', adminEmail, bcrypt.hashSync(adminPass, 10), dept.Finance]))[0].id;

    // Default approval matrix (amounts in base currency)
    const addRule = async (name, min, max, steps) => {
      const id = (await run('INSERT INTO approval_rules (name, min_amount, max_amount) VALUES ($1, $2, $3) RETURNING id', [name, min, max]))[0].id;
      for (let i = 0; i < steps.length; i++) {
        await run('INSERT INTO approval_rule_steps (rule_id, step_order, approver_type, approver_role) VALUES ($1, $2, $3, $4)', [id, i + 1, steps[i].type, steps[i].role || null]);
      }
    };
    await addRule('Up to 10,000', 0, 10000, [{ type: 'manager' }]);
    await addRule('10,000 to 50,000', 10000, 50000, [{ type: 'manager' }, { type: 'role', role: 'finance' }]);
    await addRule('Above 50,000', 50000, null, [{ type: 'manager' }, { type: 'role', role: 'finance' }, { type: 'role', role: 'admin' }]);

    if (process.env.SEED_DEMO === '1') {
      const pw = bcrypt.hashSync('Demo123!', 10);
      const ins = async (...v) => (await run('INSERT INTO users (name, email, password_hash, role, department_id, manager_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', v))[0].id;
      await ins('Farah Finance', 'finance@mysticmap.com', pw, 'finance', dept.Finance, adminId);
      const mgr = await ins('Maya Manager', 'manager@mysticmap.com', pw, 'manager', dept.Engineering, adminId);
      await ins('Eli Employee', 'employee@mysticmap.com', pw, 'employee', dept.Engineering, mgr);
    }
  }
}

// ADMIN_EMAIL / ADMIN_PASSWORD from the host's settings: whenever they change, (re)set that admin account.
// This is how to recover a forgotten admin password: put a new ADMIN_PASSWORD on Render and redeploy.
// Changing your password in the app still sticks, because the account is only reset when these values change.
async function applyAdminFromEnv(run) {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const pass = String(process.env.ADMIN_PASSWORD || '');
  if (!email || !pass) return;
  const crypto = require('crypto');
  const fingerprint = crypto.createHash('sha256').update(`${email}\n${pass}`).digest('hex');
  const last = (await run("SELECT value FROM settings WHERE key = 'admin_env_applied'"))[0];
  if (last && last.value === fingerprint) return;
  const hash = bcrypt.hashSync(pass, 10);
  const existing = (await run('SELECT id FROM users WHERE lower(email) = $1', [email]))[0];
  if (existing) {
    await run("UPDATE users SET password_hash = $1, role = 'admin', active = TRUE WHERE id = $2", [hash, existing.id]);
  } else {
    await run("INSERT INTO users (name, email, password_hash, role) VALUES ('Administrator', $1, $2, 'admin')", [email, hash]);
  }
  await run(`INSERT INTO settings (key, value) VALUES ('admin_env_applied', $1)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [fingerprint]);
  console.log(`[setup] admin account ${email} set from ADMIN_EMAIL / ADMIN_PASSWORD`);
}

let readyPromise;
function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await connect();
      // A free Neon database may be asleep: retry a few times before giving up
      for (let attempt = 1; ; attempt++) {
        try {
          await driver.setup(async (run, exec) => {
            await exec(SCHEMA);
            await seed(run);
            await applyAdminFromEnv(run);
          });
          break;
        } catch (e) {
          const where = process.env.DATABASE_URL ? describeUrl(process.env.DATABASE_URL) : 'built-in database';
          console.error(`[db] setup failed (attempt ${attempt}) on ${where}: ${e.code ? e.code + ' ' : ''}${e.message}`);
          if (attempt >= 5 || /password authentication|does not exist|invalid|syntax/i.test(e.message)) throw e;
          await new Promise((r) => setTimeout(r, attempt * 3000));
        }
      }
      console.log(`[db] connected (${driver.kind})`);
    })();
  }
  return readyPromise;
}

module.exports = { ready, q, one, tx, getSetting, setSetting, applyAdminFromEnv, DATA_DIR, close: () => driver && driver.close() };
