const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { one, getSetting, setSetting } = require('./db');

// JWT_SECRET from the environment, otherwise one generated once and kept in the database
// (so sign-ins survive restarts on hosts without a permanent disk).
let secret = process.env.JWT_SECRET || null;
async function getSecret() {
  if (secret) return secret;
  secret = await getSetting('jwt_secret');
  if (!secret) {
    secret = crypto.randomBytes(48).toString('hex');
    await setSetting('jwt_secret', secret);
  }
  return secret;
}

async function sign(user) {
  return jwt.sign({ uid: user.id }, await getSecret(), { expiresIn: '7d' });
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, email: u.email, role: u.role,
    department_id: u.department_id, department: u.department || null,
    manager_id: u.manager_id, manager: u.manager || null, active: !!u.active,
  };
}

const USER_SELECT = `SELECT u.*, d.name AS department, m.name AS manager
  FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN users m ON m.id = u.manager_id`;

async function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Not signed in' });
  let uid;
  try {
    ({ uid } = jwt.verify(token, await getSecret()));
  } catch {
    return res.status(401).json({ error: 'Session expired, please sign in again' });
  }
  const user = await one(`${USER_SELECT} WHERE u.id = $1`, [uid]);
  if (!user || !user.active) return res.status(401).json({ error: 'Account disabled or missing' });
  req.user = user;
  next();
}

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Not allowed' });

module.exports = { sign, requireAuth, requireRole, publicUser, USER_SELECT };
