const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, getSetting } = require('./db');
const { sign, requireAuth, publicUser, USER_SELECT } = require('./auth');
const { getRate, startAutoRefresh } = require('./fx');
const approvals = require('./approvals');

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

const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- Auth ----------
const attempts = new Map(); // simple in-memory login throttle per IP
app.post('/api/auth/login', (req, res) => {
  const key = req.ip;
  const a = attempts.get(key) || { n: 0, until: 0 };
  if (a.until > Date.now()) throw httpError(429, 'Too many attempts. Try again in a few minutes.');
  const email = String(req.body.email || '').trim();
  const user = db.prepare(`${USER_SELECT} WHERE u.email = ?`).get(email);
  if (!user || !user.active || !bcrypt.compareSync(String(req.body.password || ''), user.password_hash)) {
    a.n += 1;
    if (a.n >= 8) { a.until = Date.now() + 5 * 60 * 1000; a.n = 0; }
    attempts.set(key, a);
    throw httpError(401, 'Wrong email or password');
  }
  attempts.delete(key);
  res.json({ token: sign(user), user: publicUser(user) });
});

app.use('/api', requireAuth);

app.get('/api/me', (req, res) => res.json({ user: publicUser(req.user) }));

app.post('/api/me/password', (req, res) => {
  const { current, next } = req.body;
  if (!bcrypt.compareSync(String(current || ''), req.user.password_hash)) throw httpError(400, 'Current password is wrong');
  if (String(next || '').length < 8) throw httpError(400, 'New password must be at least 8 characters');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(next, 10), req.user.id);
  res.json({ ok: true });
});

// Everything the client needs to render forms
app.get('/api/meta', (req, res) => {
  const base = getSetting('base_currency', 'INR');
  const enabled = getSetting('enabled_currencies', base).split(',').filter(Boolean);
  if (!enabled.includes(base)) enabled.unshift(base);
  const rates = Object.fromEntries(db.prepare('SELECT currency, rate_to_base FROM fx_rates').all().map((r) => [r.currency, r.rate_to_base]));
  const fxUpdated = db.prepare('SELECT MAX(updated_at) t FROM fx_rates').get().t;
  const c = approvals.pendingForUserClause(req.user);
  const pending = db.prepare(`SELECT COUNT(*) n FROM expenses e JOIN expense_approvals a ON a.expense_id = e.id WHERE ${c.sql}`).get(...c.params).n;
  res.json({
    company_name: getSetting('company_name', 'MysticMap'),
    base_currency: base,
    currencies: enabled.map((code) => ({ code, rate: code === base ? 1 : rates[code] ?? null })),
    fx_updated_at: fxUpdated,
    categories: db.prepare('SELECT id, name FROM categories WHERE active = 1 ORDER BY name').all(),
    departments: db.prepare('SELECT id, name FROM departments ORDER BY name').all(),
    users: ['admin', 'finance'].includes(req.user.role)
      ? db.prepare('SELECT id, name FROM users WHERE active = 1 ORDER BY name').all() : [],
    pending_approvals: pending,
    user: publicUser(req.user),
  });
});

app.get('/api/fx/rate', (req, res) => {
  const cur = String(req.query.currency || '').toUpperCase();
  res.json({ currency: cur, base: getSetting('base_currency'), rate: getRate(cur) });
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
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Receipt is too large (max ${getSetting('max_receipt_mb', '10')} MB)` });
  if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Up to 5 receipts per upload' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.status ? err.message : 'Something went wrong on the server' });
});

const PORT = Number(process.env.PORT || 3000);
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`${getSetting('company_name')} Expenses running on http://localhost:${PORT}`);
    if (process.env.FX_AUTO_REFRESH !== '0') startAutoRefresh();
  });
}

module.exports = app;
