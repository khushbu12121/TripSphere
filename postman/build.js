// Generates TripSphere.postman_collection.json (run: node build.js)
const fs = require('fs');
const req = (name, method, path, { body, auth = 'traveler', tests = [], headers = [], pre = [] } = {}) => ({
  name,
  event: [
    ...(tests.length ? [{ listen: 'test', script: { type: 'text/javascript', exec: tests } }] : []),
    ...(pre.length ? [{ listen: 'prerequest', script: { type: 'text/javascript', exec: pre } }] : []),
  ],
  request: {
    method,
    header: [{ key: 'Content-Type', value: 'application/json' }, ...headers],
    auth: auth ? { type: 'bearer', bearer: [{ key: 'token', value: `{{${auth}Token}}`, type: 'string' }] } : { type: 'noauth' },
    url: { raw: `{{baseUrl}}${path}`, host: ['{{baseUrl}}'], path: path.split('?')[0].split('/').filter(Boolean), query: path.includes('?') ? path.split('?')[1].split('&').map((kv) => ({ key: kv.split('=')[0], value: kv.split('=')[1] })) : [] },
    ...(body ? { body: { mode: 'raw', raw: JSON.stringify(body, null, 2) } } : {}),
  },
});
const status = (c) => `pm.test('status ${c}', () => pm.response.to.have.status(${c}));`;
const login = (role, email) => req(`Login as ${role}`, 'POST', '/auth/login', { auth: null, body: { email, password: 'Password@123' }, tests: [status(200), `pm.collectionVariables.set('${role}Token', pm.response.json().data.accessToken);`] });

