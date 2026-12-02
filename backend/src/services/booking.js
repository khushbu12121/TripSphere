// Booking workflow: holds → reservation → payment → confirmation, plus expiry,
// cancellation and refunds. All state changes are transactional and idempotent.
const config = require('../config');
const { query, withTransaction } = require('../db/pool');
const { Errors } = require('../lib/errors');
const { nightsBetween, todayIn, addDays, localToUtc } = require('../lib/dates');
const audit = require('../lib/audit');
const cache = require('../lib/cache');
const logger = require('../lib/logger');
const metrics = require('../middleware/metrics');
const inventory = require('./inventory');
const notify = require('./notify');
const pricing = require('./pricing');
const pricingClient = require('../integrations/pricingClient');
const gateway = require('../integrations/paymentGateway');
const bookingReference = require('../lib/reference');

const MAX_NIGHTS = 30;
const MAX_ACTIVE_HOLDS_PER_USER = 3;
const STAFF = ['support_agent', 'admin'];

const invalidateSearch = () => cache.delPattern('search:*');

// ───────────────────────── helpers ─────────────────────────
async function loadBookable(db, roomTypeId, ratePlanId) {
  const { rows } = await db.query(
    `SELECT rt.*, row_to_json(p) AS property, row_to_json(rp) AS rate_plan
       FROM room_types rt
       JOIN properties p ON p.id = rt.property_id
       JOIN rate_plans rp ON rp.id = $2 AND rp.room_type_id = rt.id
      WHERE rt.id = $1`,
    [roomTypeId, ratePlanId],
  );
  const rt = rows[0];
  if (!rt) throw Errors.notFound('Room or rate plan');
  if (!rt.is_active || rt.property.status !== 'active' || !rt.rate_plan.is_active) {
    throw Errors.conflict('NOT_BOOKABLE', 'This room is not currently available for booking');
  }
  const { property, rate_plan: ratePlan, ...roomType } = rt;
  return { property, roomType, ratePlan };
}

function validateStay({ checkIn, checkOut, guests, units, roomType, ratePlan, property }) {
  const today = todayIn(property.timezone);
  if (checkIn < today) throw Errors.badRequest('Check-in date cannot be in the past');
  if (checkOut <= checkIn) throw Errors.badRequest('Check-out must be after check-in');
  if (checkIn > addDays(today, 365)) throw Errors.badRequest('Bookings open up to 365 days in advance');
  const nights = nightsBetween(checkIn, checkOut);
  if (nights > MAX_NIGHTS) throw Errors.badRequest(`Maximum stay is ${MAX_NIGHTS} nights`);
  if (nights < ratePlan.min_nights) throw Errors.badRequest(`${ratePlan.name} requires a minimum stay of ${ratePlan.min_nights} nights`);
  if (guests > roomType.max_guests * units) throw Errors.badRequest(`${roomType.name} fits at most ${roomType.max_guests} guests per room`);
}

const holdSummary = (h) => ({
  id: h.id,
  status: h.status,
  roomTypeId: h.room_type_id,
  ratePlanId: h.rate_plan_id,
  checkIn: h.check_in,
  checkOut: h.check_out,
  units: h.units,
  guests: h.guests,
  quote: h.quote,
  expiresAt: h.expires_at,
  secondsRemaining: Math.max(0, Math.floor((new Date(h.expires_at) - Date.now()) / 1000)),
});

// ───────────────────────── holds ─────────────────────────
async function createHold(user, input, idempotencyKey, requestId) {
  const { roomTypeId, ratePlanId, checkIn, checkOut, guests, units = 1, promoCode } = input;

  if (idempotencyKey) {
    const { rows } = await query('SELECT * FROM inventory_holds WHERE user_id = $1 AND idempotency_key = $2', [user.id, idempotencyKey]);
    if (rows[0]) return { hold: holdSummary(rows[0]), replayed: true };
  }

  const ctx = await loadBookable({ query }, roomTypeId, ratePlanId);
  validateStay({ checkIn, checkOut, guests, units, ...ctx });

  // Free stale holds first so expired inventory is never mistaken for sold-out.
  await expireHolds({ roomTypeId });

  const { rows: active } = await query(`SELECT count(*)::int AS n FROM inventory_holds WHERE user_id = $1 AND status = 'active' AND expires_at > now()`, [user.id]);
  if (active[0].n >= MAX_ACTIVE_HOLDS_PER_USER) {
    throw Errors.conflict('TOO_MANY_HOLDS', 'You already have several rooms on hold. Complete or release one before starting another booking.');
  }

  // Price from a non-locking snapshot (keeps the network call outside the lock window).
  const quote = await pricing.quoteStay({ ...ctx, checkIn, checkOut, guests, units, promoCode }, { requestId });

  const hold = await withTransaction(async (db) => {
    await inventory.hold(db, { roomTypeId, checkIn, checkOut, units });
    const { rows } = await db.query(
      `INSERT INTO inventory_holds (user_id, room_type_id, rate_plan_id, check_in, check_out, units, guests, quote, idempotency_key, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + ($10 || ' minutes')::interval) RETURNING *`,
      [user.id, roomTypeId, ratePlanId, checkIn, checkOut, units, guests, quote, idempotencyKey || null, String(config.holdTtlMinutes)],
    );
    await audit(db, { actorId: user.id, action: 'hold.created', entityType: 'inventory_hold', entityId: rows[0].id, metadata: { roomTypeId, checkIn, checkOut, units }, requestId });
    return rows[0];
  });
  metrics.inc('holds_created');
  invalidateSearch();
  return { hold: { ...holdSummary(hold), property: { id: ctx.property.id, name: ctx.property.name, slug: ctx.property.slug, city: ctx.property.city }, roomType: { id: ctx.roomType.id, name: ctx.roomType.name }, ratePlan: { id: ctx.ratePlan.id, name: ctx.ratePlan.name, isRefundable: ctx.ratePlan.is_refundable } }, replayed: false };
}

