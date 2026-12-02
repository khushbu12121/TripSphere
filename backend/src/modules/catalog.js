// Public catalogue: destinations, search with availability, property details, room availability.
const express = require('express');
const crypto = require('crypto');
const { query } = require('../db/pool');
const { Errors } = require('../lib/errors');
const { ok } = require('../lib/response');
const validate = require('../lib/validate');
const h = require('../lib/asyncHandler');
const cache = require('../lib/cache');
const config = require('../config');
const { addDays, todayIn, nightsBetween, eachNight } = require('../lib/dates');
const pricingClient = require('../integrations/pricingClient');
const pricing = require('../services/pricing');
const { z, isoDate, csv, PROPERTY_TYPES } = require('./schemas');

const router = express.Router();

router.get('/destinations', h(async (_req, res) => {
  const cached = await cache.get('catalog:destinations');
  if (cached) return ok(res, cached);
  const { rows } = await query(
    `SELECT p.city, p.country, count(*)::int AS properties,
            min(rt.base_price) AS from_price,
            round(avg(p.guest_rating), 1) AS avg_rating,
            (array_agg(pi.url ORDER BY p.guest_rating DESC))[1] AS image
       FROM properties p
       JOIN LATERAL (SELECT min(base_price) AS base_price FROM room_types WHERE property_id = p.id AND is_active) rt ON TRUE
       LEFT JOIN LATERAL (SELECT url FROM property_images WHERE property_id = p.id ORDER BY sort_order LIMIT 1) pi ON TRUE
      WHERE p.status = 'active'
      GROUP BY p.city, p.country
      ORDER BY properties DESC, p.city`,
  );
  await cache.set('catalog:destinations', rows, 300);
  ok(res, rows);
}));

