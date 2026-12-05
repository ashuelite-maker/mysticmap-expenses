const express = require('express');
const bcrypt = require('bcryptjs');
const { db, getSetting, setSetting } = require('../db');
const { requireRole, publicUser, USER_SELECT } = require('../auth');
const { refreshRates } = require('../fx');

const router = express.Router();
router.use(requireRole('admin'));

const httpError = (status, message) => Object.assign(new Error(message), { status });
const ROLES = ['employee', 'manager', 'finance', 'admin'];
const idOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

// ---------- Users ----------
router.get('/users', (req, res) => {
  res.json({ users: db.prepare(`${USER_SELECT} ORDER BY u.active DESC, u.name`).all().map(publicUser) });
});

function userFields(b, isNew) {
  const name = String(b.name || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  if (!name) throw httpError(400, 'Name is required');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError(400, 'Enter a valid email');
  const role = ROLES.includes(b.role) ? b.role : 'employee';
  if (isNew && String(b.password || '').length < 8) throw httpError(400, 'Password must be at least 8 characters');
  if (b.password && String(b.password).length < 8) throw httpError(400, 'Password must be at least 8 characters');
  return { name, email, role, department_id: idOrNull(b.department_id), manager_id: idOrNull(b.manager_id), active: b.active === false || b.active === 0 ? 0 : 1 };
}

router.post('/users', (req, res) => {
  const f = userFields(req.body, true);
  try {
    const r = db.prepare(`INSERT INTO users (name, email, password_hash, role, department_id, manager_id, active)
      VALUES (@name, @email, @hash, @role, @department_id, @manager_id, @active)`).run({ ...f, hash: bcrypt.hashSync(req.body.password, 10) });
    res.status(201).json({ user: publicUser(db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(r.lastInsertRowid)) });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw httpError(400, 'A user with this email already exists');
    throw e;
  }
});

router.put('/users/:id', (req, res) => {
  const id = Number(req.params.id);
  const f = userFields(req.body, false);
  if (f.manager_id === id) throw httpError(400, 'A user cannot be their own manager');
  if (id === req.user.id && (f.role !== 'admin' || !f.active)) throw httpError(400, 'You cannot remove your own admin access');
  try {
    db.prepare(`UPDATE users SET name=@name, email=@email, role=@role, department_id=@department_id, manager_id=@manager_id, active=@active WHERE id=@id`).run({ ...f, id });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw httpError(400, 'A user with this email already exists');
    throw e;
  }
  if (req.body.password) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(req.body.password, 10), id);
  res.json({ user: publicUser(db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(id)) });
});

