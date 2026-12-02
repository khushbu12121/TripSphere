// Traveler-facing booking endpoints: holds, reservations, payments (+ provider webhook), cancellations.
const express = require('express');
const { query } = require('../db/pool');
const { Errors } = require('../lib/errors');
const { ok, created, paginate, pageMeta } = require('../lib/response');
const validate = require('../lib/validate');
const h = require('../lib/asyncHandler');
const { authenticate } = require('../middleware/auth');
const booking = require('../services/booking');
const gateway = require('../integrations/paymentGateway');
const logger = require('../lib/logger');
const { z, isoDate, uuid, idParam } = require('./schemas');

const holds = express.Router();
const reservations = express.Router();
const payments = express.Router();

const idemKey = (req, required = false) => {
  const k = req.get('Idempotency-Key');
  if (!k && required) throw Errors.badRequest('Idempotency-Key header is required for this operation');
  if (k && !/^[\w-]{8,100}$/.test(k)) throw Errors.badRequest('Idempotency-Key must be 8–100 characters [A-Za-z0-9_-]');
  return k || null;
};

// ───────────── holds ─────────────
holds.use(authenticate);
holds.post('/', validate({ body: z.object({
  roomTypeId: uuid, ratePlanId: uuid, checkIn: isoDate, checkOut: isoDate,
  guests: z.number().int().min(1).max(20), units: z.number().int().min(1).max(5).default(1),
  promoCode: z.string().trim().max(32).optional(),
}) }), h(async (req, res) => {
  if (req.user.role !== 'traveler') throw Errors.forbidden('Only traveler accounts can make bookings');
  const out = await booking.createHold(req.user, req.body, idemKey(req), req.id);
  (out.replayed ? ok : created)(res, out.hold);
}));
holds.get('/:id', validate({ params: idParam }), h(async (req, res) => ok(res, await booking.getHold(req.user, req.params.id))));
holds.delete('/:id', validate({ params: idParam }), h(async (req, res) => { await booking.releaseHoldById(req.user, req.params.id, req.id); ok(res, { released: true }); }));

// ───────────── reservations ─────────────
reservations.use(authenticate);

const guestSchema = z.object({
  firstName: z.string().trim().min(1).max(60), lastName: z.string().trim().min(1).max(60),
  email: z.string().email().max(160).optional().or(z.literal('').transform(() => undefined)),
  phone: z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, 'Invalid phone number').optional().or(z.literal('').transform(() => undefined)),
});

reservations.post('/', validate({ body: z.object({
  holdId: uuid,
  guests: z.array(guestSchema).min(1).max(20).refine((g) => !!g[0].email, 'Primary guest e-mail is required'),
  specialRequests: z.string().trim().max(500).optional(),
}) }), h(async (req, res) => {
  const out = await booking.createReservation(req.user, req.body, req.id);
  const r = await booking.loadReservationFor(req.user, out.reservationId);
  (out.replayed ? ok : created)(res, await serializeReservation(r, req.user));
}));

reservations.get('/', validate({ query: z.object({ status: z.string().optional(), scope: z.enum(['upcoming', 'past', 'all']).default('all'), page: z.coerce.number().optional(), pageSize: z.coerce.number().optional() }) }), h(async (req, res) => {
  const p = paginate(req.query);
  const scope = req.query.scope;
  const { rows } = await query(
    `SELECT r.id, r.reference, r.status, r.check_in, r.check_out, r.nights, r.guests_count, r.units, r.total_amount, r.currency, r.created_at,
            p.name AS property_name, p.slug, p.city, p.country, rt.name AS room_name,
            (SELECT url FROM property_images WHERE property_id = p.id ORDER BY sort_order LIMIT 1) AS cover_image,
            count(*) OVER()::int AS total_count
       FROM reservations r JOIN properties p ON p.id = r.property_id JOIN room_types rt ON rt.id = r.room_type_id
      WHERE r.user_id = $1
        AND ($2::text IS NULL OR r.status::text = $2)
        AND ($3 = 'all' OR ($3 = 'upcoming' AND r.check_out >= CURRENT_DATE AND r.status NOT IN ('cancelled','expired')) OR ($3 = 'past' AND (r.check_out < CURRENT_DATE OR r.status IN ('cancelled','expired'))))
        AND NOT (r.status = 'expired' AND r.created_at < now() - interval '1 day')
      ORDER BY r.check_in ${scope === 'past' ? 'DESC' : 'ASC'}, r.created_at DESC
      LIMIT $4 OFFSET $5`,
    [req.user.id, req.query.status || null, scope, p.limit, p.offset],
  );
  ok(res, rows.map(({ total_count, ...r }) => r), pageMeta(p, rows[0] ? rows[0].total_count : 0));
}));