async function getHold(user, id) {
  const { rows } = await query(
    `SELECT h.*, p.id AS property_id, p.name AS property_name, p.slug, p.city, p.country, p.check_in_time, p.check_out_time,
            p.free_cancel_hours, p.late_cancel_fee_pct,
            rt.name AS room_name, rt.image_url, rp.name AS plan_name, rp.is_refundable, rp.breakfast_included,
            (SELECT url FROM property_images WHERE property_id = p.id ORDER BY sort_order LIMIT 1) AS cover_image,
            (SELECT id FROM reservations WHERE hold_id = h.id) AS reservation_id
       FROM inventory_holds h
       JOIN room_types rt ON rt.id = h.room_type_id
       JOIN properties p ON p.id = rt.property_id
       JOIN rate_plans rp ON rp.id = h.rate_plan_id
      WHERE h.id = $1`,
    [id],
  );
  const h = rows[0];
  if (!h || h.user_id !== user.id) throw Errors.notFound('Hold');
  return {
    ...holdSummary(h),
    reservationId: h.reservation_id,
    property: { id: h.property_id, name: h.property_name, slug: h.slug, city: h.city, country: h.country, coverImage: h.cover_image, checkInTime: h.check_in_time, checkOutTime: h.check_out_time, freeCancelHours: h.free_cancel_hours, lateCancelFeePct: h.late_cancel_fee_pct },
    roomType: { id: h.room_type_id, name: h.room_name, imageUrl: h.image_url },
    ratePlan: { id: h.rate_plan_id, name: h.plan_name, isRefundable: h.is_refundable, breakfastIncluded: h.breakfast_included },
  };
}

// Release one hold (user abandoned checkout). Linked unpaid reservation is expired.
async function releaseHoldById(user, id, requestId) {
  await withTransaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM inventory_holds WHERE id = $1 FOR UPDATE', [id]);
    const h = rows[0];
    if (!h || h.user_id !== user.id) throw Errors.notFound('Hold');
    if (h.status !== 'active') return;
    await releaseLockedHold(db, h, 'released');
    await audit(db, { actorId: user.id, action: 'hold.released', entityType: 'inventory_hold', entityId: id, requestId });
  });
  invalidateSearch();
}

async function releaseLockedHold(db, h, newStatus) {
  await db.query(
    `UPDATE reservations SET status = 'expired', updated_at = now()
      WHERE hold_id = $1 AND status IN ('pending_payment','payment_failed')`,
    [h.id],
  );
  await inventory.releaseHold(db, { roomTypeId: h.room_type_id, checkIn: h.check_in, checkOut: h.check_out, units: h.units });
  await db.query(`UPDATE inventory_holds SET status = $2, released_at = now() WHERE id = $1`, [h.id, newStatus]);
}

// Expire overdue holds. Safe to run concurrently (SKIP LOCKED) from API and worker.
async function expireHolds({ roomTypeId = null, limit = 200 } = {}) {
  const expired = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `SELECT * FROM inventory_holds
        WHERE status = 'active' AND expires_at <= now() AND ($1::uuid IS NULL OR room_type_id = $1)
        ORDER BY expires_at LIMIT $2 FOR UPDATE SKIP LOCKED`,
      [roomTypeId, limit],
    );
    for (const h of rows) {
      await releaseLockedHold(db, h, 'expired');
      await audit(db, { action: 'hold.expired', entityType: 'inventory_hold', entityId: h.id, metadata: { roomTypeId: h.room_type_id, units: h.units } });
    }
    return rows.length;
  });
  if (expired) { metrics.inc('holds_expired', expired); invalidateSearch(); }
  return expired;
}

