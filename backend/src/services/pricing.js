// Builds pricing-engine inputs from authoritative DB data and calls the pricing service.
const { query } = require('../db/pool');
const { eachNight } = require('../lib/dates');
const pricingClient = require('../integrations/pricingClient');

// Synthetic tax profiles per country (documented; not tax advice)
const TAX_BY_COUNTRY = {
  India: { type: 'IN_GST' },
  'United Arab Emirates': { type: 'flat', rate_pct: '15' },
  Indonesia: { type: 'flat', rate_pct: '21' },
  France: { type: 'flat', rate_pct: '10' },
};
const taxFor = (country) => TAX_BY_COUNTRY[country] || { type: 'flat', rate_pct: '12' };

async function buildQuoteInput(db, { property, roomType, ratePlan, checkIn, checkOut, guests, units = 1, promoCode }) {
  const [inv, seasons] = await Promise.all([
    db.query(
      `SELECT stay_date, total_units, booked_units, held_units, price_override FROM room_inventory
        WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3`,
      [roomType.id, checkIn, checkOut],
    ),
    db.query(
      `SELECT name, start_date, end_date, multiplier FROM seasonal_rates
        WHERE room_type_id = $1 AND start_date < $3 AND end_date >= $2`,
      [roomType.id, checkIn, checkOut],
    ),
  ]);
  const byDate = new Map(inv.rows.map((r) => [r.stay_date, r]));
  const nights = eachNight(checkIn, checkOut).map((date) => {
    const r = byDate.get(date);
    const total = r ? r.total_units : roomType.total_units;
    const used = r ? r.booked_units + r.held_units : 0;
    return {
      date,
      base_rate: roomType.base_price,
      occupancy_ratio: total > 0 ? Math.min(1, used / total).toFixed(4) : '1',
      price_override: r && r.price_override ? r.price_override : null,
    };
  });
  return {
    currency: 'INR',
    check_in: checkIn,
    check_out: checkOut,
    units,
    guests,
    base_occupancy: roomType.base_occupancy,
    extra_guest_fee: roomType.extra_guest_fee,
    nights,
    seasonal_rates: seasons.rows.map((s) => ({ name: s.name, start_date: s.start_date, end_date: s.end_date, multiplier: s.multiplier })),
    rate_plan: { name: ratePlan.name, discount_pct: ratePlan.discount_pct, extra_per_night: ratePlan.extra_per_night, min_nights: ratePlan.min_nights },
    promo_code: promoCode || null,
    tax: taxFor(property.country),
  };
}

async function quoteStay(params, opts) {
  const input = await buildQuoteInput({ query }, params);
  return pricingClient.quote(input, opts);
}

module.exports = { buildQuoteInput, quoteStay, taxFor };
