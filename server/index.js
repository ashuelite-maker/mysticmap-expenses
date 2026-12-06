const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { q, one, getSetting } = db;
const { sign, requireAuth, publicUser, USER_SELECT } = require('./auth');
const { getRate, startAutoRefresh, refreshIfStale } = require('./fx');
const approvals = require('./approvals');
const storage = require('./storage');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(self)');
  next();
});

// Wait for the database before serving the API
app.use('/api', (req, res, next) => db.ready().then(() => next(), next));

const httpError = (status, message) => Object.assign(new Error(message), { status });

app.get('/api/health', async (req, res) => { await one('SELECT 1'); res.json({ ok: true }); });

// ---------- Auth ----------
// Sign-in throttle, stored in the database so it holds across server instances.
// Per account: 8 wrong passwords lock that email for 5 minutes. Per IP: 50, so one office network sharing an IP isn't locked out by one person.
const LIMITS = { email: 8, ip: 50 };
async function checkLocked(keys) {
  const row = await one('SELECT 1 FROM login_attempts WHERE key = ANY($1) AND locked_until > now() LIMIT 1', [keys]);
  if (row) throw httpError(429, 'Too many attempts. Try again in a few minutes.');
}
async function recordFailure(key, limit) {
  await q(`INSERT INTO login_attempts (key, failures, updated_at) VALUES ($1, 1, now())
    ON CONFLICT (key) DO UPDATE SET
      failures = CASE WHEN login_attempts.updated_at < now() - interval '15 minutes' THEN 1 ELSE login_attempts.failures + 1 END,
      updated_at = now()`, [key]);
  await q(`UPDATE login_attempts SET locked_until = now() + interval '5 minutes', failures = 0 WHERE key = $1 AND failures >= $2`, [key, limit]);
}

app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const keys = { email: `email:${email}`, ip: `ip:${req.ip}` };
  await checkLocked([keys.email, keys.ip]);
  const user = await one(`${USER_SELECT} WHERE lower(u.email) = $1`, [email]);
  if (!user || !user.active || !bcrypt.compareSync(String(req.body.password || ''), user.password_hash)) {
    await recordFailure(keys.email, LIMITS.email);
    await recordFailure(keys.ip, LIMITS.ip);
    throw httpError(401, 'Wrong email or password');
  }
  await q('DELETE FROM login_attempts WHERE key = $1', [keys.email]);
  if (Math.random() < 0.01) q("DELETE FROM login_attempts WHERE updated_at < now() - interval '1 day'").catch(() => {});
  res.json({ token: await sign(user), user: publicUser(user) });
});

app.use('/api', requireAuth);

app.get('/api/me', (req, res) => res.json({ user: publicUser(req.user) }));

app.post('/api/me/password', async (req, res) => {
  const { current, next } = req.body;
  if (!bcrypt.compareSync(String(current || ''), req.user.password_hash)) throw httpError(400, 'Current password is wrong');
  if (String(next || '').length < 8) throw httpError(400, 'New password must be at least 8 characters');
  await q('UPDATE users SET password_hash = $1 WHERE id = $2', [bcrypt.hashSync(next, 10), req.user.id]);
  res.json({ ok: true });
});

// Everything the client needs to render forms
let lastStaleCheck = 0;
app.get('/api/meta', async (req, res) => {
  if (process.env.FX_AUTO_REFRESH !== '0' && Date.now() - lastStaleCheck > 10 * 60 * 1000) {
    lastStaleCheck = Date.now();
    refreshIfStale().catch(() => {}); // free hosts sleep, so also refresh rates when someone opens the app
  }
  const base = await getSetting('base_currency', 'INR');
  const enabled = (await getSetting('enabled_currencies', base)).split(',').filter(Boolean);
  if (!enabled.includes(base)) enabled.unshift(base);
  const rates = Object.fromEntries((await q('SELECT currency, rate_to_base FROM fx_rates')).map((r) => [r.currency, r.rate_to_base]));
  const fx = await one('SELECT MAX(updated_at) AS t FROM fx_rates');
  const c = approvals.pendingForUserClause(req.user);
  const pending = (await one(`SELECT COUNT(*)::int AS n FROM expenses e JOIN expense_approvals a ON a.expense_id = e.id WHERE ${c.sql}`, c.params)).n;
  res.json({
    company_name: await getSetting('company_name', 'MysticMap'),
    base_currency: base,
    currencies: enabled.map((code) => ({ code, rate: code === base ? 1 : rates[code] ?? null })),
    fx_updated_at: fx && fx.t,
    categories: await q('SELECT id, name FROM categories WHERE active ORDER BY name'),
    departments: await q('SELECT id, name FROM departments ORDER BY name'),
    users: ['admin', 'finance'].includes(req.user.role) ? await q('SELECT id, name FROM users WHERE active ORDER BY name') : [],
    pending_approvals: pending,
    user: publicUser(req.user),
  });
});

app.get('/api/fx/rate', async (req, res) => {
  const cur = String(req.query.currency || '').toUpperCase();
  res.json({ currency: cur, base: await getSetting('base_currency'), rate: await getRate(cur) });
});

app.use('/api', require('./routes/expenses'));
app.use('/api/admin', require('./routes/admin'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ---------- Frontend (PWA) ----------
const PUBLIC = path.join(__dirname, '..', 'public');
app.use(express.static(PUBLIC, {
  setHeaders: (res, p) => { if (p.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache'); },
}));
app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(PUBLIC, 'index.html')));

// ---------- Errors ----------
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Receipt is too large (max ${process.env.MAX_RECEIPT_MB || 10} MB)` });
  if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Up to 5 receipts per upload' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.status ? err.message : 'Something went wrong on the server' });
});

const PORT = Number(process.env.PORT || 3000);
if (require.main === module) {
  db.ready().then(async () => {
    const server = app.listen(PORT, () => console.log(`MysticMap Expenses running on http://localhost:${PORT}`));
    if (process.env.FX_AUTO_REFRESH !== '0') startAutoRefresh();
    if (process.env.DATABASE_URL && !storage.enabled()) {
      console.warn('[storage] S3_BUCKET is not set: bill files are stored in the database. Set up Cloudflare R2 for production (see README).');
    }
    // Finish requests in flight before exiting when the host restarts or scales down this instance
    const stop = () => {
      server.close(() => db.close().finally(() => process.exit(0)));
      setTimeout(() => process.exit(0), 10000).unref();
    };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  }).catch((e) => { console.error('Could not start: database connection failed.', e.message); process.exit(1); });
}

module.exports = app;
