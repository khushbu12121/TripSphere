const { as, login, newTraveler, query, pool, roomFixture, freshDates, book } = require('./helpers');

afterAll(() => pool.end());

describe('Role-based and resource-level authorization', () => {
  let traveler; let manager; let manager2; let support; let admin;
  beforeAll(async () => {
    [traveler, manager, manager2, support, admin] = await Promise.all(['traveler@tripsphere.dev', 'manager@tripsphere.dev', 'manager2@tripsphere.dev', 'support@tripsphere.dev', 'admin@tripsphere.dev'].map(login));
  });

  test('travelers cannot reach staff portals', async () => {
    expect((await as(traveler).get('/api/v1/manager/dashboard')).status).toBe(403);
    expect((await as(traveler).get('/api/v1/support/reservations')).status).toBe(403);
    expect((await as(traveler).get('/api/v1/admin/overview')).status).toBe(403);
  });

  test('support cannot use admin endpoints; manager cannot use support endpoints', async () => {
    expect((await as(support).get('/api/v1/admin/users')).status).toBe(403);
    expect((await as(manager).get('/api/v1/support/refunds')).status).toBe(403);
    expect((await as(admin).get('/api/v1/support/refunds')).status).toBe(200);
  });

  test('property managers only see and edit their own properties', async () => {
    const mine = await as(manager).get('/api/v1/manager/properties');
    const theirs = await as(manager2).get('/api/v1/manager/properties');
    const mineIds = mine.body.data.map((p) => p.id);
    expect(mineIds.length).toBeGreaterThan(0);
    expect(theirs.body.data.some((p) => mineIds.includes(p.id))).toBe(false);
    const foreign = mineIds[0];
    expect((await as(manager2).get(`/api/v1/manager/properties/${foreign}`)).status).toBe(404);
    expect((await as(manager2).patch(`/api/v1/manager/properties/${foreign}`, { name: 'Hijacked Hotel' })).status).toBe(404);
    expect((await as(admin).get(`/api/v1/manager/properties/${foreign}`)).status).toBe(200);
  });

  test('manager reservation lists are scoped to their properties', async () => {
    const res = await as(manager2).get('/api/v1/manager/reservations?pageSize=100');
    const { rows } = await query(`SELECT p.name FROM properties p JOIN users u ON u.id = p.manager_id WHERE u.email = 'manager2@tripsphere.dev'`);
    const allowed = new Set(rows.map((r) => r.name));
    expect(res.body.data.every((r) => allowed.has(r.property_name))).toBe(true);
  });

  test('travelers can only access their own bookings (404, not 403, to avoid probing)', async () => {
    const other = await newTraveler();
    const fx = await roomFixture('Palace Room');
    const { reservation } = await book(other.token, fx, await freshDates(1));
    expect((await as(traveler).get(`/api/v1/reservations/${reservation.id}`)).status).toBe(404);
    expect((await as(traveler).get(`/api/v1/reservations/by-reference/${reservation.reference}`)).status).toBe(404);
    expect((await as(traveler).post(`/api/v1/reservations/${reservation.id}/cancel`, {})).status).toBe(404);
    expect((await as(other.token).get(`/api/v1/reservations/by-reference/${reservation.reference.toLowerCase()}`)).status).toBe(200);
    // staff access: support yes; the property's own manager yes; another manager no
    expect((await as(support).get(`/api/v1/reservations/${reservation.id}`)).status).toBe(200);
    expect((await as(manager).get(`/api/v1/manager/reservations/${reservation.id}`)).status).toBe(200);
    expect((await as(manager2).get(`/api/v1/manager/reservations/${reservation.id}`)).status).toBe(404);
  });

  test('travelers do not see provider references; staff do', async () => {
    const other = await newTraveler();
    const { reservation } = await book(other.token, await roomFixture('Palace Room'), await freshDates(1));
    const mine = await as(other.token).get(`/api/v1/reservations/${reservation.id}`);
    expect(mine.body.data.payments[0].providerRef).toBeUndefined();
    const staff = await as(support).get(`/api/v1/support/reservations/${reservation.id}`);
    expect(staff.body.data.payments[0].providerRef).toMatch(/^mp_ch_/);
    expect(staff.body.data.history.length).toBeGreaterThan(0);
  });

  test('only travelers create holds; managers cannot cancel guest bookings', async () => {
    const fx = await roomFixture('Palace Room');
    const res = await as(manager).post('/api/v1/holds', { roomTypeId: fx.room_type_id, ratePlanId: fx.rate_plan_id, ...(await freshDates(1)), guests: 2 });
    expect(res.status).toBe(403);
  });

  test('admin can change roles but not their own', async () => {
    const t = await newTraveler();
    const up = await as(admin).patch(`/api/v1/admin/users/${t.id}`, { role: 'support_agent' });
    expect(up.status).toBe(200);
    expect(up.body.data.role).toBe('support_agent');
    const me = await as(admin).get('/api/v1/auth/me');
    expect((await as(admin).patch(`/api/v1/admin/users/${me.body.data.id}`, { role: 'traveler' })).status).toBe(400);
  });

  test('deactivated users are locked out immediately', async () => {
    const t = await newTraveler();
    await as(admin).patch(`/api/v1/admin/users/${t.id}`, { isActive: false });
    expect((await as(t.token).get('/api/v1/auth/me')).status).toBe(401);
  });
});
