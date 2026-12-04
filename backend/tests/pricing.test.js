// Pricing integration: Express ↔ FastAPI contract, local fallback parity, and outage behaviour.
const config = require('../src/config');
const local = require('../src/integrations/localPricing');
const pricingClient = require('../src/integrations/pricingClient');
const { newTraveler, roomFixture, freshDates, createHold, pool } = require('./helpers');

afterAll(() => pool.end());

const night = (date, base, occ = '0') => ({ date, base_rate: base, occupancy_ratio: occ });
const CASES = [
  { check_in: '2027-01-10', check_out: '2027-01-12', units: 1, guests: 2, nights: [night('2027-01-10', '5000.00'), night('2027-01-11', '5000.00')], tax: { type: 'IN_GST' } },
  { check_in: '2027-01-10', check_out: '2027-01-17', units: 2, guests: 5, base_occupancy: 2, extra_guest_fee: '750.00',
    nights: ['10', '11', '12', '13', '14', '15', '16'].map((d, i) => night(`2027-01-${d}`, '3333.33', ['0.1', '0.7', '0.9', '0.5', '0.86', '0.2', '0.65'][i])),
    seasonal_rates: [{ name: 'Winter', start_date: '2027-01-01', end_date: '2027-01-12', multiplier: '1.235' }],
    rate_plan: { name: 'Saver', discount_pct: '12', extra_per_night: '450.00', min_nights: 1 }, promo_code: 'welcome10', tax: { type: 'IN_GST' } },
  { check_in: '2027-03-01', check_out: '2027-03-05', units: 1, guests: 2, nights: ['01', '02', '03', '04'].map((d) => night(`2027-03-${d}`, '18999.99', '0.66')),
    promo_code: 'FESTIVE500', tax: { type: 'flat', rate_pct: '15' } },
];

describe('Pricing engine integration', () => {
  let serviceUp = false;
  beforeAll(async () => { serviceUp = await pricingClient.health(); });

  test('local fallback matches the FastAPI engine to the paisa', async () => {
    if (!serviceUp) { console.warn('pricing service not running — parity test skipped'); return; }
    for (const c of CASES) {
      const remote = await pricingClient.quote(c);
      expect(remote.pricing_source).toBe('pricing-service');
      const fb = local.quote(c);
      for (const k of ['room_subtotal', 'extra_guest_total', 'plan_extras_total', 'subtotal', 'discount_total', 'taxable_amount', 'total', 'average_nightly_rate']) expect(fb[k]).toBe(remote[k]);
      expect(fb.tax).toEqual(remote.tax);
      expect(fb.discounts).toEqual(remote.discounts);
      expect(fb.nightly).toEqual(remote.nightly);
    }
  });

  test('cancellation fee fallback matches the engine', async () => {
    if (!serviceUp) return;
    const req = { total_amount: '24806.37', check_in_at: '2027-01-10T08:30:00.000Z', cancel_at: '2027-01-09T04:30:00.000Z', free_cancel_hours: 48, late_fee_pct: '50', is_refundable: true };
    const remote = await pricingClient.cancellationFee(req);
    const fb = local.cancellationFee(req);
    expect([fb.fee, fb.refund_amount, fb.policy_applied]).toEqual([remote.fee, remote.refund_amount, remote.policy_applied]);
  });

  test('pricing service outage → bookings continue with the flagged local fallback', async () => {
    const original = config.pricingServiceUrl;
    config.pricingServiceUrl = 'http://127.0.0.1:9'; // nothing listens here
    try {
      const t = await newTraveler();
      const hold = await createHold(t.token, await roomFixture('Palace Room'), await freshDates(2));
      expect(hold.status).toBe(201);
      expect(hold.body.data.quote.pricing_source).toBe('fallback-local');
      expect(pricingClient.status().ok).toBe(false);
    } finally { config.pricingServiceUrl = original; }
  });

  test('business-rule rejections from the engine surface as 422, not as an outage', async () => {
    if (!serviceUp) return;
    await expect(pricingClient.quote({ ...CASES[0], rate_plan: { name: 'Long', min_nights: 5 } })).rejects.toMatchObject({ status: 422 });
  });
});

const { todayIn, localToUtc } = require('../src/lib/dates');

describe('Hotel-local timezone and cancellation boundaries', () => {
  test('todayIn uses the hotel-local calendar date, not the UTC date', () => {
    const instant = new Date('2027-01-10T00:30:00.000Z');

    expect(todayIn('Asia/Kolkata', instant)).toBe('2027-01-10');
    expect(todayIn('America/New_York', instant)).toBe('2027-01-09');
  });

  test('localToUtc converts hotel check-in wall time correctly', () => {
    expect(localToUtc('2027-01-10', '14:00', 'Asia/Kolkata').toISOString())
      .toBe('2027-01-10T08:30:00.000Z');

    expect(localToUtc('2027-01-10', '14:00', 'America/New_York').toISOString())
      .toBe('2027-01-10T19:00:00.000Z');
  });

  test('48-hour free cancellation boundary is exact', () => {
    const checkInAt = localToUtc('2027-01-10', '14:00', 'America/New_York');

    const base = {
      total_amount: '10000.00',
      check_in_at: checkInAt.toISOString(),
      free_cancel_hours: 48,
      late_fee_pct: '50',
      is_refundable: true,
    };

    const quoteAt = (millisecondsBeforeCheckIn) =>
      local.cancellationFee({
        ...base,
        cancel_at: new Date(checkInAt.getTime() - millisecondsBeforeCheckIn).toISOString(),
      });

    const beforeBoundary = quoteAt(48 * 60 * 60 * 1000 + 1);
    const exactBoundary = quoteAt(48 * 60 * 60 * 1000);
    const insideBoundary = quoteAt(48 * 60 * 60 * 1000 - 1);

    expect(beforeBoundary.policy_applied).toBe('free_cancellation');
    expect(exactBoundary.policy_applied).toBe('free_cancellation');
    expect(insideBoundary.policy_applied).toBe('late_cancellation');
    expect(insideBoundary.fee).toBe('5000.00');
  });

  test('cancellation after hotel-local check-in time charges the full amount', () => {
    const checkInAt = localToUtc('2027-01-10', '14:00', 'Asia/Kolkata');

    const result = local.cancellationFee({
      total_amount: '10000.00',
      check_in_at: checkInAt.toISOString(),
      cancel_at: new Date(checkInAt.getTime() + 1).toISOString(),
      free_cancel_hours: 48,
      late_fee_pct: '50',
      is_refundable: true,
    });

    expect(result.policy_applied).toBe('after_check_in');
    expect(result.fee).toBe('10000.00');
    expect(result.refund_amount).toBe('0.00');
  });
});
