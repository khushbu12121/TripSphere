// Booking support portal + administrator endpoints.
const express = require('express');
const bcrypt = require('bcryptjs');
const { query } = require('../db/pool');
const { Errors } = require('../lib/errors');
const { ok, created, paginate, pageMeta } = require('../lib/response');
const validate = require('../lib/validate');
const h = require('../lib/asyncHandler');
const audit = require('../lib/audit');
const { authenticate, requireRole } = require('../middleware/auth');
const booking = require('../services/booking');
const pricingClient = require('../integrations/pricingClient');
const { serializeReservation } = require('./bookings');
const { publicUser } = require('./auth');
const { z, uuid, idParam, password } = require('./schemas');

// ═════════════ SUPPORT ═════════════
const support = express.Router();
support.use(authenticate, requireRole('support_agent', 'admin'));

const listReservations = h(async (req, res) => {
  const p = paginate(req.query);
  const q = req.query.q ? String(req.query.q).trim() : null;
  const { rows } = await query(
    `SELECT r.id, r.reference, r.status, r.check_in, r.check_out, r.total_amount, r.created_at, r.units, r.guests_count,
            p.name AS property_name, p.city, u.full_name AS traveler_name, u.email AS traveler_email,
            (SELECT status FROM payment_transactions WHERE reservation_id = r.id ORDER BY created_at DESC LIMIT 1) AS payment_status,
            (SELECT status FROM refunds WHERE reservation_id = r.id ORDER BY created_at DESC LIMIT 1) AS refund_status,
            (SELECT status FROM cancellations WHERE reservation_id = r.id) AS cancellation_status,
            count(*) OVER()::int AS total_count
       FROM reservations r JOIN properties p ON p.id = r.property_id JOIN users u ON u.id = r.user_id
      WHERE ($1::text IS NULL OR r.reference ILIKE $1 OR u.email ILIKE $1 OR u.full_name ILIKE $1)
        AND ($2::text IS NULL OR r.status::text = $2)
      ORDER BY r.created_at DESC LIMIT $3 OFFSET $4`,
    [q ? `%${q}%` : null, req.query.status || null, p.limit, p.offset]);
  ok(res, rows.map(({ total_count, ...r }) => r), pageMeta(p, rows[0] ? rows[0].total_count : 0));
});
support.get('/reservations', listReservations);

support.get('/reservations/:id', validate({ params: idParam }), h(async (req, res) => {
  const r = await booking.loadReservationFor(req.user, req.params.id);
  const history = await query(
    `SELECT a.id, a.action, a.metadata, a.created_at, u.full_name AS actor_name, u.role AS actor_role
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
      WHERE (a.entity_type = 'reservation' AND a.entity_id = $1)
         OR (a.entity_type = 'payment' AND a.entity_id IN (SELECT id::text FROM payment_transactions WHERE reservation_id = $1::uuid))
         OR (a.entity_type = 'refund' AND a.entity_id IN (SELECT id::text FROM refunds WHERE reservation_id = $1::uuid))
         OR (a.entity_type = 'inventory_hold' AND a.entity_id = $2)
      ORDER BY a.created_at`, [r.id, r.hold_id || '']);
  ok(res, { ...(await serializeReservation(r, req.user)), history: history.rows });
}));

support.post('/reservations/:id/cancel', validate({ params: idParam, body: z.object({ reason: z.string().trim().min(3).max(500), waiveFee: z.boolean().default(false) }) }), h(async (req, res) => {
  const r = await booking.loadReservationFor(req.user, req.params.id);
  if (r.status !== 'confirmed') return ok(res, await booking.requestCancellation(req.user, r.id, req.body.reason, req.id));
  const q = await booking.cancellationQuote(r);
  const fee = req.body.waiveFee ? '0.00' : q.fee;
  const refund = req.body.waiveFee ? r.total_amount : q.refund_amount;
  ok(res, await booking.executeCancellation(r.id, { actor: req.user, fee, refundAmount: refund, reason: req.body.reason, requestId: req.id, policy: req.body.waiveFee ? 'fee_waived' : q.policy_applied, note: req.body.waiveFee ? 'Fee waived by support' : null }));
}));

support.get('/cancellations', validate({ query: z.object({ status: z.enum(['requested', 'approved', 'rejected']).optional() }) }), h(async (req, res) => {
  const { rows } = await query(
    `SELECT c.*, r.reference, r.total_amount, r.check_in, r.check_out, r.status AS reservation_status, p.name AS property_name,
            u.full_name AS requested_by_name, pu.full_name AS processed_by_name
       FROM cancellations c JOIN reservations r ON r.id = c.reservation_id JOIN properties p ON p.id = r.property_id
       JOIN users u ON u.id = c.requested_by LEFT JOIN users pu ON pu.id = c.processed_by
      WHERE ($1::text IS NULL OR c.status = $1) ORDER BY (c.status = 'requested') DESC, c.created_at DESC LIMIT 200`, [req.query.status || null]);
  ok(res, rows);
}));