// ───────────────────────── reservations ─────────────────────────
async function createReservation(user, { holdId, guests, specialRequests }, requestId) {
  return withTransaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM inventory_holds WHERE id = $1 FOR UPDATE', [holdId]);
    const h = rows[0];
    if (!h || h.user_id !== user.id) throw Errors.notFound('Hold');

    const existing = await db.query('SELECT id, reference, status FROM reservations WHERE hold_id = $1', [holdId]);
    if (existing.rows[0]) {
      // Idempotent: repeat submission updates guest details on the same pending reservation
      const r = existing.rows[0];
      if (['pending_payment', 'payment_failed'].includes(r.status)) await replaceGuests(db, r.id, guests, specialRequests);
      return { reservationId: r.id, reference: r.reference, replayed: true };
    }
    if (h.status !== 'active' || new Date(h.expires_at) <= new Date()) {
      throw Errors.gone('HOLD_EXPIRED', 'Your room hold has expired. Please search again to re-check availability.');
    }
    const { rows: meta } = await db.query(
      `SELECT rt.property_id, rp.is_refundable FROM room_types rt JOIN rate_plans rp ON rp.id = $2 WHERE rt.id = $1`,
      [h.room_type_id, h.rate_plan_id],
    );
    const q = h.quote;
    const ins = await db.query(
      `INSERT INTO reservations (reference, user_id, property_id, room_type_id, rate_plan_id, hold_id, check_in, check_out,
         guests_count, units, subtotal, discount_total, tax_total, total_amount, price_breakdown, is_refundable, special_requests)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id, reference`,
      [bookingReference(), user.id, meta[0].property_id, h.room_type_id, h.rate_plan_id, h.id, h.check_in, h.check_out,
        h.guests, h.units, q.subtotal, q.discount_total, q.tax.amount, q.total, q, meta[0].is_refundable, specialRequests || null],
    );
    const r = ins.rows[0];
    await replaceGuests(db, r.id, guests, specialRequests);
    await audit(db, { actorId: user.id, action: 'reservation.created', entityType: 'reservation', entityId: r.id, metadata: { reference: r.reference, holdId }, requestId });
    return { reservationId: r.id, reference: r.reference, replayed: false };
  });
}

async function replaceGuests(db, reservationId, guests, specialRequests) {
  await db.query('DELETE FROM guests WHERE reservation_id = $1', [reservationId]);
  for (const [i, g] of guests.entries()) {
    await db.query(
      `INSERT INTO guests (reservation_id, first_name, last_name, email, phone, is_primary) VALUES ($1,$2,$3,$4,$5,$6)`,
      [reservationId, g.firstName, g.lastName, g.email || null, g.phone || null, i === 0],
    );
  }
  if (specialRequests !== undefined) await db.query('UPDATE reservations SET special_requests = $2 WHERE id = $1', [reservationId, specialRequests || null]);
}

// Resource-level authorization for a single reservation.
async function loadReservationFor(user, id, db = { query }) {
  const { rows } = await db.query(
    `SELECT r.*, p.manager_id, p.name AS property_name, p.slug AS property_slug, p.city, p.country, p.address, p.timezone,
            p.check_in_time, p.check_out_time, p.free_cancel_hours, p.late_cancel_fee_pct, p.latitude, p.longitude,
            rt.name AS room_name, rt.image_url AS room_image, rp.name AS plan_name, rp.breakfast_included,
            u.email AS user_email, u.full_name AS user_name,
            (SELECT url FROM property_images WHERE property_id = p.id ORDER BY sort_order LIMIT 1) AS cover_image
       FROM reservations r
       JOIN properties p ON p.id = r.property_id
       JOIN room_types rt ON rt.id = r.room_type_id
       JOIN rate_plans rp ON rp.id = r.rate_plan_id
       JOIN users u ON u.id = r.user_id
      WHERE r.id = $1`,
    [id],
  );
  const r = rows[0];
  const allowed = r && (r.user_id === user.id || STAFF.includes(user.role) || (user.role === 'property_manager' && r.manager_id === user.id));
  // 404 (not 403) so reservation IDs/references cannot be probed
  if (!allowed) throw Errors.notFound('Reservation');
  return r;
}

