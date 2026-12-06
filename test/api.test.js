// End-to-end API test: run with `npm test`. Uses a throwaway database.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-exp-'));
process.env.DATA_DIR = tmp;
process.env.SEED_DEMO = '1';
process.env.ADMIN_PASSWORD = 'AdminPass123';
const app = require('../server/index');
const db = require('../server/db');

let server, base;
before(() => new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}/api`; r(); }); }));
after(async () => { server.close(); await db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function call(token, p, opts = {}) {
  const headers = { ...(token ? { Authorization: 'Bearer ' + token } : {}) };
  let body = opts.body;
  if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  const res = await fetch(base + p, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.arrayBuffer() };
}
const login = async (email, password) => (await call(null, '/auth/login', { body: { email, password } })).body.token;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function expenseForm(fields, withReceipt = true) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  if (withReceipt) fd.append('receipts', new Blob([PNG], { type: 'image/png' }), 'bill.png');
  return fd;
}

let admin, emp, mgr, fin;
test('login works and rejects bad passwords', async () => {
  assert.equal((await call(null, '/auth/login', { body: { email: 'admin@mysticmap.com', password: 'nope' } })).status, 401);
  admin = await login('admin@mysticmap.com', 'AdminPass123');
  emp = await login('employee@mysticmap.com', 'Demo123!');
  mgr = await login('manager@mysticmap.com', 'Demo123!');
  fin = await login('finance@mysticmap.com', 'Demo123!');
  assert.ok(admin && emp && mgr && fin);
  const meta = (await call(emp, '/meta')).body;
  assert.equal(meta.base_currency, 'INR');
  assert.ok(meta.currencies.find((c) => c.code === 'USD').rate > 0);
});

test('small INR expense needs only the manager', async () => {
  const r = await call(emp, '/expenses', { body: expenseForm({ title: 'Cab', expense_date: '2026-12-01', currency: 'INR', amount: 850, category: 'Local Conveyance', submit: 1 }) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const e = r.body.expense;
  assert.equal(e.status, 'pending');
  assert.equal(e.base_amount, 850);
  assert.equal((await call(fin, '/approvals')).body.expenses.length, 0);
  const pending = (await call(mgr, '/approvals')).body.expenses;
  assert.equal(pending.length, 1);
  assert.equal((await call(emp, `/expenses/${e.id}/decision`, { body: { decision: 'approve' } })).status, 403); // cannot self-approve
  const d = await call(mgr, `/expenses/${e.id}/decision`, { body: { decision: 'approve' } });
  assert.equal(d.body.expense.status, 'approved');
  const p = await call(fin, `/expenses/${e.id}/paid`, { body: { reference: 'NEFT123' } });
  assert.equal(p.body.expense.status, 'paid');
});

test('USD expense converts with rate and routes manager -> finance', async () => {
  const r = await call(emp, '/expenses', { body: expenseForm({ title: 'Conference ticket', expense_date: '2026-11-20', currency: 'USD', amount: 300, exchange_rate: 84, submit: 1 }) });
  const e = r.body.expense;
  assert.equal(e.exchange_rate, 84);
  assert.equal(e.base_amount, 25200);
  await call(mgr, `/expenses/${e.id}/decision`, { body: { decision: 'approve' } });
  assert.equal((await call(emp, `/expenses/${e.id}`)).body.expense.status, 'pending');
  assert.equal((await call(fin, '/approvals')).body.expenses.length, 1);
  const d = await call(fin, `/expenses/${e.id}/decision`, { body: { decision: 'approve' } });
  assert.equal(d.body.expense.status, 'approved');
});

test('rejection needs a reason, then employee can edit and resubmit', async () => {
  const e = (await call(emp, '/expenses', { body: expenseForm({ title: 'Hotel', expense_date: '2026-11-10', currency: 'EUR', amount: 700, submit: 1 }) })).body.expense;
  assert.ok(e.base_amount > 50000);
  const detail = (await call(emp, `/expenses/${e.id}`)).body;
  assert.equal(detail.chain.length, 3);
  assert.equal((await call(mgr, `/expenses/${e.id}/decision`, { body: { decision: 'reject' } })).status, 400);
  const rj = await call(mgr, `/expenses/${e.id}/decision`, { body: { decision: 'reject', comment: 'Missing hotel invoice' } });
  assert.equal(rj.body.expense.status, 'rejected');
  const up = await call(emp, `/expenses/${e.id}`, { method: 'PUT', body: expenseForm({ title: 'Hotel (3 nights)', expense_date: '2026-11-10', currency: 'EUR', amount: 400, submit: 1 }, false) });
  assert.equal(up.body.expense.status, 'pending');
  assert.equal((await call(emp, `/expenses/${e.id}`)).body.receipts.length, 1);
});

test('submit without receipt is blocked; receipts are private', async () => {
  const r = await call(emp, '/expenses', { body: expenseForm({ title: 'Lunch', expense_date: '2026-12-02', currency: 'INR', amount: 400, submit: 1 }, false) });
  assert.equal(r.status, 400);
  const own = (await call(emp, '/expenses')).body.expenses[0];
  const rec = (await call(emp, `/expenses/${own.id}`)).body.receipts[0];
  const img = await call(emp, `/receipts/${rec.id}`);
  assert.equal(img.status, 200);
  assert.equal(Buffer.from(img.body).length, PNG.length);
  const outsider = (await call(admin, '/admin/users', { body: { name: 'Other', email: 'other@mysticmap.com', password: 'Password1', role: 'employee' } })).body.user;
  assert.ok(outsider);
  const ot = await login('other@mysticmap.com', 'Password1');
  assert.equal((await call(ot, `/receipts/${rec.id}`)).status, 404);
});

test('department rule overrides generic rule; specific-person step', async () => {
  const meta = (await call(admin, '/meta')).body;
  const eng = meta.departments.find((d) => d.name === 'Engineering').id;
  const finUser = (await call(admin, '/admin/users')).body.users.find((u) => u.role === 'finance');
  const r = await call(admin, '/admin/rules', { body: { name: 'Eng software', department_id: eng, category: 'Software', min_amount: 0, steps: [{ approver_type: 'user', approver_user_id: finUser.id }] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const e = (await call(emp, '/expenses', { body: expenseForm({ title: 'IDE licence', expense_date: '2026-12-03', currency: 'INR', amount: 5000, category: 'Software', submit: 1 }) })).body.expense;
  assert.equal(e.rule_name, 'Eng software');
  assert.equal((await call(mgr, '/approvals')).body.expenses.filter((x) => x.id === e.id).length, 0);
  assert.equal((await call(fin, '/approvals')).body.expenses.filter((x) => x.id === e.id).length, 1);
});

test('finance can export CSV; employees cannot', async () => {
  assert.equal((await call(emp, '/expenses/export.csv')).status, 403);
  const r = await call(fin, '/expenses/export.csv');
  assert.equal(r.status, 200);
  const text = Buffer.from(r.body).toString('utf8');
  assert.match(text, /exchange_rate/);
  assert.match(text, /Conference ticket/);
});

test('admin manual FX override is used for new expenses', async () => {
  await call(admin, '/admin/fx/USD', { method: 'PUT', body: { rate_to_base: 90 } });
  const e = (await call(emp, '/expenses', { body: expenseForm({ title: 'SaaS', expense_date: '2026-12-03', currency: 'USD', amount: 10 }) })).body.expense;
  assert.equal(e.exchange_rate, 90);
  assert.equal(e.base_amount, 900);
  assert.equal(e.status, 'draft');
});

test('repeated wrong passwords lock that account only, and a later correct sign-in still works after unlock', async () => {
  for (let i = 0; i < 8; i++) {
    assert.equal((await call(null, '/auth/login', { body: { email: 'finance@mysticmap.com', password: 'wrong' } })).status, 401);
  }
  assert.equal((await call(null, '/auth/login', { body: { email: 'finance@mysticmap.com', password: 'Demo123!' } })).status, 429);
  // Someone else on the same network can still sign in
  assert.equal((await call(null, '/auth/login', { body: { email: 'manager@mysticmap.com', password: 'Demo123!' } })).status, 200);
  await db.q("UPDATE login_attempts SET locked_until = now() - interval '1 second'");
  assert.equal((await call(null, '/auth/login', { body: { email: 'finance@mysticmap.com', password: 'Demo123!' } })).status, 200);
});

test('admin login can be reset by changing ADMIN_EMAIL / ADMIN_PASSWORD and restarting', async () => {
  // Simulates the host restarting with new values: the same setup step runs on every start
  process.env.ADMIN_EMAIL = 'owner@mysticmap.com';
  process.env.ADMIN_PASSWORD = 'NewOwnerPass1';
  await db.applyAdminFromEnv(db.q);
  assert.equal((await call(null, '/auth/login', { body: { email: 'owner@mysticmap.com', password: 'NewOwnerPass1' } })).status, 200);
  // A password changed in the app survives a restart with the same values
  const t = await login('owner@mysticmap.com', 'NewOwnerPass1');
  assert.equal((await call(t, '/me/password', { body: { current: 'NewOwnerPass1', next: 'ChosenInApp1' } })).status, 200);
  await db.applyAdminFromEnv(db.q);
  assert.equal((await call(null, '/auth/login', { body: { email: 'owner@mysticmap.com', password: 'ChosenInApp1' } })).status, 200);
  // The original admin's password is reset when ADMIN_PASSWORD changes for that email
  process.env.ADMIN_EMAIL = 'admin@mysticmap.com';
  process.env.ADMIN_PASSWORD = 'Recovered123';
  await db.applyAdminFromEnv(db.q);
  assert.equal((await call(null, '/auth/login', { body: { email: 'admin@mysticmap.com', password: 'Recovered123' } })).status, 200);
});