support.post('/cancellations/:id/approve', validate({ params: idParam, body: z.object({ waiveFee: z.boolean().default(false), note: z.string().max(500).optional() }) }), h(async (req, res) => {
  const { rows } = await query('SELECT * FROM cancellations WHERE id = $1', [req.params.id]);
  const c = rows[0];
  if (!c) throw Errors.notFound('Cancellation request');
  if (c.status !== 'requested') throw Errors.conflict('INVALID_STATE', `Request is already ${c.status}`);
  const r = await booking.loadReservationFor(req.user, c.reservation_id);
  const fee = req.body.waiveFee ? '0.00' : c.fee_amount;
  const refund = req.body.waiveFee ? r.total_amount : c.refund_amount;
  ok(res, await booking.executeCancellation(r.id, { actor: req.user, fee, refundAmount: refund, reason: c.reason, requestId: req.id, policy: req.body.waiveFee ? 'fee_waived' : 'late_cancellation', note: req.body.note || (req.body.waiveFee ? 'Fee waived by support' : 'Approved by support') }));
}));

support.post('/cancellations/:id/reject', validate({ params: idParam, body: z.object({ note: z.string().trim().min(3).max(500) }) }), h(async (req, res) => {
  const { rows } = await query(`UPDATE cancellations SET status = 'rejected', processed_by = $2, resolution_note = $3, processed_at = now() WHERE id = $1 AND status = 'requested' RETURNING *`, [req.params.id, req.user.id, req.body.note]);
  if (!rows[0]) throw Errors.conflict('INVALID_STATE', 'Only pending requests can be rejected');
  const r = await query('SELECT user_id, reference FROM reservations WHERE id = $1', [rows[0].reservation_id]);
  await query(`INSERT INTO notifications (user_id, type, title, message, link) VALUES ($1,'cancellation_rejected','Cancellation request declined',$2,$3)`,
    [r.rows[0].user_id, `Your cancellation request for ${r.rows[0].reference} was declined: ${req.body.note}`, `/account/bookings/${rows[0].reservation_id}`]);
  await audit({ query }, { actorId: req.user.id, action: 'cancellation.rejected', entityType: 'reservation', entityId: rows[0].reservation_id, metadata: { note: req.body.note }, requestId: req.id });
  ok(res, rows[0]);
}));

support.get('/refunds', validate({ query: z.object({ status: z.enum(['pending', 'processing', 'completed', 'failed']).optional() }) }), h(async (req, res) => {
  const { rows } = await query(
    `SELECT f.*, r.reference, p.name AS property_name, u.full_name AS traveler_name, pu.full_name AS processed_by_name
       FROM refunds f JOIN reservations r ON r.id = f.reservation_id JOIN properties p ON p.id = r.property_id
       JOIN users u ON u.id = r.user_id LEFT JOIN users pu ON pu.id = f.processed_by
      WHERE ($1::text IS NULL OR f.status = $1) ORDER BY f.created_at DESC LIMIT 200`, [req.query.status || null]);
  ok(res, rows);
}));

support.patch('/refunds/:id', validate({ params: idParam, body: z.object({ status: z.enum(['processing', 'completed', 'failed', 'pending']), note: z.string().max(300).optional() }) }), h(async (req, res) => {
  ok(res, await booking.updateRefundStatus(req.user, req.params.id, req.body.status, req.body.note, req.id));
}));

support.post('/refunds/:id/retry', validate({ params: idParam }), h(async (req, res) => {
  ok(res, await booking.processRefund(req.params.id, req.user));
}));

support.post('/payments/:id/reconcile', validate({ params: idParam }), h(async (req, res) => {
  ok(res, await booking.reconcilePayment(req.params.id, req.id));
}));

// ═════════════ ADMIN ═════════════
const admin = express.Router();
admin.use(authenticate, requireRole('admin'));

