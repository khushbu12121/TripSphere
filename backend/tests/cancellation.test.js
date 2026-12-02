const { as, login, newTraveler, roomFixture, freshDates, createHold, createReservation, pay, book, inventoryFor, signedWebhook, query, pool, gateway } = require('./helpers');
const { addDays, todayIn } = require('../src/lib/dates');

afterAll(() => pool.end());

describe('Cancellations and refunds', () => {
  let support;
  beforeAll(async () => { support = await login('support@tripsphere.dev'); });

  test('free cancellation: booking cancelled, inventory released, full refund issued; repeat is a no-op', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    const dates = await freshDates(2);
    const { reservation } = await book(t.token, fx, dates);

    const quote = await as(t.token).get(`/api/v1/reservations/${reservation.id}/cancellation-quote`);
    expect(quote.body.data.policy_applied).toBe('free_cancellation');
    expect(quote.body.data.refund_amount).toBe(reservation.totalAmount);

    const res = await as(t.token).post(`/api/v1/reservations/${reservation.id}/cancel`, { reason: 'Plans changed' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(res.body.data.refundAmount).toBe(reservation.totalAmount);

    let inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.booked_units === 0)).toBe(true);

    const again = await as(t.token).post(`/api/v1/reservations/${reservation.id}/cancel`, {});
    expect(again.body.data.replayed).toBe(true);
    inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.booked_units === 0)).toBe(true); // CHECK >= 0 would fail on a double release

    const detail = await as(t.token).get(`/api/v1/reservations/${reservation.id}`);
    expect(detail.body.data.refunds).toHaveLength(1);
    expect(detail.body.data.refunds[0].status).toBe('processing');
    expect(detail.body.data.itinerary).toHaveLength(0);

    // provider confirms the refund via webhook → completed, payment marked refunded
    const { rows } = await query('SELECT provider_ref FROM refunds WHERE reservation_id = $1', [reservation.id]);
    const evt = gateway.buildEvent('refund.succeeded', { refundRef: rows[0].provider_ref });
    expect((await signedWebhook(evt)).body.data.status).toBe('completed');
    expect((await signedWebhook(evt)).body.data.duplicate).toBe(true);
    const pay2 = await query(`SELECT status FROM payment_transactions WHERE reservation_id = $1 AND status <> 'failed'`, [reservation.id]);
    expect(pay2.rows[0].status).toBe('refunded');
  });

  test('late cancellation becomes a support request; support can approve with fee waiver', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Presidential Suite');
    const checkIn = addDays(todayIn(), 1); // within the 48h window
    const { reservation } = await book(t.token, fx, { checkIn, checkOut: addDays(checkIn, 1) });

    const res = await as(t.token).post(`/api/v1/reservations/${reservation.id}/cancel`, { reason: 'Flight cancelled' });
    expect(res.body.data.status).toBe('requested');
    expect(res.body.data.policy).toBe('late_cancellation');
    expect(Number(res.body.data.fee)).toBeCloseTo(Number(reservation.totalAmount) / 2, 1);
    // still confirmed and inventory still booked until support acts
    let inv = await inventoryFor(fx.room_type_id, checkIn, addDays(checkIn, 1));
    expect(inv[0].booked_units).toBe(1);

    const queue = await as(support).get('/api/v1/support/cancellations?status=requested');
    const reqRow = queue.body.data.find((c) => c.reservation_id === reservation.id);
    expect(reqRow).toBeTruthy();
    const approve = await as(support).post(`/api/v1/support/cancellations/${reqRow.id}/approve`, { waiveFee: true, note: 'Airline cancellation evidence provided' });
    expect(approve.status).toBe(200);
    expect(approve.body.data.refundAmount).toBe(reservation.totalAmount);
    inv = await inventoryFor(fx.room_type_id, checkIn, addDays(checkIn, 1));
    expect(inv[0].booked_units).toBe(0);
    expect((await as(support).post(`/api/v1/support/cancellations/${reqRow.id}/approve`, {})).status).toBe(409);
  });

  test('support can reject a cancellation request; booking stays confirmed', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Presidential Suite');
    const checkIn = addDays(todayIn(), 1); // inside the 48h window → fee applies
    const { reservation } = await book(t.token, fx, { checkIn, checkOut: addDays(checkIn, 1) });
    const res = await as(t.token).post(`/api/v1/reservations/${reservation.id}/cancel`, { reason: 'Changed mind' });
    const reject = await as(support).post(`/api/v1/support/cancellations/${res.body.data.cancellationId}/reject`, { note: 'Outside the free cancellation window' });
    expect(reject.status).toBe(200);
    const { rows } = await query('SELECT status FROM reservations WHERE id = $1', [reservation.id]);
    expect(rows[0].status).toBe('confirmed');
  });

  test('non-refundable rate: fee equals the full amount', async () => {
    const t = await newTraveler();
    const { rows } = await query(`SELECT rt.id AS room_type_id, rp.id AS rate_plan_id FROM room_types rt JOIN rate_plans rp ON rp.room_type_id = rt.id WHERE rt.name = 'Maharaja Suite' AND rp.name = 'Non-refundable Saver'`);
    const { reservation } = await book(t.token, rows[0], await freshDates(1));
    const q = await as(t.token).get(`/api/v1/reservations/${reservation.id}/cancellation-quote`);
    expect(q.body.data.policy_applied).toBe('non_refundable');
    expect(q.body.data.refund_amount).toBe('0.00');
  });

  test('unpaid reservations can be cancelled and release their hold', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    const dates = await freshDates(1);
    const hold = await createHold(t.token, fx, dates);
    const r = await createReservation(t.token, hold.body.data.id);
    const res = await as(t.token).post(`/api/v1/reservations/${r.body.data.id}/cancel`, {});
    expect(res.body.data.status).toBe('cancelled');
    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv[0].held_units).toBe(0);
  });

  test('refund status follows a valid state machine', async () => {
    const t = await newTraveler();
    const { reservation } = await book(t.token, await roomFixture('Maharaja Suite'), await freshDates(1));
    await as(t.token).post(`/api/v1/reservations/${reservation.id}/cancel`, {});
    const { rows } = await query('SELECT id FROM refunds WHERE reservation_id = $1', [reservation.id]);
    const id = rows[0].id;
    expect((await as(support).patch(`/api/v1/support/refunds/${id}`, { status: 'pending' })).status).toBe(409);
    const done = await as(support).patch(`/api/v1/support/refunds/${id}`, { status: 'completed', note: 'Bank confirmed' });
    expect(done.status).toBe(200);
    expect((await as(support).patch(`/api/v1/support/refunds/${id}`, { status: 'failed' })).status).toBe(409);
    const notes = await as(t.token).get('/api/v1/notifications');
    expect(notes.body.data.some((n) => n.type === 'refund_completed')).toBe(true);
  });
});
