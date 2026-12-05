const express = require('express');
const multer = require('multer');
const { db, getSetting } = require('../db');
const { requireRole } = require('../auth');
const { getRate } = require('../fx');
const approvals = require('../approvals');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Number(getSetting('max_receipt_mb', '10')) * 1024 * 1024, files: 5 },
  fileFilter: (req, file, cb) => {
    const ok = /^image\//.test(file.mimetype) || file.mimetype === 'application/pdf';
    cb(ok ? null : Object.assign(new Error('Receipts must be images or PDF files'), { status: 400 }), ok);
  },
});

const httpError = (status, message) => Object.assign(new Error(message), { status });
const round2 = (n) => Math.round(n * 100) / 100;

const EXPENSE_SELECT = `SELECT e.*, u.name AS employee, u.email AS employee_email, d.name AS department, u.department_id,
    u.manager_id AS employee_manager_id, r.name AS rule_name,
    (SELECT COUNT(*) FROM receipts rc WHERE rc.expense_id = e.id) AS receipt_count
  FROM expenses e JOIN users u ON u.id = e.user_id
  LEFT JOIN departments d ON d.id = u.department_id
  LEFT JOIN approval_rules r ON r.id = e.rule_id`;

function getExpense(id) {
  return db.prepare(`${EXPENSE_SELECT} WHERE e.id = ?`).get(id);
}

function canView(user, e) {
  if (!e) return false;
  if (e.user_id === user.id || ['admin', 'finance'].includes(user.role)) return true;
  if (e.employee_manager_id === user.id) return true;
  return !!db.prepare(`SELECT 1 FROM expense_approvals WHERE expense_id = ? AND
      ((approver_type IN ('manager','user') AND approver_user_id = ?) OR (approver_type = 'role' AND approver_role = ?) OR acted_by = ?)`)
    .get(e.id, user.id, user.role, user.id);
}

function parseExpenseFields(body) {
  const title = String(body.title || '').trim();
  const currency = String(body.currency || '').trim().toUpperCase();
  const amount = Number(body.amount);
  const expense_date = String(body.expense_date || '').trim();
  if (!title) throw httpError(400, 'Title is required');
  if (title.length > 200) throw httpError(400, 'Title is too long');
  if (!/^[A-Z]{3}$/.test(currency)) throw httpError(400, 'Pick a currency');
  if (!(amount > 0) || amount > 1e10) throw httpError(400, 'Amount must be more than zero');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expense_date) || isNaN(Date.parse(expense_date))) throw httpError(400, 'Enter a valid date');

  const base = getSetting('base_currency', 'INR');
  let rate = body.exchange_rate !== undefined && body.exchange_rate !== '' ? Number(body.exchange_rate) : getRate(currency);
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

function saveReceipts(expenseId, files) {
  const ins = db.prepare('INSERT INTO receipts (expense_id, original_name, mime, size, data) VALUES (?, ?, ?, ?, ?)');
  for (const f of files || []) ins.run(expenseId, f.originalname, f.mimetype, f.size, f.buffer);
}

function audit(expenseId, userId, action, detail) {
  db.prepare('INSERT INTO audit_log (expense_id, user_id, action, detail) VALUES (?, ?, ?, ?)').run(expenseId, userId, action, detail || null);
}

function submit(expense, user) {
  if (!['draft', 'rejected'].includes(expense.status)) throw httpError(400, 'Only drafts or rejected expenses can be submitted');
  if (!expense.receipt_count) throw httpError(400, 'Attach at least one receipt before submitting');
  const { rule } = approvals.startApproval(expense, user);
  audit(expense.id, user.id, 'submitted', rule ? `Rule: ${rule.name}` : 'Default route');
}

