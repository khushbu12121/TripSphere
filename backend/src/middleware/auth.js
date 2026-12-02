const jwt = require('jsonwebtoken');
const config = require('../config');
const { Errors } = require('../lib/errors');
const { query } = require('../db/pool');

// Verifies the Bearer access token and loads the (still active) user.
async function authenticate(req, _res, next) {
  try {
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) throw Errors.unauthorized();
    let payload;
    try {
      payload = jwt.verify(token, config.jwt.accessSecret, { issuer: 'tripsphere' });
    } catch (e) {
      throw Errors.unauthorized(e.name === 'TokenExpiredError' ? 'Access token expired' : 'Invalid access token');
    }
    const { rows } = await query('SELECT id, email, full_name, role, is_active FROM users WHERE id = $1', [payload.sub]);
    const user = rows[0];
    if (!user || !user.is_active) throw Errors.unauthorized('Account disabled or not found');
    req.user = { id: user.id, email: user.email, name: user.full_name, role: user.role };
    next();
  } catch (e) { next(e); }
}

// Optional auth: attaches req.user when a valid token is present, never fails.
async function optionalAuth(req, res, next) {
  if (!req.get('authorization')) return next();
  return authenticate(req, res, (err) => next(err && err.status === 401 ? undefined : err));
}

const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(Errors.unauthorized());
  if (!roles.includes(req.user.role)) return next(Errors.forbidden());
  next();
};

module.exports = { authenticate, optionalAuth, requireRole };