const collection = {
  info: { name: 'TripSphere API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json', description: 'End-to-end flow against a local TripSphere API. Run top to bottom (Collection Runner / newman). Payments use the MockPay SANDBOX.' },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:4110/api/v1' }, { key: 'checkIn', value: '' }, { key: 'checkOut', value: '' },
    ...['traveler', 'manager', 'support', 'admin'].map((r) => ({ key: `${r}Token`, value: '' })),
  ],
  event: [{ listen: 'prerequest', script: { type: 'text/javascript', exec: [
    "if (!pm.collectionVariables.get('checkIn')) {",
    "  const d = new Date(Date.now() + (200 + Math.floor(Math.random() * 100)) * 86400000);",
    "  const ci = d.toISOString().slice(0,10); d.setUTCDate(d.getUTCDate() + 2);",
    "  pm.collectionVariables.set('checkIn', ci); pm.collectionVariables.set('checkOut', d.toISOString().slice(0,10));",
    '}',
  ] } }],
  item: [
    { name: '1. Auth', item: [
      login('traveler', 'traveler@tripsphere.dev'), login('manager', 'manager@tripsphere.dev'), login('support', 'support@tripsphere.dev'), login('admin', 'admin@tripsphere.dev'),
      req('Me', 'GET', '/auth/me', { tests: [status(200), "pm.test('role', () => pm.expect(pm.response.json().data.role).to.eql('traveler'));"] }),
      req('Unauthenticated request is rejected', 'GET', '/reservations', { auth: null, tests: [status(401)] }),
    ] },
    { name: '2. Search & availability', item: [
      req('Destinations', 'GET', '/destinations', { auth: null, tests: [status(200)] }),
      req('Search Jaipur', 'GET', '/search?destination=jaipur&checkIn={{checkIn}}&checkOut={{checkOut}}&guests=2&sort=recommended', { auth: null, tests: [status(200), "pm.test('has results', () => pm.expect(pm.response.json().data.length).to.be.above(0));"] }),
      req('Search with filters', 'GET', '/search?checkIn={{checkIn}}&checkOut={{checkOut}}&amenities=pool,spa&minRating=4.5&sort=price_asc', { auth: null, tests: [status(200)] }),
      req('Property details', 'GET', '/properties/the-pink-city-palace-hotel-jaipur', { auth: null, tests: [status(200), "pm.collectionVariables.set('propertyId', pm.response.json().data.id);"] }),
      req('Live availability', 'GET', '/properties/the-pink-city-palace-hotel-jaipur/availability?checkIn={{checkIn}}&checkOut={{checkOut}}&guests=2', { auth: null, tests: [status(200),
        "const rt = pm.response.json().data.roomTypes.find(r => r.name === 'Presidential Suite');",
        "pm.collectionVariables.set('roomTypeId', rt.roomTypeId); pm.collectionVariables.set('ratePlanId', rt.options[0].ratePlanId);"] }),
    ] },
    { name: '3. Booking (happy path)', item: [
      req('Create hold', 'POST', '/holds', { headers: [{ key: 'Idempotency-Key', value: 'pm-hold-{{checkIn}}' }], body: { roomTypeId: '{{roomTypeId}}', ratePlanId: '{{ratePlanId}}', checkIn: '{{checkIn}}', checkOut: '{{checkOut}}', guests: 2 }, tests: ["pm.test('created', () => pm.expect(pm.response.code).to.be.oneOf([200,201]));", "pm.collectionVariables.set('holdId', pm.response.json().data.id);"] }),
      req('Overlapping hold by another traveler → 409', 'POST', '/holds', { auth: 'other', pre: [
        "pm.sendRequest({ url: pm.collectionVariables.get('baseUrl') + '/auth/register', method: 'POST', header: {'Content-Type':'application/json'}, body: { mode: 'raw', raw: JSON.stringify({ email: 'pm' + Date.now() + '@test.dev', password: 'Secret123', fullName: 'Postman Racer' }) } }, (e, r) => pm.collectionVariables.set('otherToken', r.json().data.accessToken));"],
        body: { roomTypeId: '{{roomTypeId}}', ratePlanId: '{{ratePlanId}}', checkIn: '{{checkIn}}', checkOut: '{{checkOut}}', guests: 2 }, tests: [status(409), "pm.test('ROOM_UNAVAILABLE', () => pm.expect(pm.response.json().error.code).to.eql('ROOM_UNAVAILABLE'));"] }),
      req('Add guest details (pending reservation)', 'POST', '/reservations', { body: { holdId: '{{holdId}}', guests: [{ firstName: 'Ananya', lastName: 'Iyer', email: 'traveler@tripsphere.dev', phone: '+91 98100 11005' }], specialRequests: 'Late arrival' }, tests: ["pm.test('ok', () => pm.expect(pm.response.code).to.be.oneOf([200,201]));", "pm.collectionVariables.set('reservationId', pm.response.json().data.id);", "pm.collectionVariables.set('reference', pm.response.json().data.reference);"] }),
      req('Pay — declined card (402, not confirmed)', 'POST', '/payments', { headers: [{ key: 'Idempotency-Key', value: 'pm-pay-decline-{{checkIn}}' }], body: { reservationId: '{{reservationId}}', card: { number: '4000000000000002', expMonth: 12, expYear: 2030, cvc: '123', name: 'Ananya Iyer' } }, tests: [status(402), "pm.test('not confirmed', () => pm.expect(pm.response.json().error.details.reservationStatus).to.eql('payment_failed'));"] }),
      req('Pay — success', 'POST', '/payments', { headers: [{ key: 'Idempotency-Key', value: 'pm-pay-ok-{{checkIn}}' }], body: { reservationId: '{{reservationId}}', card: { number: '4242424242424242', expMonth: 12, expYear: 2030, cvc: '123', name: 'Ananya Iyer' } }, tests: [status(200), "pm.test('confirmed', () => pm.expect(pm.response.json().data.reservationStatus).to.eql('confirmed'));"] }),
      req('Pay again with same key → replayed, no second charge', 'POST', '/payments', { headers: [{ key: 'Idempotency-Key', value: 'pm-pay-ok-{{checkIn}}' }], body: { reservationId: '{{reservationId}}', card: { number: '4242424242424242', expMonth: 12, expYear: 2030, cvc: '123', name: 'Ananya Iyer' } }, tests: [status(200), "pm.test('replayed', () => pm.expect(pm.response.json().data.replayed).to.eql(true));"] }),
      req('Reservation details', 'GET', '/reservations/{{reservationId}}', { tests: [status(200), "pm.test('itinerary', () => pm.expect(pm.response.json().data.itinerary.length).to.eql(2));"] }),
      req('Lookup by reference', 'GET', '/reservations/by-reference/{{reference}}', { tests: [status(200)] }),
      req('Another traveler cannot see it (404)', 'GET', '/reservations/{{reservationId}}', { auth: 'other', tests: [status(404)] }),
      req('My itineraries', 'GET', '/itineraries', { tests: [status(200)] }),
      req('Notifications', 'GET', '/notifications', { tests: [status(200)] }),
    ] },
    { name: '4. Cancellation & refund', item: [
      req('Cancellation quote', 'GET', '/reservations/{{reservationId}}/cancellation-quote', { tests: [status(200), "pm.test('free', () => pm.expect(pm.response.json().data.policy_applied).to.eql('free_cancellation'));"] }),
      req('Cancel booking', 'POST', '/reservations/{{reservationId}}/cancel', { body: { reason: 'Plans changed' }, tests: [status(200), "pm.test('cancelled', () => pm.expect(pm.response.json().data.status).to.eql('cancelled'));"] }),
      req('Cancel again is idempotent', 'POST', '/reservations/{{reservationId}}/cancel', { body: {}, tests: [status(200), "pm.test('replayed', () => pm.expect(pm.response.json().data.replayed).to.eql(true));"] }),
    ] },
    { name: '5. Property manager', item: [
      req('Dashboard', 'GET', '/manager/dashboard', { auth: 'manager', tests: [status(200)] }),
      req('My properties', 'GET', '/manager/properties', { auth: 'manager', tests: [status(200)] }),
      req('Inventory calendar', 'GET', '/manager/room-types/{{roomTypeId}}/inventory?days=14', { auth: 'manager', tests: [status(200)] }),
      req('Close dates to sale', 'PUT', '/manager/room-types/{{roomTypeId}}/inventory', { auth: 'manager', body: { from: '{{checkIn}}', to: '{{checkIn}}', stopSell: true }, tests: [status(200)] }),
      req('Re-open dates', 'PUT', '/manager/room-types/{{roomTypeId}}/inventory', { auth: 'manager', body: { from: '{{checkIn}}', to: '{{checkIn}}', stopSell: false }, tests: [status(200)] }),
      req('Reservations', 'GET', '/manager/reservations?pageSize=5', { auth: 'manager', tests: [status(200)] }),
      req('Traveler cannot open manager portal (403)', 'GET', '/manager/dashboard', { tests: [status(403)] }),
    ] },
    { name: '6. Booking support', item: [
      req('Find booking by reference', 'GET', '/support/reservations?q={{reference}}', { auth: 'support', tests: [status(200), "pm.test('found', () => pm.expect(pm.response.json().data.length).to.eql(1));"] }),
      req('Booking with history', 'GET', '/support/reservations/{{reservationId}}', { auth: 'support', tests: [status(200)] }),
      req('Cancellation requests', 'GET', '/support/cancellations?status=requested', { auth: 'support', tests: [status(200)] }),
      req('Refunds in processing', 'GET', '/support/refunds?status=processing', { auth: 'support', tests: [status(200), "const f = pm.response.json().data[0]; if (f) pm.collectionVariables.set('refundId', f.id);"] }),
      req('Mark refund completed', 'PATCH', '/support/refunds/{{refundId}}', { auth: 'support', body: { status: 'completed', note: 'Bank confirmed' }, tests: [status(200)] }),
    ] },
    { name: '7. Admin', item: [
      req('Overview', 'GET', '/admin/overview', { auth: 'admin', tests: [status(200)] }),
      req('Destination analytics (FastAPI)', 'GET', '/admin/analytics/destinations', { auth: 'admin', tests: [status(200)] }),
      req('Users', 'GET', '/admin/users?pageSize=10', { auth: 'admin', tests: [status(200)] }),
      req('Payments', 'GET', '/admin/payments', { auth: 'admin', tests: [status(200)] }),
      req('Support cannot open admin (403)', 'GET', '/admin/overview', { auth: 'support', tests: [status(403)] }),
    ] },
  ],
};
collection.variable.push({ key: 'otherToken', value: '' });
fs.writeFileSync(__dirname + '/TripSphere.postman_collection.json', JSON.stringify(collection, null, 2));
console.log('written');
