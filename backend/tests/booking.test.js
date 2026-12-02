const { as, newTraveler, roomFixture, freshDates, createHold, createReservation, pay, inventoryFor, query, pool } = require('./helpers');

afterAll(() => pool.end());

describe('Successful reservation journey', () => {
  test('hold → guest details → payment → confirmed booking with itinerary and notification', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    const dates = await freshDates(3);

    const hold = await createHold(t.token, fx, dates);
    expect(hold.status).toBe(201);
    expect(hold.body.data.secondsRemaining).toBeGreaterThan(500);
    expect(hold.body.data.quote.total).toMatch(/^\d+\.\d{2}$/);
    let inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.held_units === 1 && n.booked_units === 0)).toBe(true);

    const res = await createReservation(t.token, hold.body.data.id);
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('pending_payment');
    expect(res.body.data.reference).toMatch(/^TS-[A-Z0-9]{8}$/);
    expect(res.body.data.totalAmount).toBe(hold.body.data.quote.total);

    const p = await pay(t.token, res.body.data.id);
    expect(p.status).toBe(200);
    expect(p.body.data.status).toBe('succeeded');
    expect(p.body.data.reservationStatus).toBe('confirmed');

    inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.held_units === 0 && n.booked_units === 1)).toBe(true);

    const detail = await as(t.token).get(`/api/v1/reservations/${res.body.data.id}`);
    expect(detail.body.data.status).toBe('confirmed');
    expect(detail.body.data.itinerary.map((i) => i.type)).toEqual(['check_in', 'check_out']);
    expect(detail.body.data.payments[0].cardLast4).toBe('4242');

    const notes = await as(t.token).get('/api/v1/notifications');
    expect(notes.body.data.some((n) => n.type === 'booking_confirmed')).toBe(true);
    const mail = await query(`SELECT count(*)::int AS n FROM email_outbox WHERE to_email = $1`, [t.email]);
    expect(mail.rows[0].n).toBeGreaterThan(0);

    const list = await as(t.token).get('/api/v1/reservations?scope=upcoming');
    expect(list.body.data.map((r) => r.id)).toContain(res.body.data.id);
  });

  test('hold creation is idempotent with Idempotency-Key', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    const dates = await freshDates(1);
    const a = await createHold(t.token, fx, dates, {}, { 'Idempotency-Key': 'hold-key-12345' });
    const b = await createHold(t.token, fx, dates, {}, { 'Idempotency-Key': 'hold-key-12345' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.data.id).toBe(a.body.data.id);
    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv[0].held_units).toBe(1);
  });

  test('reservation submission is idempotent per hold', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    const hold = await createHold(t.token, fx, await freshDates(1));
    const a = await createReservation(t.token, hold.body.data.id);
    const b = await createReservation(t.token, hold.body.data.id);
    expect(b.status).toBe(200);
    expect(b.body.data.id).toBe(a.body.data.id);
  });

  test('validation: guests over capacity, past dates, min nights, missing guest email', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    expect((await createHold(t.token, fx, await freshDates(1), { guests: 9 })).status).toBe(400);
    expect((await createHold(t.token, fx, { checkIn: '2020-01-01', checkOut: '2020-01-02' })).status).toBe(400);
    expect((await createHold(t.token, fx, { checkIn: '2030-13-01', checkOut: '2030-13-02' })).status).toBe(422);
    const hold = await createHold(t.token, fx, await freshDates(1));
    const bad = await as(t.token).post('/api/v1/reservations', { holdId: hold.body.data.id, guests: [{ firstName: 'A', lastName: 'B' }] });
    expect(bad.status).toBe(422);
  });

  test('payment requires an Idempotency-Key and a valid card', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    const hold = await createHold(t.token, fx, await freshDates(1));
    const r = await createReservation(t.token, hold.body.data.id);
    const noKey = await as(t.token).post('/api/v1/payments', { reservationId: r.body.data.id, card: { number: '4242424242424242', expMonth: 12, expYear: 2031, cvc: '123', name: 'A B' } });
    expect(noKey.status).toBe(400);
    const expired = await as(t.token).post('/api/v1/payments', { reservationId: r.body.data.id, card: { number: '4242424242424242', expMonth: 1, expYear: 2024, cvc: '123', name: 'A B' } }, { 'Idempotency-Key': 'k-expired-card' });
    expect(expired.status).toBe(422);
    const luhn = await pay(t.token, r.body.data.id, '4242424242424241');
    expect(luhn.status).toBe(402);
    expect(luhn.body.error.details.failureCode).toBe('invalid_card');
  });

  test('a traveler may not hold more than 3 rooms at once', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Palace Room');
    for (let i = 0; i < 3; i++) expect((await createHold(t.token, fx, await freshDates(1))).status).toBe(201);
    const fourth = await createHold(t.token, fx, await freshDates(1));
    expect(fourth.status).toBe(409);
    expect(fourth.body.error.code).toBe('TOO_MANY_HOLDS');
  });

  test('releasing a hold returns inventory immediately', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    const dates = await freshDates(2);
    const hold = await createHold(t.token, fx, dates);
    await as(t.token).delete(`/api/v1/holds/${hold.body.data.id}`);
    const inv = await inventoryFor(fx.room_type_id, dates.checkIn, dates.checkOut);
    expect(inv.every((n) => n.held_units === 0)).toBe(true);
  });
});