// ───────────────────────── payments ─────────────────────────
async function payReservation(user, reservationId, card, idempotencyKey, requestId) {
  const r = await loadReservationFor(user, reservationId);
  if (r.user_id !== user.id) throw Errors.forbidden('Only the traveler who made the booking can pay for it');

  // Same idempotency key → return the original outcome, never charge twice
  const prior = await query('SELECT * FROM payment_transactions WHERE reservation_id = $1 AND idempotency_key = $2', [r.id, idempotencyKey]);
  if (prior.rows[0] && prior.rows[0].status !== 'initiated') return paymentOutcome(r.id, prior.rows[0], true);

  if (r.status === 'confirmed') {
    const paid = await query(`SELECT * FROM payment_transactions WHERE reservation_id = $1 AND status = 'succeeded'`, [r.id]);
    if (paid.rows[0]) return paymentOutcome(r.id, paid.rows[0], true);
  }
  if (!['pending_payment', 'payment_failed'].includes(r.status)) {
    throw Errors.conflict('INVALID_STATE', `This reservation is ${r.status.replace('_', ' ')} and cannot be paid`);
  }

  // Short transaction: verify hold is alive and record the attempt before calling the provider.
  const payment = await withTransaction(async (db) => {
    const { rows: hs } = await db.query('SELECT * FROM inventory_holds WHERE id = $1 FOR UPDATE', [r.hold_id]);
    const h = hs[0];
    const { rows: cur } = await db.query('SELECT status FROM reservations WHERE id = $1 FOR UPDATE', [r.id]);
    if (cur[0].status === 'confirmed') return { alreadyPaid: true };
    if (!h || h.status !== 'active' || new Date(h.expires_at) <= new Date()) {
      throw Errors.gone('HOLD_EXPIRED', 'Your room hold expired before payment. You have not been charged.');
    }
    const inflight = await db.query(
      `SELECT id FROM payment_transactions WHERE reservation_id = $1 AND status = 'initiated' AND idempotency_key <> $2 AND created_at > now() - interval '2 minutes'`,
      [r.id, idempotencyKey],
    );
    if (inflight.rows[0]) throw Errors.conflict('PAYMENT_IN_PROGRESS', 'A payment for this booking is already being processed');
    const { rows } = await db.query(
      `INSERT INTO payment_transactions (reservation_id, amount, currency, status, idempotency_key)
       VALUES ($1,$2,$3,'initiated',$4)
       ON CONFLICT (reservation_id, idempotency_key) DO UPDATE SET updated_at = now()
       RETURNING *`,
      [r.id, r.total_amount, r.currency, idempotencyKey],
    );
    return rows[0];
  });
  if (payment.alreadyPaid) {
    const paid = await query(`SELECT * FROM payment_transactions WHERE reservation_id = $1 AND status = 'succeeded' ORDER BY created_at LIMIT 1`, [r.id]);
    return paymentOutcome(r.id, paid.rows[0], true);
  }

  let result;
  try {
    result = await gateway.charge({
      amount: r.total_amount, currency: r.currency, card, idempotencyKey: payment.id,
      metadata: { paymentId: payment.id, reservationId: r.id, reference: r.reference },
    });
  } catch (err) {
    if (err.code === 'GATEWAY_TIMEOUT') {
      logger.warn({ paymentId: payment.id, requestId }, 'Payment provider timeout — awaiting webhook/reconciliation');
      await audit({ query }, { actorId: user.id, action: 'payment.timeout', entityType: 'payment', entityId: payment.id, requestId });
      return { status: 'processing', paymentId: payment.id, reservationId: r.id, message: 'We are confirming your payment with the bank. This usually takes a few seconds.' };
    }
    throw err;
  }
  const applied = await applyPaymentResult({ paymentId: payment.id, result, source: 'api', requestId });
  return paymentOutcome(r.id, applied.payment, false);
}

async function paymentOutcome(reservationId, p, replayed) {
  const { rows } = await query('SELECT status, reference FROM reservations WHERE id = $1', [reservationId]);
  return {
    paymentId: p.id,
    reservationId,
    reference: rows[0].reference,
    status: p.status,
    reservationStatus: rows[0].status,
    failureCode: p.failure_code,
    failureMessage: p.failure_message,
    replayed,
  };
}