admin.get('/overview', h(async (_req, res) => {
  const [users, props, resv, money, daily, recent, payStats, jobs] = await Promise.all([
    query(`SELECT role, count(*)::int AS n FROM users GROUP BY role`),
    query(`SELECT status, count(*)::int AS n FROM properties GROUP BY status`),
    query(`SELECT status, count(*)::int AS n FROM reservations GROUP BY status`),
    query(`SELECT (SELECT COALESCE(sum(amount),0) FROM payment_transactions WHERE status IN ('succeeded','refunded','partially_refunded')) AS gross_payments,
                  (SELECT COALESCE(sum(amount),0) FROM refunds WHERE status = 'completed') AS refunds_completed,
                  (SELECT COALESCE(sum(amount),0) FROM refunds WHERE status IN ('pending','processing','failed')) AS refunds_open`),
    query(`SELECT to_char(d, 'DD Mon') AS day, (SELECT count(*)::int FROM reservations r WHERE r.created_at::date = d AND r.status <> 'expired') AS bookings,
                  (SELECT COALESCE(sum(total_amount),0) FROM reservations r WHERE r.confirmed_at::date = d) AS revenue
             FROM generate_series(CURRENT_DATE - 29, CURRENT_DATE, interval '1 day') d ORDER BY d`),
    query(`SELECT a.action, a.entity_type, a.entity_id, a.created_at, u.full_name AS actor FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 12`),
    query(`SELECT count(*) FILTER (WHERE status IN ('succeeded','refunded','partially_refunded'))::int AS succeeded, count(*) FILTER (WHERE status = 'failed')::int AS failed, count(*) FILTER (WHERE status = 'initiated')::int AS pending FROM payment_transactions`),
    query(`SELECT job_name, status, details, created_at FROM job_runs ORDER BY id DESC LIMIT 5`),
  ]);
  const toObj = (r) => Object.fromEntries(r.rows.map((x) => [x.role || x.status, x.n]));
  ok(res, { usersByRole: toObj(users), propertiesByStatus: toObj(props), reservationsByStatus: toObj(resv), ...money.rows[0], payments: payStats.rows[0], daily: daily.rows, recentActivity: recent.rows, recentJobs: jobs.rows, pricingService: pricingClient.status() });
}));

admin.get('/analytics/destinations', h(async (req, res) => {
  const [resv, cap] = await Promise.all([
    query(`SELECT p.city, r.status::text AS status, r.total_amount, r.nights, r.units, r.check_in, r.created_at FROM reservations r JOIN properties p ON p.id = r.property_id WHERE r.status <> 'expired'`),
    query(`SELECT p.city, sum(i.total_units)::int AS room_nights_available FROM room_inventory i JOIN room_types rt ON rt.id = i.room_type_id JOIN properties p ON p.id = rt.property_id
            WHERE i.stay_date BETWEEN CURRENT_DATE - 60 AND CURRENT_DATE + 60 GROUP BY p.city`),
  ]);
  const out = await pricingClient.destinationAnalytics({
    reservations: resv.rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() })),
    capacity: cap.rows,
  }, { requestId: req.id });
  ok(res, out);
}));

admin.get('/users', validate({ query: z.object({ role: z.enum(['traveler', 'property_manager', 'support_agent', 'admin']).optional(), q: z.string().max(80).optional(), page: z.coerce.number().optional(), pageSize: z.coerce.number().optional() }) }), h(async (req, res) => {
  const p = paginate(req.query);
  const { rows } = await query(
    `SELECT u.*, (SELECT count(*)::int FROM reservations WHERE user_id = u.id) AS reservations,
            (SELECT count(*)::int FROM properties WHERE manager_id = u.id) AS properties, count(*) OVER()::int AS total_count
       FROM users u WHERE ($1::user_role IS NULL OR role = $1) AND ($2::text IS NULL OR email ILIKE $2 OR full_name ILIKE $2)
      ORDER BY u.created_at DESC LIMIT $3 OFFSET $4`, [req.query.role || null, req.query.q ? `%${req.query.q}%` : null, p.limit, p.offset]);
  ok(res, rows.map((u) => ({ ...publicUser(u), isActive: u.is_active, reservations: u.reservations, properties: u.properties })), pageMeta(p, rows[0] ? rows[0].total_count : 0));
}));

admin.post('/users', validate({ body: z.object({ email: z.string().email().transform((s) => s.toLowerCase()), fullName: z.string().trim().min(2).max(120), password, role: z.enum(['traveler', 'property_manager', 'support_agent', 'admin']) }) }), h(async (req, res) => {
  const exists = await query('SELECT 1 FROM users WHERE email = $1', [req.body.email]);
  if (exists.rows[0]) throw Errors.conflict('EMAIL_TAKEN', 'An account with this email already exists');
  const { rows } = await query('INSERT INTO users (email, password_hash, full_name, role) VALUES ($1,$2,$3,$4) RETURNING *', [req.body.email, await bcrypt.hash(req.body.password, 10), req.body.fullName, req.body.role]);
  await audit({ query }, { actorId: req.user.id, action: 'user.created', entityType: 'user', entityId: rows[0].id, metadata: { role: req.body.role }, requestId: req.id });
  created(res, { ...publicUser(rows[0]), isActive: true });
}));

