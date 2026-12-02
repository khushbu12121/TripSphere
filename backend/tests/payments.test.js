const crypto = require('crypto');
const { as, login, newTraveler, roomFixture, freshDates, createHold, createReservation, pay, inventoryFor, signedWebhook, CARDS, query, pool, gateway, api } = require('./helpers');
const booking = require('../src/services/booking');

afterAll(() => pool.end());

async function pending(fxName = 'Maharaja Suite', nights = 2) {
  const t = await newTraveler();
  const fx = await roomFixture(fxName);
  const dates = await freshDates(nights);
  const hold = await createHold(t.token, fx, dates);
  const r = await createReservation(t.token, hold.body.data.id);
  return { t, fx, dates, hold: hold.body.data, reservation: r.body.data };
}

describe('Payments', () => {
  test('declined card never confirms; hold stays so the traveler can retry and succeed', async () => {
    const { t, fx, dates, reservation } = await pending();
    const fail = await pay(t.token, reservation.id, CARDS.declined);
    expect(fail.status).toBe(402);
    expect(fail.body.error.code).toBe('PAYMENT_FAILED');
    expect(fail.body.error.details.reservationStatus).toBe('payment_failed');
    let inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.booked_units === 0 && n.held_units === 1)).toBe(true);

    const funds = await pay(t.token, reservation.id, CARDS.funds);
    expect(funds.body.error.details.failureCode).toBe('insufficient_funds');

    const ok = await pay(t.token, reservation.id, CARDS.ok);
    expect(ok.status).toBe(200);
    expect(ok.body.data.reservationStatus).toBe('confirmed');
    inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.booked_units === 1 && n.held_units === 0)).toBe(true);
    const rows = await query('SELECT status FROM payment_transactions WHERE reservation_id = $1 ORDER BY created_at', [reservation.id]);
    expect(rows.rows.map((r) => r.status)).toEqual(['failed', 'failed', 'succeeded']);
  });

  test('duplicate payment requests with the same key charge once', async () => {
    const { t, reservation } = await pending();
    const key = crypto.randomUUID();
    const [a, b] = [await pay(t.token, reservation.id, CARDS.ok, key), await pay(t.token, reservation.id, CARDS.ok, key)];
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.body.data.replayed).toBe(true);
    expect(b.body.data.paymentId).toBe(a.body.data.paymentId);
    // a different key after success also returns the existing success instead of charging again
    const c = await pay(t.token, reservation.id, CARDS.ok);
    expect(c.body.data.paymentId).toBe(a.body.data.paymentId);
    const n = await query(`SELECT count(*)::int AS n FROM payment_transactions WHERE reservation_id = $1`, [reservation.id]);
    expect(n.rows[0].n).toBe(1);
  });

  test('concurrent double-click payments produce one successful charge', async () => {
    const { t, reservation } = await pending();
    const results = await Promise.all([pay(t.token, reservation.id), pay(t.token, reservation.id), pay(t.token, reservation.id)]);
    const succeeded = await query(`SELECT count(*)::int AS n FROM payment_transactions WHERE reservation_id = $1 AND status = 'succeeded'`, [reservation.id]);
    expect(succeeded.rows[0].n).toBe(1);
    expect(results.some((r) => r.status === 200)).toBe(true);
    const { rows } = await query('SELECT status FROM reservations WHERE id = $1', [reservation.id]);
    expect(rows[0].status).toBe('confirmed');
  });

  test('duplicate webhook callbacks are processed exactly once', async () => {
    const { t, fx, dates, reservation } = await pending();
    // provider timeout: charge happened, API response lost → 202 processing
    const timeout = await pay(t.token, reservation.id, CARDS.timeout);
    expect(timeout.status).toBe(202);
    expect(timeout.body.data.status).toBe('processing');
    const paymentId = timeout.body.data.paymentId;
    const charge = await gateway.retrieveCharge(paymentId);
    const event = gateway.buildEvent('charge.succeeded', charge);

    const first = await signedWebhook(event);
    expect(first.status).toBe(200);
    expect(first.body.data.duplicate).toBe(false);
    const again = await signedWebhook(event);
    expect(again.body.data.duplicate).toBe(true);
    // a *different* event id for the same charge is also a no-op (state-based idempotency)
    const other = await signedWebhook(gateway.buildEvent('charge.succeeded', charge));
    expect(other.body.data.duplicate).toBe(true);

    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.booked_units === 1 && n.held_units === 0)).toBe(true);
    const detail = await as(t.token).get(`/api/v1/reservations/${reservation.id}`);
    expect(detail.body.data.status).toBe('confirmed');
    expect(detail.body.data.itinerary).toHaveLength(2); // not duplicated
  });

  test('webhooks with a bad or stale signature are rejected', async () => {
    const body = JSON.stringify(gateway.buildEvent('charge.succeeded', { metadata: { paymentId: crypto.randomUUID() } }));
    const bad = await api().post('/api/v1/payments/webhook').set('content-type', 'application/json').set('mockpay-signature', 't=1,v1=deadbeef').send(body);
    expect(bad.status).toBe(400);
    const stale = await api().post('/api/v1/payments/webhook').set('content-type', 'application/json').set('mockpay-signature', gateway.sign(body, Math.floor(Date.now() / 1000) - 3600)).send(body);
    expect(stale.status).toBe(400);
    const missing = await api().post('/api/v1/payments/webhook').set('content-type', 'application/json').send(body);
    expect(missing.status).toBe(400);
  });

  test('stuck payment is reconciled with the provider', async () => {
    const { t, reservation } = await pending();
    const timeout = await pay(t.token, reservation.id, CARDS.timeout);
    const support = await login('support@tripsphere.dev');
    const rec = await as(support).post(`/api/v1/support/payments/${timeout.body.data.paymentId}/reconcile`);
    expect(rec.status).toBe(200);
    expect(rec.body.data.status).toBe('succeeded');
    const { rows } = await query('SELECT status FROM reservations WHERE id = $1', [reservation.id]);
    expect(rows[0].status).toBe('confirmed');
  });

  test('payment mismatch: success arrives after hold expired and room was resold → auto full refund, never confirmed', async () => {
    const fx = await roomFixture('Presidential Suite');
    const [a, b] = await Promise.all([newTraveler(), newTraveler()]);
    const dates = await freshDates(1);
    const hold = await createHold(a.token, fx, dates);
    const r = await createReservation(a.token, hold.body.data.id);
    const timeout = await pay(a.token, r.body.data.id, CARDS.timeout); // charge succeeded at provider, response lost
    await query(`UPDATE inventory_holds SET expires_at = now() - interval '1 second' WHERE id = $1`, [hold.body.data.id]);
    await booking.expireHolds();
    // someone else books the now-free room
    const hb = await createHold(b.token, fx, dates);
    const rb = await createReservation(b.token, hb.body.data.id);
    expect((await pay(b.token, rb.body.data.id)).body.data.reservationStatus).toBe('confirmed');
    // the delayed webhook for traveler A arrives
    const charge = await gateway.retrieveCharge(timeout.body.data.paymentId);
    await signedWebhook(gateway.buildEvent('charge.succeeded', charge));

    const { rows } = await query('SELECT status FROM reservations WHERE id = $1', [r.body.data.id]);
    expect(rows[0].status).toBe('expired');
    const refund = await query(`SELECT amount, reason, status FROM refunds WHERE reservation_id = $1`, [r.body.data.id]);
    expect(refund.rows[0]).toMatchObject({ reason: 'payment_mismatch', amount: r.body.data.totalAmount, status: 'processing' });
    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv[0].booked_units).toBe(1); // still only traveler B
  });

  test('late success is honoured when the room is still free after expiry', async () => {
    const fx = await roomFixture('Presidential Suite');
    const a = await newTraveler();
    const dates = await freshDates(1);
    const hold = await createHold(a.token, fx, dates);
    const r = await createReservation(a.token, hold.body.data.id);
    const timeout = await pay(a.token, r.body.data.id, CARDS.timeout);
    await query(`UPDATE inventory_holds SET expires_at = now() - interval '1 second' WHERE id = $1`, [hold.body.data.id]);
    await booking.expireHolds();
    await signedWebhook(gateway.buildEvent('charge.succeeded', await gateway.retrieveCharge(timeout.body.data.paymentId)));
    const { rows } = await query('SELECT status FROM reservations WHERE id = $1', [r.body.data.id]);
    expect(rows[0].status).toBe('confirmed');
    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv[0]).toMatchObject({ booked_units: 1, held_units: 0 });
  });
});