// Safe lookup by booking reference: authenticated + ownership/staff check; 404 for both "missing" and "not yours".
reservations.get('/by-reference/:reference', h(async (req, res) => {
  const ref = String(req.params.reference).toUpperCase().trim();
  if (!/^TS-[A-Z0-9]{8}$/.test(ref)) throw Errors.notFound('Reservation');
  const { rows } = await query('SELECT id FROM reservations WHERE reference = $1', [ref]);
  if (!rows[0]) throw Errors.notFound('Reservation');
  const r = await booking.loadReservationFor(req.user, rows[0].id);
  ok(res, await serializeReservation(r, req.user));
}));

reservations.get('/:id', validate({ params: idParam }), h(async (req, res) => {
  const r = await booking.loadReservationFor(req.user, req.params.id);
  ok(res, await serializeReservation(r, req.user));
}));

reservations.get('/:id/cancellation-quote', validate({ params: idParam }), h(async (req, res) => {
  const r = await booking.loadReservationFor(req.user, req.params.id);
  ok(res, await booking.cancellationQuote(r));
}));

reservations.post('/:id/cancel', validate({ params: idParam, body: z.object({ reason: z.string().trim().max(500).optional().default('') }) }), h(async (req, res) => {
  const out = await booking.requestCancellation(req.user, req.params.id, req.body.reason, req.id);
  ok(res, out);
}));

async function serializeReservation(r, viewer) {
  const [guests, pays, refunds, canc, items] = await Promise.all([
    query('SELECT first_name, last_name, email, phone, is_primary FROM guests WHERE reservation_id = $1 ORDER BY is_primary DESC', [r.id]),
    query('SELECT id, amount, currency, status, provider, provider_ref, card_brand, card_last4, failure_code, failure_message, created_at FROM payment_transactions WHERE reservation_id = $1 ORDER BY created_at', [r.id]),
    query('SELECT id, amount, status, reason, provider_ref, failure_message, created_at, updated_at FROM refunds WHERE reservation_id = $1 ORDER BY created_at', [r.id]),
    query('SELECT id, status, reason, fee_amount, refund_amount, resolution_note, created_at, processed_at FROM cancellations WHERE reservation_id = $1', [r.id]),
    query(`SELECT ii.id, ii.item_type, ii.title, ii.starts_at, ii.location, ii.notes, ii.itinerary_id FROM itinerary_items ii WHERE ii.reservation_id = $1 ORDER BY starts_at`, [r.id]),
  ]);
  const isStaff = viewer.role !== 'traveler';
  return {
    id: r.id, reference: r.reference, status: r.status, holdId: r.hold_id,
    checkIn: r.check_in, checkOut: r.check_out, nights: r.nights, guestsCount: r.guests_count, units: r.units,
    currency: r.currency, subtotal: r.subtotal, discountTotal: r.discount_total, taxTotal: r.tax_total, totalAmount: r.total_amount,
    priceBreakdown: r.price_breakdown, isRefundable: r.is_refundable, specialRequests: r.special_requests,
    createdAt: r.created_at, confirmedAt: r.confirmed_at, cancelledAt: r.cancelled_at,
    property: { id: r.property_id, name: r.property_name, slug: r.property_slug, city: r.city, country: r.country, address: r.address, latitude: r.latitude, longitude: r.longitude, coverImage: r.cover_image, checkInTime: r.check_in_time.slice(0, 5), checkOutTime: r.check_out_time.slice(0, 5), freeCancelHours: r.free_cancel_hours, lateCancelFeePct: r.late_cancel_fee_pct },
    roomType: { id: r.room_type_id, name: r.room_name, imageUrl: r.room_image },
    ratePlan: { id: r.rate_plan_id, name: r.plan_name, breakfastIncluded: r.breakfast_included },
    traveler: isStaff ? { id: r.user_id, name: r.user_name, email: r.user_email } : undefined,
    guests: guests.rows.map((g) => ({ firstName: g.first_name, lastName: g.last_name, email: g.email, phone: g.phone, isPrimary: g.is_primary })),
    payments: pays.rows.map((p) => ({ id: p.id, amount: p.amount, currency: p.currency, status: p.status, provider: p.provider, providerRef: isStaff ? p.provider_ref : undefined, cardBrand: p.card_brand, cardLast4: p.card_last4, failureCode: p.failure_code, failureMessage: p.failure_message, createdAt: p.created_at })),
    refunds: refunds.rows.map((f) => ({ id: f.id, amount: f.amount, status: f.status, reason: f.reason, providerRef: isStaff ? f.provider_ref : undefined, failureMessage: f.failure_message, createdAt: f.created_at, updatedAt: f.updated_at })),
    cancellation: canc.rows[0] ? { id: canc.rows[0].id, status: canc.rows[0].status, reason: canc.rows[0].reason, fee: canc.rows[0].fee_amount, refundAmount: canc.rows[0].refund_amount, resolutionNote: canc.rows[0].resolution_note, createdAt: canc.rows[0].created_at, processedAt: canc.rows[0].processed_at } : null,
    itinerary: items.rows.map((i) => ({ id: i.id, itineraryId: i.itinerary_id, type: i.item_type, title: i.title, startsAt: i.starts_at, location: i.location, notes: i.notes })),
  };
}

