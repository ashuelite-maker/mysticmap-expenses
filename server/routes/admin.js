const express = require('express');
const bcrypt = require('bcryptjs');
const { q, one, tx, getSetting, setSetting } = require('../db');
const { requireRole, publicUser, USER_SELECT } = require('../auth');
const { refreshRates } = require('../fx');

const router = express.Router();
router.use(requireRole('admin'));

const httpError = (status, message) => Object.assign(new Error(message), { status });
const ROLES = ['employee', 'manager', 'finance', 'admin'];
const idOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
const isUniqueViolation = (e) => e && (e.code === '23505' || /unique|duplicate key/i.test(e.message));
const getUser = async (id) => publicUser(await one(`${USER_SELECT} WHERE u.id = $1`, [id]));

// ---------- Users ----------
router.get('/users', async (req, res) => {
  res.json({ users: (await q(`${USER_SELECT} ORDER BY u.active DESC, u.name`)).map(publicUser) });
});

function userFields(b, isNew) {
  const name = String(b.name || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  if (!name) throw httpError(400, 'Name is required');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError(400, 'Enter a valid email');
  const role = ROLES.includes(b.role) ? b.role : 'employee';
  if (isNew && String(b.password || '').length < 8) throw httpError(400, 'Password must be at least 8 characters');
  if (b.password && String(b.password).length < 8) throw httpError(400, 'Password must be at least 8 characters');
  return { name, email, role, department_id: idOrNull(b.department_id), manager_id: idOrNull(b.manager_id), active: !(b.active === false || b.active === 0) };
}

router.post('/users', async (req, res) => {
  const f = userFields(req.body, true);
  try {
    const [{ id }] = await q(`INSERT INTO users (name, email, password_hash, role, department_id, manager_id, active)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [f.name, f.email, bcrypt.hashSync(req.body.password, 10), f.role, f.department_id, f.manager_id, f.active]);
    res.status(201).json({ user: await getUser(id) });
  } catch (e) {
    if (isUniqueViolation(e)) throw httpError(400, 'A user with this email already exists');
    throw e;
  }
});

router.put('/users/:id', async (req, res) => {
  const id = Number(req.params.id);
  const f = userFields(req.body, false);
  if (f.manager_id === id) throw httpError(400, 'A user cannot be their own manager');
  if (id === req.user.id && (f.role !== 'admin' || !f.active)) throw httpError(400, 'You cannot remove your own admin access');
  try {
    await q('UPDATE users SET name=$1, email=$2, role=$3, department_id=$4, manager_id=$5, active=$6 WHERE id=$7',
      [f.name, f.email, f.role, f.department_id, f.manager_id, f.active, id]);
  } catch (e) {
    if (isUniqueViolation(e)) throw httpError(400, 'A user with this email already exists');
    throw e;
  }
  if (req.body.password) await q('UPDATE users SET password_hash = $1 WHERE id = $2', [bcrypt.hashSync(req.body.password, 10), id]);
  res.json({ user: await getUser(id) });
});

// ---------- Departments & categories ----------
router.post('/departments', async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw httpError(400, 'Name is required');
  try { await q('INSERT INTO departments (name) VALUES ($1)', [name]); } catch { throw httpError(400, 'That department already exists'); }
  res.status(201).json({ ok: true });
});
router.put('/departments/:id', async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw httpError(400, 'Name is required');
  try { await q('UPDATE departments SET name = $1 WHERE id = $2', [name, Number(req.params.id)]); } catch { throw httpError(400, 'That department already exists'); }
  res.json({ ok: true });
});
router.delete('/departments/:id', async (req, res) => {
  await q('DELETE FROM departments WHERE id = $1', [Number(req.params.id)]);
  res.json({ ok: true });
});

router.post('/categories', async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw httpError(400, 'Name is required');
  await q('INSERT INTO categories (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET active = TRUE', [name]);
  res.status(201).json({ ok: true });
});
router.delete('/categories/:id', async (req, res) => {
  await q('UPDATE categories SET active = FALSE WHERE id = $1', [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- Approval matrix ----------
async function loadRules() {
  const rules = await q(`SELECT r.*, d.name AS department FROM approval_rules r LEFT JOIN departments d ON d.id = r.department_id
    ORDER BY r.active DESC, (r.department_id IS NOT NULL)::int + (r.category IS NOT NULL)::int DESC, r.priority, r.min_amount`);
  const steps = await q('SELECT s.*, u.name AS approver_name FROM approval_rule_steps s LEFT JOIN users u ON u.id = s.approver_user_id ORDER BY s.rule_id, s.step_order');
  return rules.map((r) => ({ ...r, steps: steps.filter((s) => s.rule_id === r.id) }));
}

async function saveRule(id, b) {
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
  const row = [name, idOrNull(b.department_id), String(b.category || '').trim() || null, min, max,
    Number.isFinite(Number(b.priority)) ? Math.trunc(Number(b.priority)) : 100, !(b.active === false || b.active === 0)];
  return tx(async (run) => {
    let ruleId = id;
    if (id) {
      await run(`UPDATE approval_rules SET name=$1, department_id=$2, category=$3, min_amount=$4, max_amount=$5, priority=$6, active=$7 WHERE id=$8`, [...row, id]);
      await run('DELETE FROM approval_rule_steps WHERE rule_id = $1', [id]);
    } else {
      ruleId = (await run(`INSERT INTO approval_rules (name, department_id, category, min_amount, max_amount, priority, active)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, row))[0].id;
    }
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      await run('INSERT INTO approval_rule_steps (rule_id, step_order, approver_type, approver_role, approver_user_id) VALUES ($1, $2, $3, $4, $5)',
        [ruleId, i + 1, s.approver_type, s.approver_type === 'role' ? s.approver_role : null, s.approver_type === 'user' ? Number(s.approver_user_id) : null]);
    }
    return ruleId;
  });
}

