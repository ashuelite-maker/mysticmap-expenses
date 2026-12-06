const express = require('express');
const multer = require('multer');
const { q, one, tx, getSetting } = require('../db');
const { requireRole } = require('../auth');
const { getRate } = require('../fx');
const approvals = require('../approvals');
const storage = require('../storage');

const router = express.Router();

const MAX_MB = Number(process.env.MAX_RECEIPT_MB || 10);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 5 },
  fileFilter: (req, file, cb) => {
    const ok = /^image\//.test(file.mimetype) || file.mimetype === 'application/pdf';
    cb(ok ? null : Object.assign(new Error('Receipts must be images or PDF files'), { status: 400 }), ok);
  },
});

const httpError = (status, message) => Object.assign(new Error(message), { status });
const round2 = (n) => Math.round(n * 100) / 100;

// Collects positional parameters for dynamic SQL
function params(start = []) {
  const list = [...start];
  return { list, add: (v) => { list.push(v); return '$' + list.length; } };
}

const EXPENSE_COLS = `e.*, u.name AS employee, u.email AS employee_email, d.name AS department, u.department_id,
    u.manager_id AS employee_manager_id, r.name AS rule_name,
    (SELECT COUNT(*)::int FROM receipts rc WHERE rc.expense_id = e.id) AS receipt_count`;
const EXPENSE_FROM = `FROM expenses e JOIN users u ON u.id = e.user_id
  LEFT JOIN departments d ON d.id = u.department_id
  LEFT JOIN approval_rules r ON r.id = e.rule_id`;
const EXPENSE_SELECT = `SELECT ${EXPENSE_COLS} ${EXPENSE_FROM}`;

const getExpense = (id, run = q) => run(`${EXPENSE_SELECT} WHERE e.id = $1`, [id]).then((r) => r[0]);

async function canView(user, e) {
  if (!e) return false;
  if (e.user_id === user.id || ['admin', 'finance'].includes(user.role)) return true;
  if (e.employee_manager_id === user.id) return true;
  return !!(await one(`SELECT 1 FROM expense_approvals WHERE expense_id = $1 AND
      ((approver_type IN ('manager','user') AND approver_user_id = $2) OR (approver_type = 'role' AND approver_role = $3) OR acted_by = $2)`,
  [e.id, user.id, user.role]));
}

async function parseExpenseFields(body) {
  const title = String(body.title || '').trim();
  const currency = String(body.currency || '').trim().toUpperCase();
  const amount = Number(body.amount);
  const expense_date = String(body.expense_date || '').trim();
  if (!title) throw httpError(400, 'Title is required');
  if (title.length > 200) throw httpError(400, 'Title is too long');
  if (!/^[A-Z]{3}$/.test(currency)) throw httpError(400, 'Pick a currency');
  if (!(amount > 0) || amount > 1e10) throw httpError(400, 'Amount must be more than zero');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expense_date) || isNaN(Date.parse(expense_date))) throw httpError(400, 'Enter a valid date');

  const base = await getSetting('base_currency', 'INR');
  let rate = body.exchange_rate !== undefined && body.exchange_rate !== '' ? Number(body.exchange_rate) : await getRate(currency);
  if (currency === base) rate = 1;
  if (!(rate > 0)) throw httpError(400, `No exchange rate for ${currency}. Enter one manually.`);

  return {
    title, currency, amount: round2(amount), expense_date,
    category: String(body.category || '').trim() || null,
    merchant: String(body.merchant || '').trim().slice(0, 200) || null,
    notes: String(body.notes || '').trim().slice(0, 2000) || null,
    exchange_rate: Number(rate.toFixed(6)),
    base_currency: base,
    base_amount: round2(amount * rate),
  };
}

