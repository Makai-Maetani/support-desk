import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { query } from './db.js';
import { HttpError, forbidden } from './errors.js';

export const signToken = (user) =>
  jwt.sign({ sub: user.id, org: user.org_id, role: user.role }, config.jwtSecret, { expiresIn: '7d' });

export function verifyToken(token) {
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

export async function loadUser(id) {
  const { rows } = await query(
    'select id, org_id, email, name, role, is_active, categories from users where id = $1',
    [id],
  );
  return rows[0];
}

// Attaches req.user. We re-read the user on every request so a deactivated account stops working immediately.
export async function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const payload = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null;
  if (!payload || payload.purpose) throw new HttpError(401, 'Please log in to continue.');
  const user = await loadUser(payload.sub);
  if (!user || !user.is_active) throw new HttpError(401, 'This account is not active.');
  req.user = user;
  next();
}

export const requireRole = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) throw forbidden();
  next();
};
export const staffOnly = requireRole('admin', 'agent');
export const adminOnly = requireRole('admin');
export const isStaff = (user) => user.role === 'admin' || user.role === 'agent';

// Short-lived, single-purpose tokens for password reset links. The current password hash is mixed into the
// signing secret, so a link stops working as soon as the password changes.
export const signResetToken = (user) =>
  jwt.sign({ sub: user.id, purpose: 'reset' }, config.jwtSecret + (user.password_hash || ''), { expiresIn: '1h' });

export async function verifyResetToken(token) {
  const decoded = jwt.decode(token);
  if (!decoded?.sub || decoded.purpose !== 'reset') return null;
  const { rows } = await query('select * from users where id = $1', [decoded.sub]);
  const user = rows[0];
  if (!user) return null;
  try {
    jwt.verify(token, config.jwtSecret + (user.password_hash || ''));
    return user;
  } catch {
    return null;
  }
}
