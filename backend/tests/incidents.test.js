// Regression tests for the incident drills documented in docs/INCIDENTS.md
const { as, login, newTraveler, roomFixture, freshDates, createHold, book, api, query, pool } = require('./helpers');
const booking = require('../src/services/booking');

afterAll(() => pool.end());

describe('Incident regressions', () => {
  test('INC-02 stale inventory: search said "available" but the last unit sold → hold re-verifies under lock', async () => {
    const fx = await roomFixture('Presidential Suite');
    const dates = await freshDates(1);
    const before = await api().get(`/api/v1/search?destination=jaipur&checkIn=${dates.checkIn}&checkOut=${dates.checkOut}`);
    const palace = before.body.data.find((p) => p.name === 'The Pink City Palace Hotel');
    expect(palace).toBeTruthy();
    const [a, b] = await Promise.all([newTraveler(), newTraveler()]);
    await book(a.token, fx, dates);
    // B acts on the stale search result
    const res = await createHold(b.token, fx, dates);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ROOM_UNAVAILABLE');
    // fresh availability reflects the sale
    const avail = await api().get(`/api/v1/properties/${palace.slug}/availability?checkIn=${dates.checkIn}&checkOut=${dates.checkOut}`);
    expect(avail.body.data.roomTypes.find((r) => r.name === 'Presidential Suite').bookable).toBe(false);
  });

  test('INC-04 cancellation failure: refund provider down → cancellation still completes, refund marked failed and retryable', async () => {
    const t = await newTraveler();
    const fx = await roomFixture('Maharaja Suite');
    const { reservation } = await book(t.token, fx, await freshDates(1));
    process.env.MOCKPAY_REFUNDS_FAIL = 'true';
    let refundId;
    try {
      const res = await as(t.token).post(`/api/v1/reservations/${reservation.id}/cancel`, {});
      expect(res.body.data.status).toBe('cancelled');
      const { rows } = await query('SELECT id, status FROM refunds WHERE reservation_id = $1', [reservation.id]);
      expect(rows[0].status).toBe('failed');
      refundId = rows[0].id;
    } finally { delete process.env.MOCKPAY_REFUNDS_FAIL; }
    const support = await login('support@tripsphere.dev');
    const retry = await as(support).post(`/api/v1/support/refunds/${refundId}/retry`);
    expect(retry.body.data.status).toBe('processing');
    // retrying twice never creates a second refund
    await as(support).post(`/api/v1/support/refunds/${refundId}/retry`);
    const n = await query('SELECT count(*)::int AS n FROM refunds WHERE reservation_id = $1', [reservation.id]);
    expect(n.rows[0].n).toBe(1);
  });

  test('INC-05 provider outage: channel-manager sync fails safely and is recorded', async () => {
    const mgr = await login('manager@tripsphere.dev');
    const props = await as(mgr).get('/api/v1/manager/properties');
    const pid = props.body.data[0].id;
    process.env.INVENTORY_PROVIDER_MODE = 'down';
    try {
      const res = await as(mgr).post(`/api/v1/manager/properties/${pid}/sync-inventory`);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('PROVIDER_UNAVAILABLE');
      const job = await query(`SELECT status FROM job_runs WHERE job_name = 'inventory_sync' ORDER BY id DESC LIMIT 1`);
      expect(job.rows[0].status).toBe('failed');
    } finally { delete process.env.INVENTORY_PROVIDER_MODE; }
    const ok = await as(mgr).post(`/api/v1/manager/properties/${pid}/sync-inventory`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.provider).toBe('mock-channel-manager');
  });

  test('INC-01 double booking: invariant holds across the whole database after all suites', async () => {
    await booking.expireHolds();
    const { rows } = await query(`
      SELECT i.room_type_id, i.stay_date, i.booked_units,
             (SELECT COALESCE(sum(r.units),0) FROM reservations r WHERE r.room_type_id = i.room_type_id AND r.inventory_applied
                AND r.check_in <= i.stay_date AND r.check_out > i.stay_date)::int AS reserved,
             i.held_units,
             (SELECT COALESCE(sum(h.units),0) FROM inventory_holds h WHERE h.room_type_id = i.room_type_id AND h.status = 'active'
                AND h.check_in <= i.stay_date AND h.check_out > i.stay_date)::int AS holding
        FROM room_inventory i
       WHERE i.booked_units > 0 OR i.held_units > 0`);
    const drift = rows.filter((r) => r.booked_units !== r.reserved || r.held_units !== r.holding);
    expect(drift).toEqual([]);
  });
});
