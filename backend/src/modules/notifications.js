const express = require('express');
const { query } = require('../db/pool');
const { ok } = require('../lib/response');
const validate = require('../lib/validate');
const h = require('../lib/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { idParam } = require('./schemas');

const router = express.Router();
router.use(authenticate);

router.get('/', h(async (req, res) => {
  const { rows } = await query('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30', [req.user.id]);
  const unread = await query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  ok(res, rows, { unread: unread.rows[0].n });
}));
router.post('/read-all', h(async (req, res) => {
  await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  ok(res, { ok: true });
}));
router.post('/:id/read', validate({ params: idParam }), h(async (req, res) => {
  await query('UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  ok(res, { ok: true });
}));

module.exports = router;