// Single idempotent entry point for payment results from the API response, webhooks and reconciliation.
async function applyPaymentResult({ paymentId, result, source, eventId = null, eventType = null, requestId = null }) {
  let late = null;
  const out = await withTransaction(async (db) => {
    if (eventId) {
      const ins = await db.query(
        `INSERT INTO payment_events (provider_event_id, event_type, provider_ref, payload) VALUES ($1,$2,$3,$4)
         ON CONFLICT (provider_event_id) DO NOTHING RETURNING provider_event_id`,
        [eventId, eventType, result.providerRef || null, result],
      );
      if (!ins.rows[0]) {
        const p = await db.query('SELECT * FROM payment_transactions WHERE id = $1', [paymentId]);
        return { payment: p.rows[0], duplicate: true };
      }
    }
    // lock order: hold → reservation → payment → inventory
    const pre = await db.query('SELECT r.hold_id, r.id FROM payment_transactions p JOIN reservations r ON r.id = p.reservation_id WHERE p.id = $1', [paymentId]);
    if (!pre.rows[0]) throw Errors.notFound('Payment');
    const { rows: hs } = pre.rows[0].hold_id ? await db.query('SELECT * FROM inventory_holds WHERE id = $1 FOR UPDATE', [pre.rows[0].hold_id]) : { rows: [] };
    const hold = hs[0];
    const { rows: rs } = await db.query('SELECT * FROM reservations WHERE id = $1 FOR UPDATE', [pre.rows[0].id]);
    const r = rs[0];
    const { rows: ps } = await db.query('SELECT * FROM payment_transactions WHERE id = $1 FOR UPDATE', [paymentId]);
    let p = ps[0];

    if (p.status !== 'initiated') return { payment: p, duplicate: true }; // already applied

    if (result.status === 'failed') {
      ({ rows: [p] } = await db.query(
        `UPDATE payment_transactions SET status = 'failed', provider_ref = COALESCE(provider_ref, $2), card_last4 = $3, card_brand = $4,
                failure_code = $5, failure_message = $6, updated_at = now() WHERE id = $1 RETURNING *`,
        [p.id, result.providerRef, result.last4, result.brand, result.failureCode, result.failureMessage],
      ));
      if (r.status === 'pending_payment') await db.query(`UPDATE reservations SET status = 'payment_failed', updated_at = now() WHERE id = $1`, [r.id]);
      await notify(db, { userId: r.user_id, type: 'payment_failed', title: 'Payment unsuccessful', message: `Payment for booking ${r.reference} failed: ${result.failureMessage} Your room stays on hold until the timer runs out — you can retry with another card.`, link: `/checkout/${r.hold_id}`, email: false });
      await audit(db, { action: 'payment.failed', entityType: 'payment', entityId: p.id, metadata: { source, code: result.failureCode, reservation: r.reference }, requestId });
      metrics.inc('payments_failed');
      return { payment: p };
    }

    // succeeded
    ({ rows: [p] } = await db.query(
      `UPDATE payment_transactions SET status = 'succeeded', provider_ref = COALESCE(provider_ref, $2), card_last4 = $3, card_brand = $4, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [p.id, result.providerRef, result.last4, result.brand],
    ));
    const stay = { roomTypeId: r.room_type_id, checkIn: r.check_in, checkOut: r.check_out, units: r.units };

    if (['pending_payment', 'payment_failed'].includes(r.status) && hold && hold.status === 'active') {
      await inventory.convertHold(db, stay);
      await db.query(`UPDATE inventory_holds SET status = 'converted', released_at = now() WHERE id = $1`, [hold.id]);
      await confirmLocked(db, r, p, source, requestId);
      return { payment: p, confirmed: true };
    }

    // Payment mismatch: money arrived after the hold expired (or reservation already closed).
    if (['pending_payment', 'payment_failed', 'expired'].includes(r.status)) {
      try {
        await db.query('SAVEPOINT rebook');
        await inventory.book(db, stay);
        await db.query('RELEASE SAVEPOINT rebook');
        await confirmLocked(db, r, p, source, requestId, 'late_payment_rebooked');
        return { payment: p, confirmed: true };
      } catch (e) {
        await db.query('ROLLBACK TO SAVEPOINT rebook');
        if (e.code !== 'ROOM_UNAVAILABLE') throw e;
      }
    }
    // Could not honour this charge (room resold, booking closed, or a duplicate charge) → automatic full refund.
    const reason = ['confirmed', 'checked_in', 'completed'].includes(r.status) ? 'duplicate_charge' : 'payment_mismatch';
    await db.query(`UPDATE reservations SET status = 'expired', updated_at = now() WHERE id = $1 AND status IN ('pending_payment','payment_failed')`, [r.id]);
    const ref = await db.query(
      `INSERT INTO refunds (reservation_id, payment_id, amount, status, reason) VALUES ($1,$2,$3,'pending',$4)
       ON CONFLICT (payment_id, reason) DO NOTHING RETURNING id`,
      [r.id, p.id, p.amount, reason],
    );
    late = ref.rows[0] ? ref.rows[0].id : null;
    await notify(db, reason === 'duplicate_charge'
      ? { userId: r.user_id, type: 'refund_initiated', title: 'Duplicate charge refunded', message: `We detected a duplicate charge of ₹${p.amount} for ${r.reference}. It is being refunded automatically.`, link: `/account/bookings/${r.id}` }
      : { userId: r.user_id, type: 'refund_initiated', title: 'Room no longer available — full refund', message: `Your payment for ${r.reference} arrived after the room hold expired and the room was sold. A full refund of ₹${p.amount} has been initiated.`, link: `/account/bookings/${r.id}` });
    await audit(db, { action: `payment.${reason}_refunded`, entityType: 'payment', entityId: p.id, metadata: { reservation: r.reference, source }, requestId });
    return { payment: p, refunded: true };
  });
  if (late) await processRefund(late).catch((err) => logger.error({ err: err.message }, 'auto refund failed'));
  if (out.confirmed) invalidateSearch();
  return out;
}

async function confirmLocked(db, r, p, source, requestId, note) {
  await db.query(
    `UPDATE reservations SET status = 'confirmed', inventory_applied = TRUE, confirmed_at = now(), updated_at = now() WHERE id = $1`,
    [r.id],
  );
  await createItineraryForReservation(db, r);
  const { rows } = await db.query('SELECT p.name, p.city FROM properties p WHERE id = $1', [r.property_id]);
  await notify(db, {
    userId: r.user_id, type: 'booking_confirmed', title: 'Booking confirmed',
    message: `Your stay at ${rows[0].name}, ${rows[0].city} (${r.check_in} → ${r.check_out}) is confirmed. Reference ${r.reference}. Amount paid ₹${p.amount}.`,
    link: `/account/bookings/${r.id}`,
  });
  const mgr = await db.query('SELECT manager_id FROM properties WHERE id = $1', [r.property_id]);
  await notify(db, { userId: mgr.rows[0].manager_id, type: 'new_reservation', title: 'New reservation', message: `New confirmed booking ${r.reference} at ${rows[0].name} for ${r.check_in} → ${r.check_out}.`, link: `/manager/reservations?ref=${r.reference}`, email: false });
  await audit(db, { action: 'reservation.confirmed', entityType: 'reservation', entityId: r.id, metadata: { reference: r.reference, paymentId: p.id, source, note }, requestId });
  metrics.inc('reservations_confirmed');
}

async function createItineraryForReservation(db, r) {
  const { rows } = await db.query('SELECT name, city, address, check_in_time, check_out_time, timezone FROM properties WHERE id = $1', [r.property_id]);
  const prop = rows[0];
  const it = await db.query(
    `INSERT INTO itineraries (user_id, title, start_date, end_date, notes) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [r.user_id, `Trip to ${prop.city}`, r.check_in, r.check_out, `Booking ${r.reference}`],
  );
  const id = it.rows[0].id;
  await db.query(
    `INSERT INTO itinerary_items (itinerary_id, reservation_id, item_type, title, starts_at, location) VALUES
      ($1,$2,'check_in',$3,$4,$5), ($1,$2,'check_out',$6,$7,$5)`,
    [id, r.id, `Check in at ${prop.name}`, localToUtc(r.check_in, prop.check_in_time, prop.timezone), prop.address,
      `Check out from ${prop.name}`, localToUtc(r.check_out, prop.check_out_time, prop.timezone)],
  );
}

// Reconciliation for payments stuck in 'initiated' (e.g. provider timeout).
async function reconcilePayment(paymentId, requestId) {
  const { rows } = await query('SELECT * FROM payment_transactions WHERE id = $1', [paymentId]);
  const p = rows[0];
  if (!p) throw Errors.notFound('Payment');
  if (p.status !== 'initiated') return { paymentId, status: p.status, changed: false };
  const remote = await gateway.retrieveCharge(p.id);
  if (!remote) {
    // provider never saw it → safe to mark failed so the traveler can retry
    await applyPaymentResult({ paymentId, result: { status: 'failed', failureCode: 'not_found_at_provider', failureMessage: 'Payment was not completed.' }, source: 'reconcile', requestId });
    return { paymentId, status: 'failed', changed: true };
  }
  const out = await applyPaymentResult({ paymentId, result: remote, source: 'reconcile', requestId });
  return { paymentId, status: out.payment.status, changed: true };
}

async function reconcileStalePayments() {
  const { rows } = await query(`SELECT id FROM payment_transactions WHERE status = 'initiated' AND created_at < now() - interval '1 minute' LIMIT 50`);
  for (const r of rows) await reconcilePayment(r.id).catch((e) => logger.error({ err: e.message }, 'reconcile failed'));
  return rows.length;
}

// ───────────────────────── cancellations & refunds ─────────────────────────
async function cancellationQuote(r, at = new Date()) {
  if (r.status !== 'confirmed') return { eligible: ['pending_payment', 'payment_failed'].includes(r.status), fee: '0.00', refund_amount: '0.00', policy_applied: 'unpaid', explanation: 'No payment has been taken for this booking.' };
  const q = await pricingClient.cancellationFee({
    total_amount: r.total_amount,
    check_in_at: localToUtc(r.check_in, r.check_in_time, r.timezone).toISOString(),
    cancel_at: at.toISOString(),
    free_cancel_hours: r.free_cancel_hours,
    late_fee_pct: r.late_cancel_fee_pct,
    is_refundable: r.is_refundable,
  });
  return { eligible: true, ...q };
}

// Traveler (or staff) cancels. Free cancellations execute immediately; fee-bearing ones
// from travelers become a request that booking support reviews (approve / waive / reject).
async function requestCancellation(user, reservationId, reason, requestId) {
  const r = await loadReservationFor(user, reservationId);
  if (user.role === 'property_manager') throw Errors.forbidden('Property managers cannot cancel guest bookings; contact booking support');

  if (r.status === 'cancelled') return { status: 'cancelled', replayed: true };
  if (['pending_payment', 'payment_failed'].includes(r.status)) {
    await withTransaction(async (db) => {
      const { rows } = await db.query('SELECT * FROM inventory_holds WHERE id = $1 FOR UPDATE', [r.hold_id]);
      if (rows[0] && rows[0].status === 'active') await releaseLockedHold(db, rows[0], 'released');
      await db.query(`UPDATE reservations SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE id = $1 AND status IN ('pending_payment','payment_failed','expired')`, [r.id]);
      await audit(db, { actorId: user.id, action: 'reservation.cancelled_unpaid', entityType: 'reservation', entityId: r.id, requestId });
    });
    invalidateSearch();
    return { status: 'cancelled', fee: '0.00', refundAmount: '0.00' };
  }
  if (r.status !== 'confirmed') throw Errors.conflict('INVALID_STATE', `A ${r.status.replace('_', ' ')} booking cannot be cancelled`);

  const q = await cancellationQuote(r);
  const isStaff = STAFF.includes(user.role);
  const existing = await query('SELECT * FROM cancellations WHERE reservation_id = $1', [r.id]);
  if (existing.rows[0] && existing.rows[0].status === 'requested' && !isStaff) {
    return { status: 'requested', cancellationId: existing.rows[0].id, fee: existing.rows[0].fee_amount, refundAmount: existing.rows[0].refund_amount, replayed: true };
  }

  if (q.policy_applied === 'free_cancellation' || isStaff) {
    const res = await executeCancellation(r.id, { actor: user, fee: q.fee, refundAmount: q.refund_amount, reason, requestId, policy: q.policy_applied });
    return { status: 'cancelled', ...res, policy: q.policy_applied, explanation: q.explanation };
  }
  // fee applies → request for support review
  const { rows } = await query(
    `INSERT INTO cancellations (reservation_id, requested_by, reason, status, fee_amount, refund_amount)
     VALUES ($1,$2,$3,'requested',$4,$5)
     ON CONFLICT (reservation_id) DO UPDATE SET reason = EXCLUDED.reason, status = 'requested', fee_amount = EXCLUDED.fee_amount,
        refund_amount = EXCLUDED.refund_amount, created_at = now()
     WHERE cancellations.status = 'rejected'
     RETURNING *`,
    [r.id, user.id, reason || '', q.fee, q.refund_amount],
  );
  const c = rows[0] || existing.rows[0];
  await audit({ query }, { actorId: user.id, action: 'cancellation.requested', entityType: 'reservation', entityId: r.id, metadata: { fee: q.fee, policy: q.policy_applied }, requestId });
  await notify({ query }, { userId: r.user_id, type: 'cancellation_requested', title: 'Cancellation request received', message: `We received your cancellation request for ${r.reference}. ${q.explanation} Our support team will review it shortly.`, link: `/account/bookings/${r.id}` });
  return { status: 'requested', cancellationId: c.id, fee: q.fee, refundAmount: q.refund_amount, policy: q.policy_applied, explanation: q.explanation };
}

async function executeCancellation(reservationId, { actor, fee, refundAmount, reason, requestId, policy, note }) {
  let refundId = null;
  const res = await withTransaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM reservations WHERE id = $1 FOR UPDATE', [reservationId]);
    const r = rows[0];
    if (r.status === 'cancelled') return { replayed: true };
    if (r.status !== 'confirmed') throw Errors.conflict('INVALID_STATE', `A ${r.status} booking cannot be cancelled`);
    if (r.inventory_applied) {
      await inventory.releaseBooking(db, { roomTypeId: r.room_type_id, checkIn: r.check_in, checkOut: r.check_out, units: r.units });
    }
    await db.query(`UPDATE reservations SET status = 'cancelled', inventory_applied = FALSE, cancelled_at = now(), updated_at = now() WHERE id = $1`, [r.id]);
    const c = await db.query(
      `INSERT INTO cancellations (reservation_id, requested_by, processed_by, reason, status, fee_amount, refund_amount, resolution_note, processed_at)
       VALUES ($1,$2,$2,$3,'approved',$4,$5,$6, now())
       ON CONFLICT (reservation_id) DO UPDATE SET status = 'approved', processed_by = $2, fee_amount = $4, refund_amount = $5,
          resolution_note = COALESCE($6, cancellations.resolution_note), processed_at = now()
       RETURNING id`,
      [r.id, actor.id, reason || '', fee, refundAmount, note || null],
    );
    await db.query(`DELETE FROM itinerary_items WHERE reservation_id = $1`, [r.id]);
    if (Number(refundAmount) > 0) {
      const pay = await db.query(`SELECT id FROM payment_transactions WHERE reservation_id = $1 AND status = 'succeeded'`, [r.id]);
      if (pay.rows[0]) {
        const ref = await db.query(
          `INSERT INTO refunds (reservation_id, payment_id, cancellation_id, amount, status, reason) VALUES ($1,$2,$3,$4,'pending','cancellation')
           ON CONFLICT (payment_id, reason) DO NOTHING RETURNING id`,
          [r.id, pay.rows[0].id, c.rows[0].id, refundAmount],
        );
        refundId = ref.rows[0] ? ref.rows[0].id : null;
      }
    }
    await notify(db, { userId: r.user_id, type: 'booking_cancelled', title: 'Booking cancelled', message: `Booking ${r.reference} has been cancelled. Cancellation fee ₹${fee}. ${Number(refundAmount) > 0 ? `A refund of ₹${refundAmount} has been initiated.` : 'No refund is due.'}`, link: `/account/bookings/${r.id}` });
    await audit(db, { actorId: actor.id, action: 'reservation.cancelled', entityType: 'reservation', entityId: r.id, metadata: { fee, refundAmount, policy }, requestId });
    return { cancellationId: c.rows[0].id };
  });
  invalidateSearch();
  if (refundId) await processRefund(refundId).catch((err) => logger.error({ err: err.message }, 'refund processing failed'));
  return { ...res, fee, refundAmount, refundId };
}

// Sends a pending/failed refund to the provider. Idempotent per refund id.
async function processRefund(refundId, actor = null) {
  const { rows } = await query(
    `SELECT f.*, p.provider_ref AS charge_ref FROM refunds f JOIN payment_transactions p ON p.id = f.payment_id WHERE f.id = $1`,
    [refundId],
  );
  const f = rows[0];
  if (!f) throw Errors.notFound('Refund');
  if (!['pending', 'failed'].includes(f.status)) return f;
  const res = await gateway.refund({ providerRef: f.charge_ref, amount: f.amount, idempotencyKey: `refund_${f.id}` });
  const status = res.status === 'failed' ? 'failed' : 'processing';
  const { rows: up } = await query(
    `UPDATE refunds SET status = $2, provider_ref = COALESCE($3, provider_ref), failure_message = $4, processed_by = COALESCE($5, processed_by), updated_at = now()
      WHERE id = $1 AND status IN ('pending','failed') RETURNING *`,
    [f.id, status, res.refundRef || null, res.failureMessage || null, actor ? actor.id : null],
  );
  await audit({ query }, { actorId: actor ? actor.id : null, action: `refund.${status}`, entityType: 'refund', entityId: f.id, metadata: { amount: f.amount } });
  return up[0] || f;
}

const REFUND_TRANSITIONS = { pending: ['processing', 'failed'], processing: ['completed', 'failed'], failed: ['processing', 'pending'], completed: [] };

async function updateRefundStatus(actor, refundId, status, note, requestId) {
  return withTransaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM refunds WHERE id = $1 FOR UPDATE', [refundId]);
    const f = rows[0];
    if (!f) throw Errors.notFound('Refund');
    if (f.status === status) return f;
    if (!REFUND_TRANSITIONS[f.status].includes(status)) throw Errors.conflict('INVALID_TRANSITION', `Refund cannot move from ${f.status} to ${status}`);
    const { rows: up } = await db.query(
      `UPDATE refunds SET status = $2, failure_message = CASE WHEN $2 = 'failed' THEN $3 ELSE failure_message END, processed_by = $4, updated_at = now() WHERE id = $1 RETURNING *`,
      [f.id, status, note || null, actor ? actor.id : null],
    );
    await afterRefundStatus(db, up[0]);
    await audit(db, { actorId: actor ? actor.id : null, action: `refund.${status}`, entityType: 'refund', entityId: f.id, metadata: { from: f.status, note }, requestId });
    return up[0];
  });
}

