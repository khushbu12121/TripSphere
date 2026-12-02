const { newTraveler, roomFixture, freshDates, createHold, createReservation, pay, book, inventoryFor, query, pool } = require('./helpers');
const booking = require('../src/services/booking');
const { addDays } = require('../src/lib/dates');

afterAll(() => pool.end());

// Presidential Suite has exactly ONE unit and is never booked by the seed.
describe('Reservation consistency engine', () => {
  let fx;
  beforeAll(async () => { fx = await roomFixture('Presidential Suite'); expect(fx.total_units).toBe(1); });

  test('overlapping stays for the last unit are rejected; back-to-back stays are allowed', async () => {
    const [a, b, c] = await Promise.all([newTraveler(), newTraveler(), newTraveler()]);
    const win = await freshDates(5); // reserve a 5-night window for this scenario
    const dates = { checkIn: win.checkIn, checkOut: addDays(win.checkIn, 3) }; // nights d0, d1, d2
    await book(a.token, fx, dates);

    const overlap = await createHold(b.token, fx, { checkIn: addDays(dates.checkIn, 2), checkOut: addDays(dates.checkIn, 4) });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('ROOM_UNAVAILABLE');
    expect(overlap.body.error.details.unavailableNights).toEqual([addDays(dates.checkIn, 2)]);

    const inside = await createHold(b.token, fx, { checkIn: addDays(dates.checkIn, 1), checkOut: addDays(dates.checkIn, 2) });
    expect(inside.status).toBe(409);

    // check-out day is free for the next guest
    const backToBack = await createHold(c.token, fx, { checkIn: dates.checkOut, checkOut: win.checkOut });
    expect(backToBack.status).toBe(201);
  });

  test('concurrent race: 12 travelers hold the last unit at once → exactly one wins', async () => {
    const travelers = await Promise.all(Array.from({ length: 12 }, () => newTraveler()));
    const dates = await freshDates(2);
    const results = await Promise.all(travelers.map((t) => createHold(t.token, fx, dates)));
    const codes = results.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(11);
    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.held_units === 1 && n.booked_units === 0)).toBe(true);
  });

  test('concurrent overlapping (not identical) ranges cannot both succeed', async () => {
    const [a, b] = await Promise.all([newTraveler(), newTraveler()]);
    const d = await freshDates(4);
    const [r1, r2] = await Promise.all([
      createHold(a.token, fx, { checkIn: d.checkIn, checkOut: addDays(d.checkIn, 3) }),
      createHold(b.token, fx, { checkIn: addDays(d.checkIn, 2), checkOut: d.checkOut }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
  });

  test('database CHECK constraint blocks overbooking even if application logic were bypassed', async () => {
    const dates = await freshDates(1);
    await booking.createHold({ id: (await newTraveler()).id }, { roomTypeId: fx.room_type_id, ratePlanId: fx.rate_plan_id, ...dates, guests: 1 });
    await expect(query(`UPDATE room_inventory SET booked_units = booked_units + 1 WHERE room_type_id = $1 AND stay_date = $2`, [fx.room_type_id, dates.checkIn]))
      .rejects.toMatchObject({ code: '23514', constraint: 'inventory_no_overbooking' });
  });

  test('expired holds release inventory and expire the unpaid reservation', async () => {
    const [a, b] = await Promise.all([newTraveler(), newTraveler()]);
    const dates = await freshDates(2);
    const hold = await createHold(a.token, fx, dates);
    const r = await createReservation(a.token, hold.body.data.id);
    expect((await createHold(b.token, fx, dates)).status).toBe(409);

    await query(`UPDATE inventory_holds SET expires_at = now() - interval '1 second' WHERE id = $1`, [hold.body.data.id]);
    const n = await booking.expireHolds();
    expect(n).toBeGreaterThanOrEqual(1);

    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((x) => x.held_units === 0)).toBe(true);
    const { rows } = await query('SELECT h.status AS hold, r.status AS res FROM inventory_holds h JOIN reservations r ON r.hold_id = h.id WHERE h.id = $1', [hold.body.data.id]);
    expect(rows[0]).toEqual({ hold: 'expired', res: 'expired' });

    // payment after expiry is refused and nothing is charged
    const late = await pay(a.token, r.body.data.id);
    expect(late.status).toBe(409);
    const charges = await query('SELECT count(*)::int AS n FROM payment_transactions WHERE reservation_id = $1', [r.body.data.id]);
    expect(charges.rows[0].n).toBe(0);

    // the room is bookable again
    expect((await createHold(b.token, fx, dates)).status).toBe(201);
  });

  test('a hold that lapses between guest details and payment is rejected with 410 and no charge', async () => {
    const a = await newTraveler();
    const dates = await freshDates(1);
    const hold = await createHold(a.token, fx, dates);
    const r = await createReservation(a.token, hold.body.data.id);
    await query(`UPDATE inventory_holds SET expires_at = now() - interval '1 second' WHERE id = $1`, [hold.body.data.id]);
    const res = await pay(a.token, r.body.data.id);
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('HOLD_EXPIRED');
  });

  test('expiry sweeper is safe to run concurrently (no double release)', async () => {
    const a = await newTraveler();
    const dates = await freshDates(2);
    const hold = await createHold(a.token, fx, dates);
    await query(`UPDATE inventory_holds SET expires_at = now() - interval '1 second' WHERE id = $1`, [hold.body.data.id]);
    await Promise.all([booking.expireHolds(), booking.expireHolds(), booking.expireHolds()]);
    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((x) => x.held_units === 0)).toBe(true); // CHECK (held_units >= 0) would have thrown on a double release
  });
});
