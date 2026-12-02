const { as, login, api, newTraveler, roomFixture, freshDates, book, query, pool } = require('./helpers');
const { addDays, todayIn } = require('../src/lib/dates');

afterAll(() => pool.end());

describe('Property manager portal', () => {
  let mgr;
  beforeAll(async () => { mgr = await login('manager@tripsphere.dev'); });

  test('dashboard returns statistics and revenue', async () => {
    const res = await as(mgr).get('/api/v1/manager/dashboard');
    expect(res.status).toBe(200);
    expect(Number(res.body.data.revenue)).toBeGreaterThan(0);
    expect(res.body.data.monthly.length).toBeGreaterThan(0);
  });

  test('create property → room type → rate plan → seasonal rate; it becomes searchable', async () => {
    const p = await as(mgr).post('/api/v1/manager/properties', { name: 'Lake Pichola Haveli', propertyType: 'heritage', city: 'Udaipur', country: 'India', address: 'Lal Ghat, Udaipur 313001', amenities: ['wifi', 'lake-view'], description: 'Test haveli' });
    expect(p.status).toBe(201);
    expect(Number(p.body.data.latitude)).toBeCloseTo(24.58, 1); // mock geocoder
    const rt = await as(mgr).post(`/api/v1/manager/properties/${p.body.data.id}/room-types`, { name: 'Lake View Room', maxGuests: 2, basePrice: '7000', totalUnits: 3 });
    expect(rt.status).toBe(201);
    const plan = await as(mgr).post(`/api/v1/manager/room-types/${rt.body.data.id}/rate-plans`, { name: 'Early Bird', discountPct: 15, isRefundable: false });
    expect(plan.status).toBe(201);
    const season = await as(mgr).post(`/api/v1/manager/room-types/${rt.body.data.id}/seasonal-rates`, { name: 'Diwali', startDate: addDays(todayIn(), 30), endDate: addDays(todayIn(), 35), multiplier: 1.4 });
    expect(season.status).toBe(201);
    const s = await api().get(`/api/v1/search?destination=udaipur&checkIn=${addDays(todayIn(), 31)}&checkOut=${addDays(todayIn(), 32)}`);
    expect(s.body.data[0].name).toBe('Lake Pichola Haveli');
    expect(s.body.data[0].minNightlyPrice).toBe('9800.00'); // 7000 × 1.4
    const bad = await as(mgr).post(`/api/v1/manager/properties/${p.body.data.id}/room-types`, { name: 'X', maxGuests: 1, baseOccupancy: 2, basePrice: '-5', totalUnits: 1 });
    expect(bad.status).toBe(422);
  });

  test('stop-sell removes nights from sale; capacity cannot drop below committed units', async () => {
    const fx = await roomFixture('Presidential Suite');
    const t = await newTraveler();
    const dates = await freshDates(1);
    await book(t.token, fx, dates);
    const shrink = await as(mgr).put(`/api/v1/manager/room-types/${fx.room_type_id}/inventory`, { from: dates.checkIn, to: dates.checkIn, totalUnits: 0 });
    expect(shrink.status).toBe(409);
    expect(shrink.body.error.code).toBe('CAPACITY_CONFLICT');

    const d2 = await freshDates(1);
    const stop = await as(mgr).put(`/api/v1/manager/room-types/${fx.room_type_id}/inventory`, { from: d2.checkIn, to: d2.checkIn, stopSell: true, priceOverride: '39000' });
    expect(stop.status).toBe(200);
    const t2 = await newTraveler();
    const hold = await as(t2.token).post('/api/v1/holds', { roomTypeId: fx.room_type_id, ratePlanId: fx.rate_plan_id, ...d2, guests: 2 });
    expect(hold.status).toBe(409);
    const cal = await as(mgr).get(`/api/v1/manager/room-types/${fx.room_type_id}/inventory?from=${d2.checkIn}&days=1`);
    expect(cal.body.data.nights[0]).toMatchObject({ stop_sell: true, price_override: '39000.00' });
  });

  test('another manager cannot touch this room inventory', async () => {
    const fx = await roomFixture('Presidential Suite');
    const other = await login('manager2@tripsphere.dev');
    expect((await as(other).get(`/api/v1/manager/room-types/${fx.room_type_id}/inventory`)).status).toBe(404);
  });

  test('reservation status transitions are validated', async () => {
    const t = await newTraveler();
    const { reservation } = await book(t.token, await roomFixture('Palace Room'), await freshDates(1));
    const early = await as(mgr).patch(`/api/v1/manager/reservations/${reservation.id}/status`, { status: 'checked_in' });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('TOO_EARLY');
    const invalid = await as(mgr).patch(`/api/v1/manager/reservations/${reservation.id}/status`, { status: 'completed' });
    expect(invalid.body.error.code).toBe('INVALID_TRANSITION');
    const { rows } = await query(`SELECT r.id FROM reservations r JOIN properties p ON p.id = r.property_id JOIN users u ON u.id = p.manager_id
                                  WHERE u.email = 'manager@tripsphere.dev' AND r.status = 'checked_in' LIMIT 1`);
    if (rows[0]) {
      const done = await as(mgr).patch(`/api/v1/manager/reservations/${rows[0].id}/status`, { status: 'completed' });
      expect(done.status).toBe(200);
    }
  });
});