async function afterRefundStatus(db, f) {
  const { rows } = await db.query('SELECT user_id, reference FROM reservations WHERE id = $1', [f.reservation_id]);
  if (f.status === 'completed') {
    const pay = await db.query('SELECT amount FROM payment_transactions WHERE id = $1', [f.payment_id]);
    const full = Number(f.amount) >= Number(pay.rows[0].amount);
    await db.query(`UPDATE payment_transactions SET status = $2, updated_at = now() WHERE id = $1`, [f.payment_id, full ? 'refunded' : 'partially_refunded']);
    await notify(db, { userId: rows[0].user_id, type: 'refund_completed', title: 'Refund completed', message: `Your refund of ₹${f.amount} for ${rows[0].reference} has been completed. It may take 5–7 business days to appear on your statement.`, link: `/account/bookings/${f.reservation_id}` });
  } else if (f.status === 'failed') {
    await notify(db, { userId: rows[0].user_id, type: 'refund_delayed', title: 'Refund delayed', message: `There was a problem processing your refund for ${rows[0].reference}. Our support team is on it.`, link: `/account/bookings/${f.reservation_id}`, email: false });
  }
}

// Provider webhook for refunds (refund.succeeded / refund.failed)
async function applyRefundEvent({ eventId, eventType, data }) {
  return withTransaction(async (db) => {
    const ins = await db.query(
      `INSERT INTO payment_events (provider_event_id, event_type, provider_ref, payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING 1`,
      [eventId, eventType, data.refundRef || null, data],
    );
    if (!ins.rows[0]) return { duplicate: true };
    const { rows } = await db.query('SELECT * FROM refunds WHERE provider_ref = $1 FOR UPDATE', [data.refundRef]);
    const f = rows[0];
    if (!f) return { ignored: true };
    const target = eventType === 'refund.succeeded' ? 'completed' : 'failed';
    if (f.status !== 'processing') return { ignored: true, status: f.status };
    const { rows: up } = await db.query(`UPDATE refunds SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`, [f.id, target]);
    await afterRefundStatus(db, up[0]);
    await audit(db, { action: `refund.${target}`, entityType: 'refund', entityId: f.id, metadata: { source: 'webhook', eventId } });
    return { status: target };
  });
}

