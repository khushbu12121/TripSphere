const { api, as, pool } = require('./helpers');

afterAll(() => pool.end());

describe('Authentication', () => {
  const email = `auth${Date.now()}@test.dev`;

  test('registers a traveler (role cannot be chosen by the client)', async () => {
    const res = await api().post('/api/v1/auth/register').send({ email, password: 'Secret123', fullName: 'Riya Kulkarni', role: 'admin' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('traveler');
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.headers['set-cookie'][0]).toMatch(/ts_refresh=.*HttpOnly/);
  });

  test('rejects duplicate email and weak passwords', async () => {
    const dup = await api().post('/api/v1/auth/register').send({ email, password: 'Secret123', fullName: 'Dup User' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_TAKEN');
    const weak = await api().post('/api/v1/auth/register').send({ email: 'weak@test.dev', password: 'short', fullName: 'Weak' });
    expect(weak.status).toBe(422);
    expect(weak.body.error.details.some((d) => d.path === 'password')).toBe(true);
  });

  test('logs in all four seeded roles', async () => {
    for (const [e, role] of [['traveler@tripsphere.dev', 'traveler'], ['manager@tripsphere.dev', 'property_manager'], ['support@tripsphere.dev', 'support_agent'], ['admin@tripsphere.dev', 'admin']]) {
      const res = await api().post('/api/v1/auth/login').send({ email: e, password: 'Password@123' });
      expect(res.status).toBe(200);
      expect(res.body.data.user.role).toBe(role);
    }
  });

  test('wrong password gives a generic 401 without leaking which field was wrong', async () => {
    const res = await api().post('/api/v1/auth/login').send({ email: 'traveler@tripsphere.dev', password: 'nope' });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('Invalid email or password');
    const unknown = await api().post('/api/v1/auth/login').send({ email: 'ghost@test.dev', password: 'nope' });
    expect(unknown.body.error.message).toBe('Invalid email or password');
  });

  test('protected routes require a valid token', async () => {
    expect((await api().get('/api/v1/auth/me')).status).toBe(401);
    expect((await api().get('/api/v1/auth/me').set('Authorization', 'Bearer not.a.jwt')).status).toBe(401);
  });

  test('refresh tokens rotate and reuse of an old token revokes the session', async () => {
    const login = await api().post('/api/v1/auth/login').send({ email, password: 'Secret123' });
    const first = login.body.data.refreshToken;
    const r1 = await api().post('/api/v1/auth/refresh').send({ refreshToken: first });
    expect(r1.status).toBe(200);
    const second = r1.body.data.refreshToken;
    expect(second).not.toBe(first);
    // replaying the rotated (revoked) token = theft signal → all tokens revoked
    const reuse = await api().post('/api/v1/auth/refresh').send({ refreshToken: first });
    expect(reuse.status).toBe(401);
    const after = await api().post('/api/v1/auth/refresh').send({ refreshToken: second });
    expect(after.status).toBe(401);
  });

  test('profile update and /me', async () => {
    const login = await api().post('/api/v1/auth/login').send({ email, password: 'Secret123' });
    const t = login.body.data.accessToken;
    const up = await as(t).patch('/api/v1/users/me', { fullName: 'Riya K.', phone: '+91 99999 00000' });
    expect(up.status).toBe(200);
    const me = await as(t).get('/api/v1/auth/me');
    expect(me.body.data.fullName).toBe('Riya K.');
  });
});
