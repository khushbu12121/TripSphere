const express = require('express');
const bcrypt = require('bcryptjs');
const { query } = require('../db/pool');
const { Errors } = require('../lib/errors');
const { ok } = require('../lib/response');
const validate = require('../lib/validate');
const h = require('../lib/asyncHandler');
const audit = require('../lib/audit');
const { authenticate } = require('../middleware/auth');
const { publicUser } = require('./auth');
const { z, password } = require('./schemas');

const router = express.Router();
router.use(authenticate);

router.patch('/me', validate({ body: z.object({ fullName: z.string().trim().min(2).max(120).optional(), phone: z.string().trim().max(20).nullable().optional() }) }), h(async (req, res) => {
  const { fullName, phone } = req.body;
  const { rows } = await query(
    `UPDATE users SET full_name = COALESCE($2, full_name), phone = CASE WHEN $4 THEN $3 ELSE phone END, updated_at = now() WHERE id = $1 RETURNING *`,
    [req.user.id, fullName || null, phone || null, phone !== undefined],
  );
  await audit({ query }, { actorId: req.user.id, action: 'user.profile_updated', entityType: 'user', entityId: req.user.id, requestId: req.id });
  ok(res, publicUser(rows[0]));
}));

router.post('/me/password', validate({ body: z.object({ currentPassword: z.string().min(1), newPassword: password }) }), h(async (req, res) => {
  const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(req.body.currentPassword, rows[0].password_hash))) throw Errors.badRequest('Current password is incorrect');
  await query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [req.user.id, await bcrypt.hash(req.body.newPassword, 10)]);
  await query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.user.id]);
  await audit({ query }, { actorId: req.user.id, action: 'user.password_changed', entityType: 'user', entityId: req.user.id, requestId: req.id });
  ok(res, { changed: true });
}));

module.exports = router;