async function saveReceipts(run, expenseId, files) {
  for (const f of files || []) {
    if (storage.enabled()) {
      const key = storage.newKey(expenseId, f.originalname);
      await storage.put(key, f.buffer, f.mimetype);
      await run('INSERT INTO receipts (expense_id, original_name, mime, size, storage_key) VALUES ($1, $2, $3, $4, $5)',
        [expenseId, f.originalname, f.mimetype, f.size, key]);
    } else {
      await run('INSERT INTO receipts (expense_id, original_name, mime, size, data) VALUES ($1, $2, $3, $4, $5)',
        [expenseId, f.originalname, f.mimetype, f.size, f.buffer]);
    }
  }
}

const storedKeys = async (expenseId) =>
  (await q('SELECT storage_key FROM receipts WHERE expense_id = $1 AND storage_key IS NOT NULL', [expenseId])).map((r) => r.storage_key);

const audit = (run, expenseId, userId, action, detail) =>
  run('INSERT INTO audit_log (expense_id, user_id, action, detail) VALUES ($1, $2, $3, $4)', [expenseId, userId, action, detail || null]);

async function submit(run, expense, user) {
  if (!['draft', 'rejected'].includes(expense.status)) throw httpError(400, 'Only drafts or rejected expenses can be submitted');
  if (!expense.receipt_count) throw httpError(400, 'Attach at least one receipt before submitting');
  const { rule } = await approvals.startApproval(run, expense, user);
  await audit(run, expense.id, user.id, 'submitted', rule ? `Rule: ${rule.name}` : 'Default route');
}

// Build WHERE clause for list/export filters
function listFilters(qs, user) {
  const where = [];
  const p = params();
  const all = qs.scope === 'all' && ['admin', 'finance'].includes(user.role);
  if (!all) where.push(`e.user_id = ${p.add(user.id)}`);
  if (qs.status) where.push(`e.status = ${p.add(String(qs.status))}`);
  if (qs.from) where.push(`e.expense_date >= ${p.add(String(qs.from))}`);
  if (qs.to) where.push(`e.expense_date <= ${p.add(String(qs.to))}`);
  if (all && qs.user_id) where.push(`e.user_id = ${p.add(Number(qs.user_id))}`);
  if (all && qs.department_id) where.push(`u.department_id = ${p.add(Number(qs.department_id))}`);
  if (qs.category) where.push(`e.category = ${p.add(String(qs.category))}`);
  if (qs.q) { const s = p.add(`%${qs.q}%`); where.push(`(e.title ILIKE ${s} OR e.merchant ILIKE ${s} OR u.name ILIKE ${s})`); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params: p.list };
}

const isSubmit = (b) => b.submit === '1' || b.submit === 'true';

router.get('/expenses', async (req, res) => {
  const f = listFilters(req.query, req.user);
  const rows = await q(`${EXPENSE_SELECT} ${f.sql} ORDER BY e.expense_date DESC, e.id DESC LIMIT 1000`, f.params);
  const totals = await q(`SELECT e.status, COUNT(*)::int AS n, COALESCE(SUM(e.base_amount), 0) AS total FROM expenses e JOIN users u ON u.id = e.user_id ${f.sql} GROUP BY e.status`, f.params);
  res.json({ expenses: rows, totals });
});

router.get('/expenses/export.csv', requireRole('admin', 'finance'), async (req, res) => {
  const f = listFilters({ ...req.query, scope: 'all' }, req.user);
  const rows = await q(`${EXPENSE_SELECT} ${f.sql} ORDER BY e.expense_date DESC, e.id DESC`, f.params);
  const cols = ['id', 'expense_date', 'employee', 'employee_email', 'department', 'title', 'category', 'merchant', 'currency', 'amount', 'exchange_rate', 'base_currency', 'base_amount', 'status', 'submitted_at', 'decided_at', 'paid_at', 'notes'];
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    let s = v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // guard against spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="expenses-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + csv);
});