// ───────────────────────── manager status transitions ─────────────────────────
const RESERVATION_TRANSITIONS = {
  confirmed: ['checked_in', 'no_show'],
  checked_in: ['completed'],
};

async function updateReservationStatus(user, reservationId, status, requestId) {
  return withTransaction(async (db) => {
    const r = await loadReservationFor(user, reservationId, db);
    if (user.role === 'traveler') throw Errors.forbidden();
    const { rows } = await db.query('SELECT status FROM reservations WHERE id = $1 FOR UPDATE', [r.id]);
    const from = rows[0].status;
    if (!(RESERVATION_TRANSITIONS[from] || []).includes(status)) {
      throw Errors.conflict('INVALID_TRANSITION', `Cannot change a ${from.replace('_', ' ')} reservation to ${status.replace('_', ' ')}`);
    }
    if (status === 'checked_in' && r.check_in > todayIn(r.timezone)) throw Errors.conflict('TOO_EARLY', 'Guests cannot be checked in before the arrival date');
    await db.query('UPDATE reservations SET status = $2, updated_at = now() WHERE id = $1', [r.id, status]);
    await audit(db, { actorId: user.id, action: `reservation.${status}`, entityType: 'reservation', entityId: r.id, metadata: { from }, requestId });
    return { id: r.id, status, previousStatus: from };
  });
}

module.exports = {
  createHold, getHold, releaseHoldById, expireHolds, createReservation, loadReservationFor,
  payReservation, applyPaymentResult, reconcilePayment, reconcileStalePayments,
  cancellationQuote, requestCancellation, executeCancellation, processRefund, updateRefundStatus, applyRefundEvent,
  updateReservationStatus, RESERVATION_TRANSITIONS, REFUND_TRANSITIONS,
};