// ---------- Departments & categories ----------
router.post('/departments', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw httpError(400, 'Name is required');
  try { db.prepare('INSERT INTO departments (name) VALUES (?)').run(name); } catch { throw httpError(400, 'That department already exists'); }
  res.status(201).json({ ok: true });
});
router.put('/departments/:id', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw httpError(400, 'Name is required');
  db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(name, Number(req.params.id));
  res.json({ ok: true });
});
router.delete('/departments/:id', (req, res) => {
  db.prepare('DELETE FROM departments WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

router.post('/categories', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw httpError(400, 'Name is required');
  db.prepare('INSERT INTO categories (name) VALUES (?) ON CONFLICT(name) DO UPDATE SET active = 1').run(name);
  res.status(201).json({ ok: true });
});
router.delete('/categories/:id', (req, res) => {
  db.prepare('UPDATE categories SET active = 0 WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- Approval matrix ----------
function loadRules() {
  const rules = db.prepare(`SELECT r.*, d.name AS department FROM approval_rules r LEFT JOIN departments d ON d.id = r.department_id
    ORDER BY r.active DESC, (r.department_id IS NOT NULL) + (r.category IS NOT NULL) DESC, r.priority, r.min_amount`).all();
  const steps = db.prepare(`SELECT s.*, u.name AS approver_name FROM approval_rule_steps s LEFT JOIN users u ON u.id = s.approver_user_id ORDER BY s.rule_id, s.step_order`).all();
  return rules.map((r) => ({ ...r, steps: steps.filter((s) => s.rule_id === r.id) }));
}

function saveRule(id, b) {
  const name = String(b.name || '').trim();
  if (!name) throw httpError(400, 'Rule name is required');
  const min = Number(b.min_amount || 0);
  const max = b.max_amount === '' || b.max_amount === null || b.max_amount === undefined ? null : Number(b.max_amount);
  if (!(min >= 0)) throw httpError(400, 'Minimum amount must be zero or more');
  if (max !== null && !(max > min)) throw httpError(400, 'Maximum must be greater than minimum');
  const steps = Array.isArray(b.steps) ? b.steps : [];
  if (!steps.length) throw httpError(400, 'Add at least one approval step');
  for (const s of steps) {
    if (!['manager', 'role', 'user'].includes(s.approver_type)) throw httpError(400, 'Invalid approver type');
    if (s.approver_type === 'role' && !ROLES.includes(s.approver_role)) throw httpError(400, 'Pick a role for each role step');
    if (s.approver_type === 'user' && !s.approver_user_id) throw httpError(400, 'Pick a person for each person step');
  }
  const row = {
    name, min_amount: min, max_amount: max,
    department_id: idOrNull(b.department_id),
    category: String(b.category || '').trim() || null,
    priority: Number.isFinite(Number(b.priority)) ? Number(b.priority) : 100,
    active: b.active === false || b.active === 0 ? 0 : 1,
  };
  return db.transaction(() => {
    let ruleId = id;
    if (id) {
      db.prepare(`UPDATE approval_rules SET name=@name, department_id=@department_id, category=@category, min_amount=@min_amount,
        max_amount=@max_amount, priority=@priority, active=@active WHERE id=@id`).run({ ...row, id });
      db.prepare('DELETE FROM approval_rule_steps WHERE rule_id = ?').run(id);
    } else {
      ruleId = db.prepare(`INSERT INTO approval_rules (name, department_id, category, min_amount, max_amount, priority, active)
        VALUES (@name, @department_id, @category, @min_amount, @max_amount, @priority, @active)`).run(row).lastInsertRowid;
    }
    const ins = db.prepare('INSERT INTO approval_rule_steps (rule_id, step_order, approver_type, approver_role, approver_user_id) VALUES (?, ?, ?, ?, ?)');
    steps.forEach((s, i) => ins.run(ruleId, i + 1, s.approver_type, s.approver_type === 'role' ? s.approver_role : null, s.approver_type === 'user' ? Number(s.approver_user_id) : null));
    return ruleId;
  })();
}

router.get('/rules', (req, res) => res.json({ rules: loadRules() }));
router.post('/rules', (req, res) => { saveRule(null, req.body); res.status(201).json({ rules: loadRules() }); });
router.put('/rules/:id', (req, res) => { saveRule(Number(req.params.id), req.body); res.json({ rules: loadRules() }); });
router.delete('/rules/:id', (req, res) => {
  db.prepare('DELETE FROM approval_rules WHERE id = ?').run(Number(req.params.id));
  res.json({ rules: loadRules() });
});

// ---------- Exchange rates ----------
router.get('/fx', (req, res) => {
  res.json({ base: getSetting('base_currency'), rates: db.prepare('SELECT * FROM fx_rates ORDER BY currency').all() });
});
router.put('/fx/:currency', (req, res) => {
  const cur = String(req.params.currency).toUpperCase();
  const rate = Number(req.body.rate_to_base);
  if (!/^[A-Z]{3}$/.test(cur)) throw httpError(400, 'Invalid currency code');
  if (!(rate > 0)) throw httpError(400, 'Rate must be more than zero');
  db.prepare(`INSERT INTO fx_rates (currency, rate_to_base, source, updated_at) VALUES (?, ?, 'manual', datetime('now'))
    ON CONFLICT(currency) DO UPDATE SET rate_to_base = excluded.rate_to_base, source = 'manual', updated_at = excluded.updated_at`).run(cur, rate);
  res.json({ ok: true });
});
router.post('/fx/:currency/auto', (req, res) => {
  db.prepare("UPDATE fx_rates SET source = 'seed' WHERE currency = ?").run(String(req.params.currency).toUpperCase());
  res.json({ ok: true });
});
router.post('/fx/refresh', async (req, res) => {
  try {
    const n = await refreshRates();
    res.json({ ok: true, updated: n });
  } catch (e) {
    throw httpError(502, `Could not reach the exchange rate service: ${e.message}`);
  }
});

// ---------- Settings ----------
router.put('/settings', (req, res) => {
  const b = req.body;
  if (b.company_name !== undefined) setSetting('company_name', String(b.company_name).trim().slice(0, 100) || 'MysticMap');
  if (b.enabled_currencies !== undefined) {
    const list = String(b.enabled_currencies).toUpperCase().split(/[\s,]+/).filter((c) => /^[A-Z]{3}$/.test(c));
    if (!list.length) throw httpError(400, 'Enable at least one currency');
    setSetting('enabled_currencies', [...new Set(list)].join(','));
  }
  if (b.base_currency !== undefined) {
    const nb = String(b.base_currency).toUpperCase();
    const ob = getSetting('base_currency');
    if (!/^[A-Z]{3}$/.test(nb)) throw httpError(400, 'Invalid base currency');
    if (nb !== ob) {
      const pivot = db.prepare('SELECT rate_to_base FROM fx_rates WHERE currency = ?').get(nb);
      if (!pivot) throw httpError(400, `Add an exchange rate for ${nb} first`);
      // Re-express every stored rate against the new base. Existing expenses keep their original conversion.
      db.transaction(() => {
        db.prepare('UPDATE fx_rates SET rate_to_base = rate_to_base / ?').run(pivot.rate_to_base);
        db.prepare("INSERT INTO fx_rates (currency, rate_to_base, source) VALUES (?, 1, 'seed') ON CONFLICT(currency) DO UPDATE SET rate_to_base = 1").run(nb);
        setSetting('base_currency', nb);
      })();
      refreshRates().catch(() => {});
    }
  }
  res.json({ ok: true });
});

module.exports = router;