router.get('/expenses/:id', async (req, res) => {
  const e = await getExpense(Number(req.params.id));
  if (!(await canView(req.user, e))) throw httpError(404, 'Expense not found');
  const receipts = await q('SELECT id, original_name, mime, size, created_at FROM receipts WHERE expense_id = $1 ORDER BY id', [e.id]);
  const chain = await q(`SELECT a.*, au.name AS approver_name, ab.name AS acted_by_name FROM expense_approvals a
      LEFT JOIN users au ON au.id = a.approver_user_id LEFT JOIN users ab ON ab.id = a.acted_by
    WHERE a.expense_id = $1 ORDER BY a.step_order`, [e.id]);
  const history = await q(`SELECT l.*, u.name AS user_name FROM audit_log l LEFT JOIN users u ON u.id = l.user_id
    WHERE l.expense_id = $1 ORDER BY l.id`, [e.id]);
  const step = chain.find((c) => c.status === 'pending');
  res.json({
    expense: e, receipts, chain, history,
    can_edit: e.user_id === req.user.id && ['draft', 'rejected'].includes(e.status),
    can_decide: approvals.canAct(req.user, step, e),
    can_mark_paid: e.status === 'approved' && ['admin', 'finance'].includes(req.user.role),
  });
});

router.post('/expenses', upload.array('receipts', 5), async (req, res) => {
  const f = await parseExpenseFields(req.body);
  const id = await tx(async (run) => {
    const [{ id: newId }] = await run(`INSERT INTO expenses (user_id, title, category, merchant, expense_date, currency, amount, exchange_rate, base_currency, base_amount, notes)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [req.user.id, f.title, f.category, f.merchant, f.expense_date, f.currency, f.amount, f.exchange_rate, f.base_currency, f.base_amount, f.notes]);
    await saveReceipts(run, newId, req.files);
    await audit(run, newId, req.user.id, 'created');
    if (isSubmit(req.body)) await submit(run, await getExpense(newId, run), req.user);
    return newId;
  });
  res.status(201).json({ expense: await getExpense(id) });
});

router.put('/expenses/:id', upload.array('receipts', 5), async (req, res) => {
  const e = await getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  if (!['draft', 'rejected'].includes(e.status)) throw httpError(400, 'Submitted expenses cannot be edited');
  const f = await parseExpenseFields(req.body);
  await tx(async (run) => {
    await run(`UPDATE expenses SET title=$1, category=$2, merchant=$3, expense_date=$4, currency=$5, amount=$6, exchange_rate=$7,
      base_currency=$8, base_amount=$9, notes=$10, updated_at=now() WHERE id=$11`,
    [f.title, f.category, f.merchant, f.expense_date, f.currency, f.amount, f.exchange_rate, f.base_currency, f.base_amount, f.notes, e.id]);
    await saveReceipts(run, e.id, req.files);
    await audit(run, e.id, req.user.id, 'edited');
    if (isSubmit(req.body)) await submit(run, await getExpense(e.id, run), req.user);
  });
  res.json({ expense: await getExpense(e.id) });
});

router.post('/expenses/:id/submit', async (req, res) => {
  const e = await getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  await tx((run) => submit(run, e, req.user));
  res.json({ expense: await getExpense(e.id) });
});

router.post('/expenses/:id/withdraw', async (req, res) => {
  const e = await getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  if (e.status !== 'pending') throw httpError(400, 'Only pending expenses can be withdrawn');
  await tx(async (run) => {
    await run('DELETE FROM expense_approvals WHERE expense_id = $1', [e.id]);
    await run("UPDATE expenses SET status = 'draft', submitted_at = NULL, updated_at = now() WHERE id = $1", [e.id]);
    await audit(run, e.id, req.user.id, 'withdrawn');
  });
  res.json({ expense: await getExpense(e.id) });
});

router.delete('/expenses/:id', async (req, res) => {
  const e = await getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  if (!['draft', 'rejected'].includes(e.status)) throw httpError(400, 'Only drafts or rejected expenses can be deleted');
  const keys = await storedKeys(e.id);
  await q('DELETE FROM expenses WHERE id = $1', [e.id]);
  await storage.remove(keys);
  res.json({ ok: true });
});

router.post('/expenses/:id/decision', async (req, res) => {
  const e = await getExpense(Number(req.params.id));
  if (!e || (!(await canView(req.user, e)) && req.user.role !== 'admin')) throw httpError(404, 'Expense not found');
  const decision = req.body.decision;
  if (!['approve', 'reject'].includes(decision)) throw httpError(400, 'Decision must be approve or reject');
  await approvals.decide(req.user, e, decision, String(req.body.comment || '').trim().slice(0, 1000));
  res.json({ expense: await getExpense(e.id) });
});

router.post('/expenses/:id/paid', requireRole('admin', 'finance'), async (req, res) => {
  const e = await getExpense(Number(req.params.id));
  if (!e) throw httpError(404, 'Expense not found');
  if (e.status !== 'approved') throw httpError(400, 'Only approved expenses can be marked as paid');
  await tx(async (run) => {
    await run("UPDATE expenses SET status = 'paid', paid_at = now(), updated_at = now() WHERE id = $1", [e.id]);
    await audit(run, e.id, req.user.id, 'paid', String(req.body.reference || '').slice(0, 200) || null);
  });
  res.json({ expense: await getExpense(e.id) });
});

router.post('/expenses/:id/receipts', upload.array('receipts', 5), async (req, res) => {
  const e = await getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  if (!['draft', 'rejected'].includes(e.status)) throw httpError(400, 'Submitted expenses cannot be changed');
  await saveReceipts(q, e.id, req.files);
  res.json({ ok: true });
});

router.get('/receipts/:id', async (req, res) => {
  const r = await one('SELECT * FROM receipts WHERE id = $1', [Number(req.params.id)]);
  if (!r || !(await canView(req.user, await getExpense(r.expense_id)))) throw httpError(404, 'Receipt not found');
  res.setHeader('Content-Type', r.mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', `inline; filename="${(r.original_name || 'receipt').replace(/[^\w.\-]/g, '_')}"`);
  res.send(r.storage_key ? await storage.get(r.storage_key) : Buffer.from(r.data));
});

router.delete('/receipts/:id', async (req, res) => {
  const r = await one('SELECT id, expense_id, storage_key FROM receipts WHERE id = $1', [Number(req.params.id)]);
  const e = r && await getExpense(r.expense_id);
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Receipt not found');
  if (!['draft', 'rejected'].includes(e.status)) throw httpError(400, 'Submitted expenses cannot be changed');
  await q('DELETE FROM receipts WHERE id = $1', [r.id]);
  await storage.remove([r.storage_key]);
  res.json({ ok: true });
});

// Approvals tab
router.get('/approvals', async (req, res) => {
  const c = approvals.pendingForUserClause(req.user, req.query.scope);
  const rows = await q(`SELECT ${EXPENSE_COLS},
      (SELECT COUNT(*)::int FROM expense_approvals x WHERE x.expense_id = e.id) AS step_total,
      (SELECT COUNT(*)::int FROM expense_approvals x WHERE x.expense_id = e.id AND x.status = 'approved') AS step_done
    ${EXPENSE_FROM} JOIN expense_approvals a ON a.expense_id = e.id
    WHERE ${c.sql} ORDER BY e.submitted_at ASC`, c.params);
  res.json({ expenses: rows });
});

router.get('/approvals/history', async (req, res) => {
  const rows = await q(`SELECT ${EXPENSE_COLS}, a.status AS my_decision, a.acted_at AS my_acted_at, a.comment AS my_comment
    ${EXPENSE_FROM} JOIN expense_approvals a ON a.expense_id = e.id
    WHERE a.acted_by = $1 ORDER BY a.acted_at DESC LIMIT 200`, [req.user.id]);
  res.json({ expenses: rows });
});

module.exports = router;
