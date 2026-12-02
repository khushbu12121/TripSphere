const express = require('express');
const { query } = require('../db/pool');
const { Errors } = require('../lib/errors');
const { ok, created } = require('../lib/response');
const validate = require('../lib/validate');
const h = require('../lib/asyncHandler');
const { authenticate } = require('../middleware/auth');
const { z, isoDate, idParam, uuid } = require('./schemas');

const router = express.Router();
router.use(authenticate);

async function own(userId, id) {
  const { rows } = await query('SELECT * FROM itineraries WHERE id = $1 AND user_id = $2', [id, userId]);
  if (!rows[0]) throw Errors.notFound('Itinerary');
  return rows[0];
}

router.get('/', h(async (req, res) => {
  const { rows } = await query(
    `SELECT i.*, count(ii.id)::int AS item_count,
            (SELECT r.status FROM itinerary_items x JOIN reservations r ON r.id = x.reservation_id WHERE x.itinerary_id = i.id LIMIT 1) AS booking_status
       FROM itineraries i LEFT JOIN itinerary_items ii ON ii.itinerary_id = i.id
      WHERE i.user_id = $1 GROUP BY i.id ORDER BY i.start_date NULLS LAST, i.created_at DESC`,
    [req.user.id],
  );
  ok(res, rows);
}));

router.post('/', validate({ body: z.object({ title: z.string().trim().min(2).max(120), startDate: isoDate.optional(), endDate: isoDate.optional(), notes: z.string().max(1000).optional() })
  .refine((b) => !b.startDate || !b.endDate || b.endDate >= b.startDate, { message: 'End date must be after start date', path: ['endDate'] }) }), h(async (req, res) => {
  const { rows } = await query('INSERT INTO itineraries (user_id, title, start_date, end_date, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [req.user.id, req.body.title, req.body.startDate || null, req.body.endDate || null, req.body.notes || null]);
  created(res, rows[0]);
}));

router.get('/:id', validate({ params: idParam }), h(async (req, res) => {
  const it = await own(req.user.id, req.params.id);
  const { rows } = await query(
    `SELECT ii.*, r.reference, r.status AS reservation_status FROM itinerary_items ii LEFT JOIN reservations r ON r.id = ii.reservation_id
      WHERE ii.itinerary_id = $1 ORDER BY ii.starts_at`, [it.id]);
  ok(res, { ...it, items: rows });
}));

router.delete('/:id', validate({ params: idParam }), h(async (req, res) => {
  await own(req.user.id, req.params.id);
  await query('DELETE FROM itineraries WHERE id = $1', [req.params.id]);
  ok(res, { deleted: true });
}));

router.post('/:id/items', validate({ params: idParam, body: z.object({
  itemType: z.enum(['activity', 'transport', 'dining', 'note']), title: z.string().trim().min(2).max(140),
  startsAt: z.string().datetime({ offset: true }), location: z.string().max(200).optional(), notes: z.string().max(1000).optional(),
}) }), h(async (req, res) => {
  await own(req.user.id, req.params.id);
  const { rows } = await query('INSERT INTO itinerary_items (itinerary_id, item_type, title, starts_at, location, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [req.params.id, req.body.itemType, req.body.title, req.body.startsAt, req.body.location || null, req.body.notes || null]);
  created(res, rows[0]);
}));

router.delete('/:id/items/:itemId', validate({ params: z.object({ id: uuid, itemId: uuid }) }), h(async (req, res) => {
  await own(req.user.id, req.params.id);
  const { rowCount } = await query(`DELETE FROM itinerary_items WHERE id = $1 AND itinerary_id = $2 AND reservation_id IS NULL`, [req.params.itemId, req.params.id]);
  if (!rowCount) throw Errors.badRequest('Item not found or managed by a booking');
  ok(res, { deleted: true });
}));

module.exports = router;
