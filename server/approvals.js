const { db } = require('./db');

// Pick the most specific active rule that matches department, category and base amount.
function findRule(expense, submitter) {
  const rules = db.prepare(`SELECT * FROM approval_rules WHERE active = 1
      AND (department_id IS NULL OR department_id = ?)
      AND (category IS NULL OR category = ?)
      AND min_amount <= ? AND (max_amount IS NULL OR ? < max_amount)
    ORDER BY (department_id IS NOT NULL) + (category IS NOT NULL) DESC, priority ASC, min_amount DESC`)
    .all(submitter.department_id, expense.category, expense.base_amount, expense.base_amount);
  return rules[0] || null;
}

function roleHasOtherUser(role, excludeId) {
  return !!db.prepare('SELECT 1 FROM users WHERE role = ? AND active = 1 AND id != ? LIMIT 1').get(role, excludeId);
}

// Resolve rule steps into concrete approval rows for this submitter.
function buildChain(rule, submitter) {
  const steps = rule
    ? db.prepare('SELECT * FROM approval_rule_steps WHERE rule_id = ? ORDER BY step_order').all(rule.id)
    : [{ approver_type: 'manager' }];
  const chain = [];
  const adminStep = () => ({ approver_type: 'role', approver_role: 'admin', approver_user_id: null });
  for (const s of steps) {
    let row;
    if (s.approver_type === 'manager') {
      const mgr = submitter.manager_id && db.prepare('SELECT id, active FROM users WHERE id = ?').get(submitter.manager_id);
      row = mgr && mgr.active && mgr.id !== submitter.id
        ? { approver_type: 'manager', approver_role: null, approver_user_id: mgr.id }
        : adminStep();
    } else if (s.approver_type === 'user') {
      if (!s.approver_user_id || s.approver_user_id === submitter.id) continue;
      row = { approver_type: 'user', approver_role: null, approver_user_id: s.approver_user_id };
    } else {
      row = roleHasOtherUser(s.approver_role, submitter.id)
        ? { approver_type: 'role', approver_role: s.approver_role, approver_user_id: null }
        : adminStep();
    }
    // Avoid asking the same approver twice in a row
    const prev = chain[chain.length - 1];
    if (prev && prev.approver_type === row.approver_type && prev.approver_role === row.approver_role && prev.approver_user_id === row.approver_user_id) continue;
    chain.push(row);
  }
  if (!chain.length) chain.push(adminStep());
  return chain;
}

function startApproval(expense, submitter) {
  const rule = findRule(expense, submitter);
  const chain = buildChain(rule, submitter);
  db.prepare('DELETE FROM expense_approvals WHERE expense_id = ?').run(expense.id);
  const ins = db.prepare(`INSERT INTO expense_approvals (expense_id, step_order, approver_type, approver_role, approver_user_id, status)
    VALUES (?, ?, ?, ?, ?, ?)`);
  chain.forEach((c, i) => ins.run(expense.id, i + 1, c.approver_type, c.approver_role, c.approver_user_id, i === 0 ? 'pending' : 'waiting'));
  db.prepare(`UPDATE expenses SET status = 'pending', rule_id = ?, submitted_at = datetime('now'), decided_at = NULL, updated_at = datetime('now') WHERE id = ?`)
    .run(rule ? rule.id : null, expense.id);
  return { rule, chain };
}

function canAct(user, step, expense) {
  if (!step || step.status !== 'pending') return false;
  if (expense.user_id === user.id) return false; // nobody approves their own expense
  if (user.role === 'admin') return true; // admins can act on any step as an override
  if (step.approver_type === 'role') return user.role === step.approver_role;
  return step.approver_user_id === user.id;
}

function pendingStepFor(expenseId) {
  return db.prepare("SELECT * FROM expense_approvals WHERE expense_id = ? AND status = 'pending'").get(expenseId);
}

function decide(user, expense, decision, comment) {
  const step = pendingStepFor(expense.id);
  if (!canAct(user, step, expense)) throw Object.assign(new Error('You cannot act on this expense'), { status: 403 });
  if (decision === 'reject' && !comment) throw Object.assign(new Error('Please add a reason for rejecting'), { status: 400 });

  db.transaction(() => {
    db.prepare(`UPDATE expense_approvals SET status = ?, acted_by = ?, acted_at = datetime('now'), comment = ? WHERE id = ?`)
      .run(decision === 'approve' ? 'approved' : 'rejected', user.id, comment || null, step.id);
    if (decision === 'reject') {
      db.prepare("UPDATE expense_approvals SET status = 'skipped' WHERE expense_id = ? AND status = 'waiting'").run(expense.id);
      db.prepare("UPDATE expenses SET status = 'rejected', decided_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(expense.id);
    } else {
      const next = db.prepare("SELECT * FROM expense_approvals WHERE expense_id = ? AND status = 'waiting' ORDER BY step_order LIMIT 1").get(expense.id);
      if (next) {
        db.prepare("UPDATE expense_approvals SET status = 'pending' WHERE id = ?").run(next.id);
      } else {
        db.prepare("UPDATE expenses SET status = 'approved', decided_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(expense.id);
      }
    }
    db.prepare('INSERT INTO audit_log (expense_id, user_id, action, detail) VALUES (?, ?, ?, ?)')
      .run(expense.id, user.id, decision === 'approve' ? 'approved' : 'rejected', `Step ${step.step_order}${comment ? ': ' + comment : ''}`);
  })();
}

// SQL fragment + params selecting expenses whose current step this user can act on
function pendingForUserClause(user, scope) {
  if (user.role === 'admin' && scope === 'all') {
    return { sql: `a.status = 'pending' AND e.user_id != ?`, params: [user.id] };
  }
  return {
    sql: `a.status = 'pending' AND e.user_id != ? AND (
      (a.approver_type IN ('manager','user') AND a.approver_user_id = ?) OR (a.approver_type = 'role' AND a.approver_role = ?))`,
    params: [user.id, user.id, user.role],
  };
}

module.exports = { findRule, buildChain, startApproval, decide, canAct, pendingStepFor, pendingForUserClause };