// Build WHERE clause for list/export filters
function listFilters(q, user) {
  const where = [];
  const params = [];
  const all = q.scope === 'all' && ['admin', 'finance'].includes(user.role);
  if (!all) { where.push('e.user_id = ?'); params.push(user.id); }
  if (q.status) { where.push('e.status = ?'); params.push(q.status); }
  if (q.from) { where.push('e.expense_date >= ?'); params.push(q.from); }
  if (q.to) { where.push('e.expense_date <= ?'); params.push(q.to); }
  if (all && q.user_id) { where.push('e.user_id = ?'); params.push(Number(q.user_id)); }
  if (all && q.department_id) { where.push('u.department_id = ?'); params.push(Number(q.department_id)); }
  if (q.category) { where.push('e.category = ?'); params.push(q.category); }
  if (q.q) { where.push('(e.title LIKE ? OR e.merchant LIKE ? OR u.name LIKE ?)'); const s = `%${q.q}%`; params.push(s, s, s); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

router.get('/expenses', (req, res) => {
  const f = listFilters(req.query, req.user);
  const rows = db.prepare(`${EXPENSE_SELECT} ${f.sql} ORDER BY e.expense_date DESC, e.id DESC LIMIT 1000`).all(...f.params);
  const totals = db.prepare(`SELECT e.status, COUNT(*) n, SUM(e.base_amount) total FROM expenses e JOIN users u ON u.id = e.user_id ${f.sql} GROUP BY e.status`).all(...f.params);
  res.json({ expenses: rows, totals });
});

router.get('/expenses/export.csv', requireRole('admin', 'finance'), (req, res) => {
  const f = listFilters({ ...req.query, scope: 'all' }, req.user);
  const rows = db.prepare(`${EXPENSE_SELECT} ${f.sql} ORDER BY e.expense_date DESC, e.id DESC`).all(...f.params);
  const cols = ['id', 'expense_date', 'employee', 'employee_email', 'department', 'title', 'category', 'merchant', 'currency', 'amount', 'exchange_rate', 'base_currency', 'base_amount', 'status', 'submitted_at', 'decided_at', 'paid_at', 'notes'];
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // guard against spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="expenses-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + csv);
});

router.get('/expenses/:id', (req, res) => {
  const e = getExpense(Number(req.params.id));
  if (!canView(req.user, e)) throw httpError(404, 'Expense not found');
  const receipts = db.prepare('SELECT id, original_name, mime, size, created_at FROM receipts WHERE expense_id = ? ORDER BY id').all(e.id);
  const chain = db.prepare(`SELECT a.*, au.name AS approver_name, ab.name AS acted_by_name FROM expense_approvals a
      LEFT JOIN users au ON au.id = a.approver_user_id LEFT JOIN users ab ON ab.id = a.acted_by
    WHERE a.expense_id = ? ORDER BY a.step_order`).all(e.id);
  const history = db.prepare(`SELECT l.*, u.name AS user_name FROM audit_log l LEFT JOIN users u ON u.id = l.user_id
    WHERE l.expense_id = ? ORDER BY l.id`).all(e.id);
  const step = chain.find((c) => c.status === 'pending');
  res.json({
    expense: e, receipts, chain, history,
    can_edit: e.user_id === req.user.id && ['draft', 'rejected'].includes(e.status),
    can_decide: approvals.canAct(req.user, step, e),
    can_mark_paid: e.status === 'approved' && ['admin', 'finance'].includes(req.user.role),
  });
});

router.post('/expenses', upload.array('receipts', 5), (req, res) => {
  const fields = parseExpenseFields(req.body);
  const id = db.transaction(() => {
    const r = db.prepare(`INSERT INTO expenses (user_id, title, category, merchant, expense_date, currency, amount, exchange_rate, base_currency, base_amount, notes)
      VALUES (@user_id, @title, @category, @merchant, @expense_date, @currency, @amount, @exchange_rate, @base_currency, @base_amount, @notes)`)
      .run({ ...fields, user_id: req.user.id });
    saveReceipts(r.lastInsertRowid, req.files);
    audit(r.lastInsertRowid, req.user.id, 'created');
    if (req.body.submit === '1' || req.body.submit === 'true') submit(getExpense(r.lastInsertRowid), req.user);
    return r.lastInsertRowid;
  })();
  res.status(201).json({ expense: getExpense(id) });
});

router.put('/expenses/:id', upload.array('receipts', 5), (req, res) => {
  const e = getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  if (!['draft', 'rejected'].includes(e.status)) throw httpError(400, 'Submitted expenses cannot be edited');
  const fields = parseExpenseFields(req.body);
  db.transaction(() => {
    db.prepare(`UPDATE expenses SET title=@title, category=@category, merchant=@merchant, expense_date=@expense_date, currency=@currency,
      amount=@amount, exchange_rate=@exchange_rate, base_currency=@base_currency, base_amount=@base_amount, notes=@notes, updated_at=datetime('now') WHERE id=@id`)
      .run({ ...fields, id: e.id });
    saveReceipts(e.id, req.files);
    audit(e.id, req.user.id, 'edited');
    if (req.body.submit === '1' || req.body.submit === 'true') submit(getExpense(e.id), req.user);
  })();
  res.json({ expense: getExpense(e.id) });
});

router.post('/expenses/:id/submit', (req, res) => {
  const e = getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  db.transaction(() => submit(e, req.user))();
  res.json({ expense: getExpense(e.id) });
});

router.post('/expenses/:id/withdraw', (req, res) => {
  const e = getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  if (e.status !== 'pending') throw httpError(400, 'Only pending expenses can be withdrawn');
  db.transaction(() => {
    db.prepare('DELETE FROM expense_approvals WHERE expense_id = ?').run(e.id);
    db.prepare("UPDATE expenses SET status = 'draft', submitted_at = NULL, updated_at = datetime('now') WHERE id = ?").run(e.id);
    audit(e.id, req.user.id, 'withdrawn');
  })();
  res.json({ expense: getExpense(e.id) });
});

router.delete('/expenses/:id', (req, res) => {
  const e = getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  if (!['draft', 'rejected'].includes(e.status)) throw httpError(400, 'Only drafts or rejected expenses can be deleted');
  db.prepare('DELETE FROM expenses WHERE id = ?').run(e.id);
  res.json({ ok: true });
});

router.post('/expenses/:id/decision', (req, res) => {
  const e = getExpense(Number(req.params.id));
  if (!canView(req.user, e) && req.user.role !== 'admin') throw httpError(404, 'Expense not found');
  const decision = req.body.decision;
  if (!['approve', 'reject'].includes(decision)) throw httpError(400, 'Decision must be approve or reject');
  approvals.decide(req.user, e, decision, String(req.body.comment || '').trim().slice(0, 1000));
  res.json({ expense: getExpense(e.id) });
});

router.post('/expenses/:id/paid', requireRole('admin', 'finance'), (req, res) => {
  const e = getExpense(Number(req.params.id));
  if (!e) throw httpError(404, 'Expense not found');
  if (e.status !== 'approved') throw httpError(400, 'Only approved expenses can be marked as paid');
  db.prepare("UPDATE expenses SET status = 'paid', paid_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(e.id);
  audit(e.id, req.user.id, 'paid', String(req.body.reference || '').slice(0, 200) || null);
  res.json({ expense: getExpense(e.id) });
});

router.post('/expenses/:id/receipts', upload.array('receipts', 5), (req, res) => {
  const e = getExpense(Number(req.params.id));
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Expense not found');
  if (!['draft', 'rejected'].includes(e.status)) throw httpError(400, 'Submitted expenses cannot be changed');
  saveReceipts(e.id, req.files);
  res.json({ ok: true });
});

router.get('/receipts/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM receipts WHERE id = ?').get(Number(req.params.id));
  if (!r || !canView(req.user, getExpense(r.expense_id))) throw httpError(404, 'Receipt not found');
  res.setHeader('Content-Type', r.mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', `inline; filename="${(r.original_name || 'receipt').replace(/[^\w.\-]/g, '_')}"`);
  res.send(r.data);
});

router.delete('/receipts/:id', (req, res) => {
  const r = db.prepare('SELECT id, expense_id FROM receipts WHERE id = ?').get(Number(req.params.id));
  const e = r && getExpense(r.expense_id);
  if (!e || e.user_id !== req.user.id) throw httpError(404, 'Receipt not found');
  if (!['draft', 'rejected'].includes(e.status)) throw httpError(400, 'Submitted expenses cannot be changed');
  db.prepare('DELETE FROM receipts WHERE id = ?').run(r.id);
  res.json({ ok: true });
});

// Approvals tab
router.get('/approvals', (req, res) => {
  const c = approvals.pendingForUserClause(req.user, req.query.scope);
  const rows = db.prepare(`${EXPENSE_SELECT} JOIN expense_approvals a ON a.expense_id = e.id
      WHERE ${c.sql} ORDER BY e.submitted_at ASC`).all(...c.params);
  const ids = rows.map((r) => r.id);
  const steps = ids.length
    ? db.prepare(`SELECT expense_id, COUNT(*) total, SUM(status = 'approved') done FROM expense_approvals WHERE expense_id IN (${ids.map(() => '?').join(',')}) GROUP BY expense_id`).all(...ids)
    : [];
  const byId = Object.fromEntries(steps.map((s) => [s.expense_id, s]));
  res.json({ expenses: rows.map((r) => ({ ...r, step_done: byId[r.id]?.done || 0, step_total: byId[r.id]?.total || 0 })) });
});

router.get('/approvals/history', (req, res) => {
  const sel = EXPENSE_SELECT.replace('SELECT e.*,', 'SELECT e.*, a.status AS my_decision, a.acted_at AS my_acted_at, a.comment AS my_comment,');
  const rows = db.prepare(`${sel} JOIN expense_approvals a ON a.expense_id = e.id
      WHERE a.acted_by = ? ORDER BY a.acted_at DESC LIMIT 200`).all(req.user.id);
  res.json({ expenses: rows });
});

module.exports = router;