const searchSchema = z.object({
  destination: z.string().trim().max(80).optional().default(''),
  checkIn: isoDate.optional(),
  checkOut: isoDate.optional(),
  guests: z.coerce.number().int().min(1).max(20).default(2),
  rooms: z.coerce.number().int().min(1).max(5).default(1),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  amenities: csv,
  propertyTypes: csv.refine((a) => a.every((t) => PROPERTY_TYPES.includes(t)), 'Unknown property type'),
  sort: z.enum(['recommended', 'price_asc', 'price_desc', 'rating_desc']).default('recommended'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});

async function runSearch(q, requestId) {
  const today = todayIn('Asia/Kolkata');
  const checkIn = q.checkIn || addDays(today, 7);
  const checkOut = q.checkOut || addDays(checkIn, 2);
  if (checkIn < today) throw Errors.badRequest('Check-in date cannot be in the past');
  if (checkOut <= checkIn) throw Errors.badRequest('Check-out must be after check-in');
  if (nightsBetween(checkIn, checkOut) > 30) throw Errors.badRequest('Maximum stay is 30 nights');

  const params = [checkIn, checkOut, q.guests, q.rooms, q.destination ? `%${q.destination}%` : null, q.minRating ?? null,
    q.amenities.length ? q.amenities : null, q.propertyTypes.length ? q.propertyTypes : null];
  // Availability = min over the stay of (total − booked − held); nights without an inventory row
  // have not been touched yet and are fully available. Nightly price applies seasonal multipliers/overrides.
  const { rows } = await query(
    `WITH nights AS (SELECT d::date AS d FROM generate_series($1::date, $2::date - 1, interval '1 day') d),
     rooms AS (
       SELECT rt.id, rt.property_id, rt.name,
              min(CASE WHEN inv.stop_sell THEN 0 ELSE COALESCE(inv.total_units - inv.booked_units - inv.held_units, rt.total_units) END) AS min_avail,
              round(avg(COALESCE(inv.price_override, rt.base_price * COALESCE(
                 (SELECT max(s.multiplier) FROM seasonal_rates s WHERE s.room_type_id = rt.id AND n.d BETWEEN s.start_date AND s.end_date), 1))), 2) AS avg_nightly
         FROM room_types rt
         CROSS JOIN nights n
         LEFT JOIN room_inventory inv ON inv.room_type_id = rt.id AND inv.stay_date = n.d
        WHERE rt.is_active AND rt.max_guests * $4 >= $3
        GROUP BY rt.id
     )
     SELECT p.id, p.slug, p.name, p.city, p.state, p.country, p.property_type, p.star_rating, p.guest_rating, p.review_count,
            p.amenities, p.latitude, p.longitude, p.description,
            min(r.avg_nightly) FILTER (WHERE r.min_avail >= $4) AS min_price,
            sum(GREATEST(r.min_avail, 0))::int AS available_units,
            count(*) FILTER (WHERE r.min_avail >= $4)::int AS bookable_room_types,
            (SELECT url FROM property_images WHERE property_id = p.id ORDER BY sort_order LIMIT 1) AS cover_image
       FROM properties p JOIN rooms r ON r.property_id = p.id
      WHERE p.status = 'active'
        AND ($5::text IS NULL OR p.city ILIKE $5 OR p.state ILIKE $5 OR p.country ILIKE $5 OR p.name ILIKE $5)
        AND ($6::numeric IS NULL OR p.guest_rating >= $6)
        AND ($7::text[] IS NULL OR p.amenities @> $7)
        AND ($8::text[] IS NULL OR p.property_type = ANY($8))
      GROUP BY p.id
     HAVING count(*) FILTER (WHERE r.min_avail >= $4) > 0
      LIMIT 500`,
    params,
  );

  let items = rows.filter((r) => (q.minPrice == null || Number(r.min_price) >= q.minPrice) && (q.maxPrice == null || Number(r.min_price) <= q.maxPrice));
  let rankingAssumptions;
  if (q.sort === 'recommended' && items.length) {
    const ranked = await pricingClient.rank({
      query: { destination: q.destination || null, amenities: q.amenities },
      candidates: items.map((r) => ({ id: r.id, name: r.name, city: r.city, property_type: r.property_type, min_price: r.min_price, guest_rating: r.guest_rating, review_count: r.review_count, star_rating: r.star_rating, amenities: r.amenities, available_units: r.available_units })),
    }, { requestId });
    const pos = new Map(ranked.ranked.map((x, i) => [x.id, { i, score: x.score }]));
    items = items.filter((r) => pos.has(r.id)).sort((a, b) => pos.get(a.id).i - pos.get(b.id).i).map((r) => ({ ...r, score: pos.get(r.id).score }));
    rankingAssumptions = ranked.assumptions;
  } else if (q.sort === 'price_asc') items.sort((a, b) => Number(a.min_price) - Number(b.min_price));
  else if (q.sort === 'price_desc') items.sort((a, b) => Number(b.min_price) - Number(a.min_price));
  else if (q.sort === 'rating_desc') items.sort((a, b) => Number(b.guest_rating) - Number(a.guest_rating) || b.review_count - a.review_count);

  const total = items.length;
  const prices = items.map((r) => Number(r.min_price));
  const page = items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map((r) => ({
    id: r.id, slug: r.slug, name: r.name, city: r.city, state: r.state, country: r.country, propertyType: r.property_type,
    starRating: r.star_rating, guestRating: r.guest_rating, reviewCount: r.review_count, amenities: r.amenities,
    latitude: r.latitude, longitude: r.longitude, coverImage: r.cover_image, minNightlyPrice: r.min_price,
    availableUnits: r.available_units, bookableRoomTypes: r.bookable_room_types, score: r.score ?? null,
    summary: r.description.slice(0, 160),
  }));
  return {
    items: page,
    meta: {
      page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
      checkIn, checkOut, nights: nightsBetween(checkIn, checkOut), guests: q.guests, rooms: q.rooms,
      priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
      rankingAssumptions, cachedAt: new Date().toISOString(),
    },
  };
}

router.get('/search', validate({ query: searchSchema }), h(async (req, res) => {
  const key = `search:${crypto.createHash('sha1').update(JSON.stringify(req.query)).digest('hex')}`;
  let result = await cache.get(key);
  if (!result) {
    result = await runSearch(req.query, req.id);
    await cache.set(key, result, config.searchCacheTtlSec);
    res.setHeader('X-Cache', 'MISS');
  } else res.setHeader('X-Cache', 'HIT');
  ok(res, result.items, result.meta);
}));

router.get('/properties/:slug', h(async (req, res) => {
  const { rows } = await query(
    `SELECT p.*, u.full_name AS manager_name FROM properties p JOIN users u ON u.id = p.manager_id
      WHERE (p.slug = $1 OR p.id::text = $1) AND p.status = 'active'`,
    [req.params.slug],
  );
  const p = rows[0];
  if (!p) throw Errors.notFound('Property');
  const [images, rooms, plans] = await Promise.all([
    query('SELECT id, url, alt_text FROM property_images WHERE property_id = $1 ORDER BY sort_order', [p.id]),
    query('SELECT * FROM room_types WHERE property_id = $1 AND is_active ORDER BY base_price', [p.id]),
    query(`SELECT rp.* FROM rate_plans rp JOIN room_types rt ON rt.id = rp.room_type_id WHERE rt.property_id = $1 AND rp.is_active ORDER BY rp.discount_pct`, [p.id]),
  ]);
  ok(res, {
    id: p.id, slug: p.slug, name: p.name, description: p.description, propertyType: p.property_type,
    city: p.city, state: p.state, country: p.country, address: p.address, latitude: p.latitude, longitude: p.longitude,
    starRating: p.star_rating, guestRating: p.guest_rating, reviewCount: p.review_count, amenities: p.amenities,
    checkInTime: p.check_in_time.slice(0, 5), checkOutTime: p.check_out_time.slice(0, 5), timezone: p.timezone,
    cancellationPolicy: { freeCancelHours: p.free_cancel_hours, lateCancelFeePct: p.late_cancel_fee_pct },
    images: images.rows.map((i) => ({ id: i.id, url: i.url, alt: i.alt_text })),
    roomTypes: rooms.rows.map((r) => ({
      id: r.id, name: r.name, description: r.description, bedType: r.bed_type, sizeSqm: r.size_sqm,
      maxGuests: r.max_guests, baseOccupancy: r.base_occupancy, basePrice: r.base_price, extraGuestFee: r.extra_guest_fee,
      amenities: r.amenities, imageUrl: r.image_url,
      ratePlans: plans.rows.filter((x) => x.room_type_id === r.id).map((x) => ({
        id: x.id, name: x.name, description: x.description, isRefundable: x.is_refundable, discountPct: x.discount_pct,
        extraPerNight: x.extra_per_night, breakfastIncluded: x.breakfast_included, minNights: x.min_nights,
      })),
    })),
  });
}));

// Live availability + priced options for each room type and rate plan.
router.get('/properties/:id/availability', validate({
  query: z.object({ checkIn: isoDate, checkOut: isoDate, guests: z.coerce.number().int().min(1).max(20).default(2), rooms: z.coerce.number().int().min(1).max(5).default(1), promoCode: z.string().max(32).optional() }),
}), h(async (req, res) => {
  const { checkIn, checkOut, guests, rooms: units, promoCode } = req.query;
  const { rows: props } = await query(`SELECT * FROM properties WHERE id::text = $1 OR slug = $1`, [req.params.id]);
  const property = props[0];
  if (!property || property.status !== 'active') throw Errors.notFound('Property');
  const today = todayIn(property.timezone);
  if (checkIn < today) throw Errors.badRequest('Check-in date cannot be in the past');
  if (checkOut <= checkIn) throw Errors.badRequest('Check-out must be after check-in');
  if (nightsBetween(checkIn, checkOut) > 30) throw Errors.badRequest('Maximum stay is 30 nights');

  const [{ rows: roomTypes }, { rows: plans }, { rows: inv }] = await Promise.all([
    query('SELECT * FROM room_types WHERE property_id = $1 AND is_active ORDER BY base_price', [property.id]),
    query(`SELECT rp.* FROM rate_plans rp JOIN room_types rt ON rt.id = rp.room_type_id WHERE rt.property_id = $1 AND rp.is_active`, [property.id]),
    query(`SELECT i.* FROM room_inventory i JOIN room_types rt ON rt.id = i.room_type_id WHERE rt.property_id = $1 AND i.stay_date >= $2 AND i.stay_date < $3`, [property.id, checkIn, checkOut]),
  ]);
  // Missing rows = untouched nights → full capacity
  const rowsForAgg = [];
  for (const rt of roomTypes) {
    for (const d of eachNight(checkIn, checkOut)) {
      const r = inv.find((x) => x.room_type_id === rt.id && x.stay_date === d);
      rowsForAgg.push({ property_id: property.id, room_type_id: rt.id, stay_date: d, total_units: r ? r.total_units : rt.total_units, booked_units: r ? r.booked_units : 0, held_units: r ? r.held_units : 0, stop_sell: r ? r.stop_sell : false, max_guests: rt.max_guests });
    }
  }
  let agg = await pricingClient.aggregateAvailability({ check_in: checkIn, check_out: checkOut, guests, units, rows: rowsForAgg }, { requestId: req.id });
  const byRoom = new Map();
  if (agg && agg.properties[0]) for (const r of agg.properties[0].rooms) byRoom.set(r.room_type_id, r);
  else {
    agg = null;
    for (const rt of roomTypes) {
      const mine = rowsForAgg.filter((x) => x.room_type_id === rt.id);
      const min = Math.min(...mine.map((x) => (x.stop_sell ? 0 : x.total_units - x.booked_units - x.held_units)));
      byRoom.set(rt.id, { room_type_id: rt.id, min_available_units: Math.max(0, min), bookable: min >= units && rt.max_guests * units >= guests });
    }
  }

  const out = await Promise.all(roomTypes.map(async (rt) => {
    const a = byRoom.get(rt.id) || { min_available_units: 0, bookable: false };
    const fits = rt.max_guests * units >= guests;
    const options = a.bookable ? await Promise.all(plans.filter((p) => p.room_type_id === rt.id).map(async (plan) => {
      if (nightsBetween(checkIn, checkOut) < plan.min_nights) return { ratePlanId: plan.id, name: plan.name, available: false, reason: `Minimum ${plan.min_nights} nights` };
      const quote = await pricing.quoteStay({ property, roomType: rt, ratePlan: plan, checkIn, checkOut, guests, units, promoCode }, { requestId: req.id });
      return { ratePlanId: plan.id, name: plan.name, description: plan.description, isRefundable: plan.is_refundable, breakfastIncluded: plan.breakfast_included, available: true, total: quote.total, averageNightlyRate: quote.average_nightly_rate, discountTotal: quote.discount_total, taxLabel: quote.tax.label, pricingSource: quote.pricing_source, warnings: quote.warnings };
    })) : [];
    return {
      roomTypeId: rt.id, name: rt.name, maxGuests: rt.max_guests, availableUnits: a.min_available_units,
      bookable: a.bookable, reason: a.bookable ? null : (!fits ? `Fits up to ${rt.max_guests} guests per room` : 'Sold out for these dates'),
      lowAvailability: a.bookable && a.min_available_units <= 2, options,
    };
  }));
  ok(res, { propertyId: property.id, checkIn, checkOut, nights: nightsBetween(checkIn, checkOut), guests, rooms: units, aggregation: agg ? 'pricing-service' : 'local-fallback', roomTypes: out });
}));

module.exports = { router, runSearch };
