const { api, pool } = require('./helpers');
const { addDays, todayIn } = require('../src/lib/dates');

afterAll(() => pool.end());
const ci = addDays(todayIn(), 20);
const co = addDays(ci, 2);

describe('Search, properties and availability', () => {
  test('destination search returns available properties with prices and ranking', async () => {
    const res = await api().get(`/api/v1/search?destination=goa&checkIn=${ci}&checkOut=${co}&guests=2`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(2);
    for (const p of res.body.data) {
      expect(p.city).toBe('Goa');
      expect(Number(p.minNightlyPrice)).toBeGreaterThan(0);
    }
    expect(res.body.meta.nights).toBe(2);
  });

  test('filters: amenities, rating, property type, price; sorting by price', async () => {
    const spa = await api().get(`/api/v1/search?checkIn=${ci}&checkOut=${co}&amenities=spa,pool&sort=price_asc`);
    expect(spa.body.data.every((p) => p.amenities.includes('spa') && p.amenities.includes('pool'))).toBe(true);
    const prices = spa.body.data.map((p) => Number(p.minNightlyPrice));
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    const rated = await api().get(`/api/v1/search?checkIn=${ci}&checkOut=${co}&minRating=4.7`);
    expect(rated.body.data.every((p) => Number(p.guestRating) >= 4.7)).toBe(true);
    const villas = await api().get(`/api/v1/search?checkIn=${ci}&checkOut=${co}&propertyTypes=villa`);
    expect(villas.body.data.map((p) => p.propertyType)).toEqual(['villa']);
    const cheap = await api().get(`/api/v1/search?checkIn=${ci}&checkOut=${co}&maxPrice=5000`);
    expect(cheap.body.data.every((p) => Number(p.minNightlyPrice) <= 5000)).toBe(true);
  });

  test('guest capacity filters out rooms that are too small', async () => {
    const res = await api().get(`/api/v1/search?checkIn=${ci}&checkOut=${co}&guests=6`);
    expect(res.body.data.map((p) => p.name)).toEqual(['Ubud Jungle Villas']);
  });

  test('rejects invalid search input', async () => {
    expect((await api().get(`/api/v1/search?checkIn=${co}&checkOut=${ci}`)).status).toBe(400);
    expect((await api().get('/api/v1/search?checkIn=2020-01-01&checkOut=2020-01-03')).status).toBe(400);
    expect((await api().get('/api/v1/search?checkIn=tomorrow')).status).toBe(422);
    expect((await api().get('/api/v1/search?propertyTypes=castle')).status).toBe(422);
  });

  test('property details include rooms, rate plans and location', async () => {
    const res = await api().get('/api/v1/properties/the-pink-city-palace-hotel-jaipur');
    expect(res.status).toBe(200);
    expect(res.body.data.roomTypes.length).toBe(3);
    expect(res.body.data.roomTypes[0].ratePlans.length).toBeGreaterThanOrEqual(2);
    expect(res.body.data.latitude).toBeTruthy();
    expect((await api().get('/api/v1/properties/does-not-exist')).status).toBe(404);
  });

  test('availability returns priced, bookable options per rate plan', async () => {
    const res = await api().get(`/api/v1/properties/the-pink-city-palace-hotel-jaipur/availability?checkIn=${ci}&checkOut=${co}&guests=2`);
    expect(res.status).toBe(200);
    const room = res.body.data.roomTypes[0];
    expect(room.bookable).toBe(true);
    const flex = room.options.find((o) => o.name === 'Flexible');
    const saver = room.options.find((o) => o.name === 'Non-refundable Saver');
    expect(Number(saver.total)).toBeLessThan(Number(flex.total));
    expect(flex.total).toMatch(/^\d+\.\d{2}$/);
  });
});
