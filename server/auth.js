const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { db, DATA_DIR } = require('./db');

// Use JWT_SECRET from the environment; otherwise generate one and keep it in the data folder
function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, '.jwt_secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

function sign(user) {
  return jwt.sign({ uid: user.id }, SECRET, { expiresIn: '7d' });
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

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Not signed in' });
  try {
    const { uid } = jwt.verify(token, SECRET);
    const user = db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(uid);
    if (!user || !user.active) return res.status(401).json({ error: 'Account disabled or missing' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired, please sign in again' });
  }
}

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Not allowed' });

module.exports = { sign, requireAuth, requireRole, publicUser, USER_SELECT };
