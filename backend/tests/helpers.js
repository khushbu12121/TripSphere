const request = require('supertest');
const crypto = require('crypto');
const createApp = require('../src/app');
const { query, pool } = require('../src/db/pool');
const { addDays, todayIn } = require('../src/lib/dates');
const gateway = require('../src/integrations/paymentGateway');

const app = createApp();
const api = () => request(app);
const PASSWORD = 'Password@123';

const tokens = {};
async function login(email) {
  if (tokens[email]) return tokens[email];
  const res = await api().post('/api/v1/auth/login').send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status}`);
  tokens[email] = res.body.data.accessToken;
  return tokens[email];
}
const as = (token) => ({
  get: (u) => api().get(u).set('Authorization', `Bearer ${token}`),
  post: (u, b, headers = {}) => api().post(u).set('Authorization', `Bearer ${token}`).set(headers).send(b),
  patch: (u, b) => api().patch(u).set('Authorization', `Bearer ${token}`).send(b),
  put: (u, b) => api().put(u).set('Authorization', `Bearer ${token}`).send(b),
  delete: (u) => api().delete(u).set('Authorization', `Bearer ${token}`),
});

let travelerSeq = 0;
// A fresh traveler per scenario keeps the 3-active-holds limit from interfering between tests.
async function newTraveler() {
  travelerSeq += 1;
  const email = `t${Date.now()}${travelerSeq}@test.dev`;
  const res = await api().post('/api/v1/auth/register').send({ email, password: 'Secret123', fullName: `Test Traveler ${travelerSeq}` });
  return { email, token: res.body.data.accessToken, id: res.body.data.user.id };
}

// Room type with N total units and a dedicated, untouched date window far in the future.
async function roomFixture(name = 'Presidential Suite') {
  const { rows } = await query(
    `SELECT rt.id AS room_type_id, rt.total_units, rp.id AS rate_plan_id, rp.is_refundable, p.id AS property_id, p.manager_id
       FROM room_types rt JOIN properties p ON p.id = rt.property_id JOIN rate_plans rp ON rp.room_type_id = rt.id AND rp.name = 'Flexible'
      WHERE rt.name = $1 LIMIT 1`, [name]);
  return rows[0];
}
// Allocates a date window no other test (in any file) has used, via an atomic DB cursor.
// Windows start after the seeded bookings (seed covers today−55 … today+64).
async function freshDates(nights = 2) {
  await query('CREATE TABLE IF NOT EXISTS test_date_cursor (id INT PRIMARY KEY, pos INT NOT NULL)');
  await query('INSERT INTO test_date_cursor VALUES (1, 70) ON CONFLICT DO NOTHING');
  const { rows } = await query('UPDATE test_date_cursor SET pos = pos + $1 WHERE id = 1 RETURNING pos - $1 AS start', [nights + 1]);
  const checkIn = addDays(todayIn(), rows[0].start);
  return { checkIn, checkOut: addDays(checkIn, nights) };
}

async function createHold(token, fx, dates, extra = {}, headers = {}) {
  return as(token).post('/api/v1/holds', { roomTypeId: fx.room_type_id, ratePlanId: fx.rate_plan_id, ...dates, guests: 2, ...extra }, headers);
}
async function createReservation(token, holdId) {
  return as(token).post('/api/v1/reservations', { holdId, guests: [{ firstName: 'Asha', lastName: 'Verma', email: 'asha@example.com', phone: '+91 9876543210' }] });
}
const CARDS = { ok: '4242424242424242', declined: '4000000000000002', funds: '4000000000009995', timeout: '4000000000000119' };
async function pay(token, reservationId, card = CARDS.ok, key = crypto.randomUUID()) {
  return as(token).post('/api/v1/payments', { reservationId, card: { number: card, expMonth: 12, expYear: 2031, cvc: '123', name: 'Asha Verma' } }, { 'Idempotency-Key': key });
}
async function book(token, fx, dates) {
  const h = await createHold(token, fx, dates);
  if (h.status !== 201) throw new Error(`hold failed ${h.status} ${JSON.stringify(h.body)}`);
  const r = await createReservation(token, h.body.data.id);
  const p = await pay(token, r.body.data.id);
  return { hold: h.body.data, reservation: r.body.data, payment: p };
}
async function inventoryFor(roomTypeId, checkIn, checkOut) {
  const { rows } = await query('SELECT stay_date, total_units, booked_units, held_units FROM room_inventory WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3 ORDER BY stay_date', [roomTypeId, checkIn, checkOut]);
  return rows;
}
function signedWebhook(event) {
  const body = JSON.stringify(event);
  return api().post('/api/v1/payments/webhook').set('content-type', 'application/json').set('mockpay-signature', gateway.sign(body)).send(body);
}

module.exports = { api, app, as, login, newTraveler, roomFixture, freshDates, createHold, createReservation, pay, book, inventoryFor, signedWebhook, CARDS, query, pool, gateway };
