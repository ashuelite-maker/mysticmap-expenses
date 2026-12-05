const { one, tx } = require('./db');

// Pick the most specific active rule that matches department, category and base amount.
async function findRule(run, expense, submitter) {
  const rules = await run(`SELECT * FROM approval_rules WHERE active
      AND (department_id IS NULL OR department_id = $1)
      AND (category IS NULL OR category = $2)
      AND min_amount <= $3 AND (max_amount IS NULL OR $3 < max_amount)
    ORDER BY (department_id IS NOT NULL)::int + (category IS NOT NULL)::int DESC, priority ASC, min_amount DESC`,
  [submitter.department_id, expense.category, expense.base_amount]);
  return rules[0] || null;
}

async function roleHasOtherUser(run, role, excludeId) {
  return (await run('SELECT 1 FROM users WHERE role = $1 AND active AND id <> $2 LIMIT 1', [role, excludeId])).length > 0;
}

// Resolve rule steps into concrete approval rows for this submitter.
async function buildChain(run, rule, submitter) {
  const steps = rule
    ? await run('SELECT * FROM approval_rule_steps WHERE rule_id = $1 ORDER BY step_order', [rule.id])
    : [{ approver_type: 'manager' }];
  const chain = [];
  const adminStep = () => ({ approver_type: 'role', approver_role: 'admin', approver_user_id: null });
  for (const s of steps) {
    let row;
    if (s.approver_type === 'manager') {
      const mgr = submitter.manager_id ? (await run('SELECT id, active FROM users WHERE id = $1', [submitter.manager_id]))[0] : null;
      row = mgr && mgr.active && mgr.id !== submitter.id
        ? { approver_type: 'manager', approver_role: null, approver_user_id: mgr.id }
        : adminStep();
    } else if (s.approver_type === 'user') {
      if (!s.approver_user_id || s.approver_user_id === submitter.id) continue;
      row = { approver_type: 'user', approver_role: null, approver_user_id: s.approver_user_id };
    } else {
      row = (await roleHasOtherUser(run, s.approver_role, submitter.id))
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

// Must be called inside a transaction (run = transaction query function)
async function startApproval(run, expense, submitter) {
  const rule = await findRule(run, expense, submitter);
  const chain = await buildChain(run, rule, submitter);
  await run('DELETE FROM expense_approvals WHERE expense_id = $1', [expense.id]);
  for (let i = 0; i < chain.length; i++) {
    const c = chain[i];
    await run(`INSERT INTO expense_approvals (expense_id, step_order, approver_type, approver_role, approver_user_id, status)
      VALUES ($1, $2, $3, $4, $5, $6)`, [expense.id, i + 1, c.approver_type, c.approver_role, c.approver_user_id, i === 0 ? 'pending' : 'waiting']);
  }
  await run(`UPDATE expenses SET status = 'pending', rule_id = $1, submitted_at = now(), decided_at = NULL, updated_at = now() WHERE id = $2`,
    [rule ? rule.id : null, expense.id]);
  return { rule, chain };
}

function canAct(user, step, expense) {
  if (!step || step.status !== 'pending') return false;
  if (expense.user_id === user.id) return false; // nobody approves their own expense
  if (user.role === 'admin') return true; // admins can act on any step as an override
  if (step.approver_type === 'role') return user.role === step.approver_role;
  return step.approver_user_id === user.id;
}

const pendingStepFor = (expenseId) => one("SELECT * FROM expense_approvals WHERE expense_id = $1 AND status = 'pending'", [expenseId]);

async function decide(user, expense, decision, comment) {
  if (decision === 'reject' && !comment) throw Object.assign(new Error('Please add a reason for rejecting'), { status: 400 });
  await tx(async (run) => {
    // Lock the current step so two approvers clicking at once can't both act
    const step = (await run("SELECT * FROM expense_approvals WHERE expense_id = $1 AND status = 'pending' FOR UPDATE", [expense.id]))[0];
    if (!canAct(user, step, expense)) throw Object.assign(new Error('You cannot act on this expense'), { status: 403 });
    await run('UPDATE expense_approvals SET status = $1, acted_by = $2, acted_at = now(), comment = $3 WHERE id = $4',
      [decision === 'approve' ? 'approved' : 'rejected', user.id, comment || null, step.id]);
    if (decision === 'reject') {
      await run("UPDATE expense_approvals SET status = 'skipped' WHERE expense_id = $1 AND status = 'waiting'", [expense.id]);
      await run("UPDATE expenses SET status = 'rejected', decided_at = now(), updated_at = now() WHERE id = $1", [expense.id]);
    } else {
      const next = (await run("SELECT * FROM expense_approvals WHERE expense_id = $1 AND status = 'waiting' ORDER BY step_order LIMIT 1", [expense.id]))[0];
      if (next) await run("UPDATE expense_approvals SET status = 'pending' WHERE id = $1", [next.id]);
      else await run("UPDATE expenses SET status = 'approved', decided_at = now(), updated_at = now() WHERE id = $1", [expense.id]);
    }
    await run('INSERT INTO audit_log (expense_id, user_id, action, detail) VALUES ($1, $2, $3, $4)',
      [expense.id, user.id, decision === 'approve' ? 'approved' : 'rejected', `Step ${step.step_order}${comment ? ': ' + comment : ''}`]);
  });
}

// SQL fragment + params selecting expenses whose current step this user can act on.
// Placeholders start at $1; callers must not add params before these.
function pendingForUserClause(user, scope) {
  if (user.role === 'admin' && scope === 'all') {
    return { sql: `a.status = 'pending' AND e.user_id <> $1`, params: [user.id] };
  }
  return {
    sql: `a.status = 'pending' AND e.user_id <> $1 AND (
      (a.approver_type IN ('manager','user') AND a.approver_user_id = $1) OR (a.approver_type = 'role' AND a.approver_role = $2))`,
    params: [user.id, user.role],
  };
}

module.exports = { startApproval, decide, canAct, pendingStepFor, pendingForUserClause };