// ───────────── payments ─────────────
// Provider webhook: raw body + HMAC signature verification, de-duplicated by event id.
payments.post('/webhook', express.raw({ type: '*/*', limit: '100kb' }), h(async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!gateway.verifySignature(raw, req.get('mockpay-signature'))) {
    logger.warn({ requestId: req.id }, 'Rejected webhook with invalid signature');
    throw Errors.badRequest('Invalid webhook signature');
  }
  let event;
  try { event = JSON.parse(raw); } catch { throw Errors.badRequest('Malformed event'); }
  if (!event.id || !event.type || !event.data) throw Errors.badRequest('Malformed event');
  let out;
  if (event.type === 'charge.succeeded' || event.type === 'charge.failed') {
    const paymentId = event.data.metadata && event.data.metadata.paymentId;
    if (!paymentId) throw Errors.badRequest('Event missing payment metadata');
    out = await booking.applyPaymentResult({ paymentId, result: event.data, source: 'webhook', eventId: event.id, eventType: event.type, requestId: req.id });
    out = { duplicate: !!out.duplicate, paymentStatus: out.payment && out.payment.status };
  } else if (event.type === 'refund.succeeded' || event.type === 'refund.failed') {
    out = await booking.applyRefundEvent({ eventId: event.id, eventType: event.type, data: event.data });
  } else out = { ignored: true };
  ok(res, { received: true, ...out });
}));

payments.post('/', authenticate, validate({ body: z.object({
  reservationId: uuid,
  card: z.object({
    number: z.string().transform((s) => s.replace(/[\s-]/g, '')).refine((s) => /^\d{12,19}$/.test(s), 'Card number must be 12–19 digits'),
    expMonth: z.coerce.number().int().min(1).max(12), expYear: z.coerce.number().int().min(2024).max(2100),
    cvc: z.string().regex(/^\d{3,4}$/, 'Invalid CVC'), name: z.string().trim().min(2).max(80),
  }).refine((c) => new Date(Date.UTC(c.expYear, c.expMonth, 1)) > new Date(), { message: 'Card has expired', path: ['expMonth'] }),
}) }), h(async (req, res) => {
  const out = await booking.payReservation(req.user, req.body.reservationId, req.body.card, idemKey(req, true), req.id);
  if (out.status === 'failed') {
    return res.status(402).json({ success: false, error: { code: 'PAYMENT_FAILED', message: out.failureMessage || 'Payment failed', details: out }, requestId: req.id });
  }
  ok(res, out, undefined, out.status === 'processing' ? 202 : 200);
}));

payments.get('/:id/status', authenticate, validate({ params: idParam }), h(async (req, res) => {
  const { rows } = await query('SELECT p.*, r.user_id, r.status AS reservation_status, r.reference FROM payment_transactions p JOIN reservations r ON r.id = p.reservation_id WHERE p.id = $1', [req.params.id]);
  const p = rows[0];
  if (!p || (p.user_id !== req.user.id && !['support_agent', 'admin'].includes(req.user.role))) throw Errors.notFound('Payment');
  // A traveler polling a stuck payment triggers reconciliation with the provider
  if (p.status === 'initiated' && Date.now() - new Date(p.created_at) > 3000) await booking.reconcilePayment(p.id, req.id).catch(() => {});
  const { rows: fresh } = await query('SELECT p.status, p.failure_message, r.status AS reservation_status, r.reference, r.id AS reservation_id FROM payment_transactions p JOIN reservations r ON r.id = p.reservation_id WHERE p.id = $1', [p.id]);
  ok(res, { paymentId: p.id, status: fresh[0].status, failureMessage: fresh[0].failure_message, reservationStatus: fresh[0].reservation_status, reference: fresh[0].reference, reservationId: fresh[0].reservation_id });
}));

module.exports = { holds, reservations, payments, serializeReservation };