router.get('/rules', async (req, res) => res.json({ rules: await loadRules() }));
router.post('/rules', async (req, res) => { await saveRule(null, req.body); res.status(201).json({ rules: await loadRules() }); });
router.put('/rules/:id', async (req, res) => { await saveRule(Number(req.params.id), req.body); res.json({ rules: await loadRules() }); });
router.delete('/rules/:id', async (req, res) => {
  await q('DELETE FROM approval_rules WHERE id = $1', [Number(req.params.id)]);
  res.json({ rules: await loadRules() });
});

// ---------- Exchange rates ----------
router.get('/fx', async (req, res) => {
  res.json({ base: await getSetting('base_currency'), rates: await q('SELECT * FROM fx_rates ORDER BY currency') });
});
router.put('/fx/:currency', async (req, res) => {
  const cur = String(req.params.currency).toUpperCase();
  const rate = Number(req.body.rate_to_base);
  if (!/^[A-Z]{3}$/.test(cur)) throw httpError(400, 'Invalid currency code');
  if (!(rate > 0)) throw httpError(400, 'Rate must be more than zero');
  await q(`INSERT INTO fx_rates (currency, rate_to_base, source, updated_at) VALUES ($1, $2, 'manual', now())
    ON CONFLICT (currency) DO UPDATE SET rate_to_base = EXCLUDED.rate_to_base, source = 'manual', updated_at = EXCLUDED.updated_at`, [cur, rate]);
  res.json({ ok: true });
});
router.post('/fx/:currency/auto', async (req, res) => {
  await q("UPDATE fx_rates SET source = 'seed' WHERE currency = $1", [String(req.params.currency).toUpperCase()]);
  res.json({ ok: true });
});
router.post('/fx/refresh', async (req, res) => {
  try {
    res.json({ ok: true, updated: await refreshRates() });
  } catch (e) {
    throw httpError(502, `Could not reach the exchange rate service: ${e.message}`);
  }
});

// ---------- Settings ----------
router.put('/settings', async (req, res) => {
  const b = req.body;
  if (b.company_name !== undefined) await setSetting('company_name', String(b.company_name).trim().slice(0, 100) || 'MysticMap');
  if (b.enabled_currencies !== undefined) {
    const list = String(b.enabled_currencies).toUpperCase().split(/[\s,]+/).filter((c) => /^[A-Z]{3}$/.test(c));
    if (!list.length) throw httpError(400, 'Enable at least one currency');
    await setSetting('enabled_currencies', [...new Set(list)].join(','));
  }
  if (b.base_currency !== undefined) {
    const nb = String(b.base_currency).toUpperCase();
    const ob = await getSetting('base_currency');
    if (!/^[A-Z]{3}$/.test(nb)) throw httpError(400, 'Invalid base currency');
    if (nb !== ob) {
      const pivot = await one('SELECT rate_to_base FROM fx_rates WHERE currency = $1', [nb]);
      if (!pivot) throw httpError(400, `Add an exchange rate for ${nb} first`);
      // Re-express every stored rate against the new base. Existing expenses keep their original conversion.
      await tx(async (run) => {
        await run('UPDATE fx_rates SET rate_to_base = rate_to_base / $1', [pivot.rate_to_base]);
        await run("INSERT INTO fx_rates (currency, rate_to_base, source) VALUES ($1, 1, 'seed') ON CONFLICT (currency) DO UPDATE SET rate_to_base = 1", [nb]);
        await setSetting('base_currency', nb, run);
      });
      refreshRates().catch(() => {});
    }
  }
  res.json({ ok: true });
});

module.exports = router;