admin.patch('/users/:id', validate({ params: idParam, body: z.object({ role: z.enum(['traveler', 'property_manager', 'support_agent', 'admin']).optional(), isActive: z.boolean().optional() }) }), h(async (req, res) => {
  if (req.params.id === req.user.id) throw Errors.badRequest('You cannot change your own role or status');
  const { rows: cur } = await query('SELECT * FROM users WHERE id = $1', [req.params.id]);
  if (!cur[0]) throw Errors.notFound('User');
  if (req.body.role && req.body.role !== 'property_manager' && cur[0].role === 'property_manager') {
    const owned = await query('SELECT count(*)::int AS n FROM properties WHERE manager_id = $1', [req.params.id]);
    if (owned.rows[0].n) throw Errors.conflict('HAS_PROPERTIES', 'Reassign this manager\'s properties before changing their role');
  }
  const { rows } = await query(`UPDATE users SET role = COALESCE($2, role), is_active = COALESCE($3, is_active), updated_at = now() WHERE id = $1 RETURNING *`, [req.params.id, req.body.role || null, req.body.isActive ?? null]);
  if (req.body.isActive === false || req.body.role) await query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
  await audit({ query }, { actorId: req.user.id, action: 'user.updated', entityType: 'user', entityId: req.params.id, metadata: { from: { role: cur[0].role, isActive: cur[0].is_active }, to: req.body }, requestId: req.id });
  ok(res, { ...publicUser(rows[0]), isActive: rows[0].is_active });
}));

admin.get('/properties', h(async (_req, res) => {
  const { rows } = await query(
    `SELECT p.id, p.name, p.slug, p.city, p.country, p.property_type, p.status, p.guest_rating, p.star_rating, p.created_at, u.full_name AS manager_name, u.email AS manager_email, u.id AS manager_id,
            (SELECT count(*)::int FROM room_types WHERE property_id = p.id) AS room_types,
            (SELECT count(*)::int FROM reservations WHERE property_id = p.id AND status IN ('confirmed','checked_in','completed')) AS bookings,
            (SELECT COALESCE(sum(total_amount),0) FROM reservations WHERE property_id = p.id AND status IN ('confirmed','checked_in','completed','no_show')) AS revenue
       FROM properties p JOIN users u ON u.id = p.manager_id ORDER BY p.name`);
  ok(res, rows);
}));

admin.patch('/properties/:id', validate({ params: idParam, body: z.object({ status: z.enum(['active', 'inactive', 'pending_review']).optional(), managerId: uuid.optional() }) }), h(async (req, res) => {
  if (req.body.managerId) {
    const m = await query(`SELECT role FROM users WHERE id = $1`, [req.body.managerId]);
    if (!m.rows[0] || m.rows[0].role !== 'property_manager') throw Errors.badRequest('Manager must be a property manager account');
  }
  const { rows } = await query('UPDATE properties SET status = COALESCE($2, status), manager_id = COALESCE($3, manager_id), updated_at = now() WHERE id = $1 RETURNING *', [req.params.id, req.body.status || null, req.body.managerId || null]);
  if (!rows[0]) throw Errors.notFound('Property');
  await audit({ query }, { actorId: req.user.id, action: 'property.admin_updated', entityType: 'property', entityId: req.params.id, metadata: req.body, requestId: req.id });
  ok(res, rows[0]);
}));

admin.get('/reservations', listReservations);

admin.get('/payments', validate({ query: z.object({ status: z.string().optional() }) }), h(async (req, res) => {
  const { rows } = await query(
    `SELECT pt.id, pt.amount, pt.currency, pt.status, pt.provider, pt.provider_ref, pt.card_brand, pt.card_last4, pt.failure_code, pt.created_at,
            r.reference, r.id AS reservation_id, u.full_name AS traveler_name
       FROM payment_transactions pt JOIN reservations r ON r.id = pt.reservation_id JOIN users u ON u.id = r.user_id
      WHERE ($1::text IS NULL OR pt.status = $1) ORDER BY pt.created_at DESC LIMIT 200`, [req.query.status || null]);
  ok(res, rows);
}));

admin.get('/audit-logs', validate({ query: z.object({ entityType: z.string().optional(), page: z.coerce.number().optional(), pageSize: z.coerce.number().optional() }) }), h(async (req, res) => {
  const p = paginate(req.query);
  const { rows } = await query(
    `SELECT a.*, u.full_name AS actor_name, count(*) OVER()::int AS total_count FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
      WHERE ($1::text IS NULL OR a.entity_type = $1) ORDER BY a.id DESC LIMIT $2 OFFSET $3`, [req.query.entityType || null, p.limit, p.offset]);
  ok(res, rows.map(({ total_count, ...r }) => r), pageMeta(p, rows[0] ? rows[0].total_count : 0));
}));

module.exports = { support, admin };
