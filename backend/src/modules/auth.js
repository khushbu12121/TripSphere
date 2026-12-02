const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { query, withTransaction } = require('../db/pool');
const { Errors } = require('../lib/errors');
const { ok, created } = require('../lib/response');
const validate = require('../lib/validate');
const h = require('../lib/asyncHandler');
const audit = require('../lib/audit');
const { authenticate } = require('../middleware/auth');
const { z, password } = require('./schemas');

const router = express.Router();
const REFRESH_COOKIE = 'ts_refresh';
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: config.isTest ? 1000 : 50, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait a few minutes and try again.' }, requestId: req.id }) });

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const publicUser = (u) => ({ id: u.id, email: u.email, fullName: u.full_name, phone: u.phone, role: u.role, createdAt: u.created_at });

function signAccess(user) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwt.accessSecret, { expiresIn: config.jwt.accessTtl, issuer: 'tripsphere' });
}

async function issueTokens(db, user, res) {
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  const expires = new Date(Date.now() + config.jwt.refreshTtlDays * 86400000);
  const { rows } = await db.query('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,$3) RETURNING id', [user.id, sha256(refreshToken), expires]);
  res.cookie(REFRESH_COOKIE, refreshToken, { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/api/v1/auth', expires });
  return { accessToken: signAccess(user), refreshToken, tokenId: rows[0].id, expiresIn: config.jwt.accessTtl };
}

router.post('/register', authLimiter, validate({ body: z.object({
  email: z.string().email().max(160).transform((s) => s.toLowerCase()),
  password,
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(20).optional(),
}) }), h(async (req, res) => {
  const { email, fullName, phone } = req.body;
  const hash = await bcrypt.hash(req.body.password, 10);
  const out = await withTransaction(async (db) => {
    const exists = await db.query('SELECT 1 FROM users WHERE email = $1', [email]);
    if (exists.rows[0]) throw Errors.conflict('EMAIL_TAKEN', 'An account with this email already exists');
    // Self-registration always creates a traveler; staff roles are granted by an administrator.
    const { rows } = await db.query(`INSERT INTO users (email, password_hash, full_name, phone, role) VALUES ($1,$2,$3,$4,'traveler') RETURNING *`, [email, hash, fullName, phone || null]);
    await audit(db, { actorId: rows[0].id, action: 'user.registered', entityType: 'user', entityId: rows[0].id, requestId: req.id });
    return { user: publicUser(rows[0]), ...(await issueTokens(db, rows[0], res)) };
  });
  created(res, out);
}));

router.post('/login', authLimiter, validate({ body: z.object({ email: z.string().email().transform((s) => s.toLowerCase()), password: z.string().min(1) }) }), h(async (req, res) => {
  const { rows } = await query('SELECT * FROM users WHERE email = $1', [req.body.email]);
  const user = rows[0];
  // constant-ish time: always run bcrypt
  const valid = await bcrypt.compare(req.body.password, user ? user.password_hash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
  if (!user || !valid) throw Errors.unauthorized('Invalid email or password');
  if (!user.is_active) throw Errors.forbidden('This account has been deactivated');
  const tokens = await issueTokens({ query }, user, res);
  await audit({ query }, { actorId: user.id, action: 'user.login', entityType: 'user', entityId: user.id, requestId: req.id });
  ok(res, { user: publicUser(user), ...tokens });
}));

// Rotating refresh tokens with reuse detection
router.post('/refresh', authLimiter, h(async (req, res) => {
  const token = req.cookies[REFRESH_COOKIE] || (req.body && req.body.refreshToken);
  if (!token) throw Errors.unauthorized('No refresh token');
  const out = await withTransaction(async (db) => {
    const { rows } = await db.query('SELECT rt.*, u.is_active FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id WHERE token_hash = $1 FOR UPDATE OF rt', [sha256(token)]);
    const rt = rows[0];
    if (!rt) throw Errors.unauthorized('Invalid refresh token');
    if (rt.revoked_at) {
      await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [rt.user_id]);
      await audit(db, { actorId: rt.user_id, action: 'auth.refresh_reuse_detected', entityType: 'user', entityId: rt.user_id, requestId: req.id });
      return { reuse: true };
    }
    if (new Date(rt.expires_at) < new Date() || !rt.is_active) throw Errors.unauthorized('Session expired');
    const u = (await db.query('SELECT * FROM users WHERE id = $1', [rt.user_id])).rows[0];
    const tokens = await issueTokens(db, u, res);
    await db.query('UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1', [rt.id, tokens.tokenId]);
    return { user: publicUser(u), ...tokens };
  });
  if (out.reuse) { res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' }); throw Errors.unauthorized('Session revoked. Please sign in again.'); }
  ok(res, out);
}));

router.post('/logout', h(async (req, res) => {
  const token = req.cookies[REFRESH_COOKIE] || (req.body && req.body.refreshToken);
  if (token) await query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [sha256(token)]);
  res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  ok(res, { loggedOut: true });
}));

router.get('/me', authenticate, h(async (req, res) => {
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  ok(res, publicUser(rows[0]));
}));

module.exports = { router, publicUser };
