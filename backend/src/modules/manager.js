// Property manager portal: own properties only (admins may act on any property).
const express = require('express');
const { query, withTransaction } = require('../db/pool');
const { Errors } = require('../lib/errors');
const { ok, created, paginate, pageMeta } = require('../lib/response');
const validate = require('../lib/validate');
const h = require('../lib/asyncHandler');
const audit = require('../lib/audit');
const cache = require('../lib/cache');
const { authenticate, requireRole } = require('../middleware/auth');
const inventory = require('../services/inventory');
const booking = require('../services/booking');
const geocoder = require('../integrations/geocoder');
const provider = require('../integrations/inventoryProvider');
const { serializeReservation } = require('./bookings');
const { todayIn, addDays, nightsBetween } = require('../lib/dates');
const { z, isoDate, uuid, money, idParam, PROPERTY_TYPES } = require('./schemas');

const router = express.Router();
router.use(authenticate, requireRole('property_manager', 'admin'));

const scope = (user) => (user.role === 'admin' ? null : user.id);
const bust = () => Promise.all([cache.delPattern('search:*'), cache.delPattern('catalog:*')]);

async function ownProperty(user, propertyId, db = { query }) {
  const { rows } = await db.query('SELECT * FROM properties WHERE id = $1', [propertyId]);
  const p = rows[0];
  if (!p || (user.role !== 'admin' && p.manager_id !== user.id)) throw Errors.notFound('Property');
  return p;
}
async function ownRoomType(user, roomTypeId, db = { query }) {
  const { rows } = await db.query('SELECT rt.*, p.manager_id FROM room_types rt JOIN properties p ON p.id = rt.property_id WHERE rt.id = $1', [roomTypeId]);
  const rt = rows[0];
  if (!rt || (user.role !== 'admin' && rt.manager_id !== user.id)) throw Errors.notFound('Room type');
  return rt;
}

// ───────────── dashboard ─────────────
router.get('/dashboard', h(async (req, res) => {
  const m = scope(req.user);
  const today = todayIn();
  const [props, byStatus, revenue, monthly, arrivals, occupancy, recent] = await Promise.all([
    query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE status = 'active')::int AS active FROM properties WHERE ($1::uuid IS NULL OR manager_id = $1)`, [m]),
    query(`SELECT r.status, count(*)::int AS n FROM reservations r JOIN properties p ON p.id = r.property_id WHERE ($1::uuid IS NULL OR p.manager_id = $1) GROUP BY r.status`, [m]),
    query(`SELECT COALESCE(sum(r.total_amount) FILTER (WHERE r.status IN ('confirmed','checked_in','completed','no_show')), 0) AS revenue,
                  COALESCE(sum(c.fee_amount), 0) AS cancellation_fees,
                  COALESCE(avg(r.total_amount / NULLIF(r.nights * r.units, 0)) FILTER (WHERE r.status IN ('confirmed','checked_in','completed')), 0)::numeric(12,2) AS adr
             FROM reservations r JOIN properties p ON p.id = r.property_id LEFT JOIN cancellations c ON c.reservation_id = r.id AND c.status = 'approved'
            WHERE ($1::uuid IS NULL OR p.manager_id = $1)`, [m]),
    query(`SELECT to_char(date_trunc('month', r.check_in), 'Mon YY') AS month, date_trunc('month', r.check_in) AS m,
                  sum(r.total_amount) FILTER (WHERE r.status IN ('confirmed','checked_in','completed','no_show'))::numeric(12,2) AS revenue,
                  count(*) FILTER (WHERE r.status <> 'expired')::int AS bookings
             FROM reservations r JOIN properties p ON p.id = r.property_id
            WHERE ($1::uuid IS NULL OR p.manager_id = $1) AND r.check_in >= date_trunc('month', now()) - interval '5 months' AND r.check_in < date_trunc('month', now()) + interval '3 months'
            GROUP BY 1, 2 ORDER BY 2`, [m]),
    query(`SELECT r.id, r.reference, r.check_in, r.check_out, r.status, r.guests_count, p.name AS property_name, rt.name AS room_name,
                  (SELECT first_name || ' ' || last_name FROM guests g WHERE g.reservation_id = r.id AND g.is_primary) AS guest_name
             FROM reservations r JOIN properties p ON p.id = r.property_id JOIN room_types rt ON rt.id = r.room_type_id
            WHERE ($1::uuid IS NULL OR p.manager_id = $1) AND r.status IN ('confirmed','checked_in') AND r.check_in BETWEEN $2::date AND $2::date + 7
            ORDER BY r.check_in LIMIT 8`, [m, today]),
    query(`SELECT COALESCE(sum(i.booked_units), 0)::int AS booked, COALESCE(sum(i.total_units), 0)::int AS total
             FROM room_inventory i JOIN room_types rt ON rt.id = i.room_type_id JOIN properties p ON p.id = rt.property_id
            WHERE ($1::uuid IS NULL OR p.manager_id = $1) AND i.stay_date BETWEEN $2::date AND $2::date + 29`, [m, today]),
    query(`SELECT r.id, r.reference, r.status, r.total_amount, r.created_at, r.check_in, p.name AS property_name
             FROM reservations r JOIN properties p ON p.id = r.property_id
            WHERE ($1::uuid IS NULL OR p.manager_id = $1) AND r.status <> 'expired' ORDER BY r.created_at DESC LIMIT 6`, [m]),
  ]);
  const occ = occupancy.rows[0];
  ok(res, {
    properties: props.rows[0],
    reservationsByStatus: Object.fromEntries(byStatus.rows.map((r) => [r.status, r.n])),
    revenue: revenue.rows[0].revenue, cancellationFees: revenue.rows[0].cancellation_fees, adr: revenue.rows[0].adr,
    occupancyNext30Pct: occ.total ? ((occ.booked * 100) / occ.total).toFixed(1) : '0.0',
    monthly: monthly.rows.map((r) => ({ month: r.month, revenue: r.revenue || '0', bookings: r.bookings })),
    upcomingArrivals: arrivals.rows, recentReservations: recent.rows,
  });
}));

// ───────────── properties ─────────────
const propertyBody = z.object({
  name: z.string().trim().min(3).max(120), description: z.string().trim().max(4000).default(''),
  propertyType: z.enum(PROPERTY_TYPES), city: z.string().trim().min(2).max(80), state: z.string().trim().max(80).optional().nullable(),
  country: z.string().trim().min(2).max(80), address: z.string().trim().min(5).max(240),
  latitude: z.coerce.number().min(-90).max(90).optional().nullable(), longitude: z.coerce.number().min(-180).max(180).optional().nullable(),
  starRating: z.coerce.number().int().min(1).max(5).default(3), amenities: z.array(z.string().trim().min(1).max(40)).max(40).default([]),
  checkInTime: z.string().regex(/^\d{2}:\d{2}$/).default('14:00'), checkOutTime: z.string().regex(/^\d{2}:\d{2}$/).default('11:00'),
  freeCancelHours: z.coerce.number().int().min(0).max(720).default(48), lateCancelFeePct: z.coerce.number().min(0).max(100).default(50),
  status: z.enum(['active', 'inactive']).optional(),
});
const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

router.get('/properties', h(async (req, res) => {
  const { rows } = await query(
    `SELECT p.*, (SELECT url FROM property_images WHERE property_id = p.id ORDER BY sort_order LIMIT 1) AS cover_image,
            (SELECT count(*)::int FROM room_types WHERE property_id = p.id) AS room_type_count,
            (SELECT COALESCE(sum(total_units),0)::int FROM room_types WHERE property_id = p.id AND is_active) AS total_units,
            (SELECT count(*)::int FROM reservations WHERE property_id = p.id AND status IN ('confirmed','checked_in') AND check_out >= CURRENT_DATE) AS upcoming
       FROM properties p WHERE ($1::uuid IS NULL OR p.manager_id = $1) ORDER BY p.name`, [scope(req.user)]);
  ok(res, rows);
}));

router.post('/properties', validate({ body: propertyBody }), h(async (req, res) => {
  const b = req.body;
  const geo = b.latitude == null ? geocoder.geocode(b.city) : null;
  const slugBase = slugify(`${b.name}-${b.city}`);
  const { rows: clash } = await query('SELECT count(*)::int AS n FROM properties WHERE slug LIKE $1', [`${slugBase}%`]);
  const slug = clash[0].n ? `${slugBase}-${clash[0].n + 1}` : slugBase;
  const { rows } = await query(
    `INSERT INTO properties (manager_id, name, slug, description, property_type, city, state, country, address, latitude, longitude, star_rating, amenities,
        check_in_time, check_out_time, free_cancel_hours, late_cancel_fee_pct, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [req.user.id, b.name, slug, b.description, b.propertyType, b.city, b.state || null, b.country, b.address,
      b.latitude ?? (geo && geo.latitude), b.longitude ?? (geo && geo.longitude), b.starRating, b.amenities,
      b.checkInTime, b.checkOutTime, b.freeCancelHours, b.lateCancelFeePct, b.status || 'active'],
  );
  await audit({ query }, { actorId: req.user.id, action: 'property.created', entityType: 'property', entityId: rows[0].id, requestId: req.id });
  await bust();
  created(res, rows[0]);
}));

router.get('/properties/:id', validate({ params: idParam }), h(async (req, res) => {
  const p = await ownProperty(req.user, req.params.id);
  const [images, rooms, plans, seasons] = await Promise.all([
    query('SELECT * FROM property_images WHERE property_id = $1 ORDER BY sort_order', [p.id]),
    query('SELECT * FROM room_types WHERE property_id = $1 ORDER BY base_price', [p.id]),
    query('SELECT rp.* FROM rate_plans rp JOIN room_types rt ON rt.id = rp.room_type_id WHERE rt.property_id = $1 ORDER BY rp.created_at', [p.id]),
    query('SELECT s.* FROM seasonal_rates s JOIN room_types rt ON rt.id = s.room_type_id WHERE rt.property_id = $1 ORDER BY s.start_date', [p.id]),
  ]);
  ok(res, { ...p, images: images.rows, roomTypes: rooms.rows.map((r) => ({ ...r, ratePlans: plans.rows.filter((x) => x.room_type_id === r.id), seasonalRates: seasons.rows.filter((x) => x.room_type_id === r.id) })) });
}));

router.patch('/properties/:id', validate({ params: idParam, body: propertyBody.partial() }), h(async (req, res) => {
  await ownProperty(req.user, req.params.id);
  const map = { name: 'name', description: 'description', propertyType: 'property_type', city: 'city', state: 'state', country: 'country', address: 'address', latitude: 'latitude', longitude: 'longitude', starRating: 'star_rating', amenities: 'amenities', checkInTime: 'check_in_time', checkOutTime: 'check_out_time', freeCancelHours: 'free_cancel_hours', lateCancelFeePct: 'late_cancel_fee_pct', status: 'status' };
  const sets = []; const vals = [req.params.id];
  for (const [k, col] of Object.entries(map)) if (req.body[k] !== undefined) { vals.push(req.body[k]); sets.push(`${col} = $${vals.length}`); }
  if (!sets.length) throw Errors.badRequest('Nothing to update');
  const { rows } = await query(`UPDATE properties SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, vals);
  await audit({ query }, { actorId: req.user.id, action: 'property.updated', entityType: 'property', entityId: req.params.id, metadata: { fields: Object.keys(req.body) }, requestId: req.id });
  await bust();
  ok(res, rows[0]);
}));

router.post('/properties/:id/images', validate({ params: idParam, body: z.object({ url: z.string().url().max(500), altText: z.string().max(140).default('') }) }), h(async (req, res) => {
  await ownProperty(req.user, req.params.id);
  const { rows } = await query(`INSERT INTO property_images (property_id, url, alt_text, sort_order) VALUES ($1,$2,$3,(SELECT COALESCE(max(sort_order)+1,0) FROM property_images WHERE property_id = $1)) RETURNING *`, [req.params.id, req.body.url, req.body.altText]);
  await bust();
  created(res, rows[0]);
}));
router.delete('/properties/:id/images/:imageId', validate({ params: z.object({ id: uuid, imageId: uuid }) }), h(async (req, res) => {
  await ownProperty(req.user, req.params.id);
  await query('DELETE FROM property_images WHERE id = $1 AND property_id = $2', [req.params.imageId, req.params.id]);
  await bust();
  ok(res, { deleted: true });
}));

// ───────────── room types ─────────────
const roomBody = z.object({
  name: z.string().trim().min(2).max(80), description: z.string().trim().max(1000).default(''), bedType: z.string().trim().max(40).default('King'),
  sizeSqm: z.coerce.number().int().min(5).max(2000).optional().nullable(), baseOccupancy: z.coerce.number().int().min(1).max(10).default(2),
  maxGuests: z.coerce.number().int().min(1).max(12), basePrice: money, extraGuestFee: money.default('0'),
  totalUnits: z.coerce.number().int().min(0).max(500), amenities: z.array(z.string().max(40)).max(30).default([]),
  imageUrl: z.string().url().max(500).optional().nullable(), isActive: z.boolean().optional(),
});

router.post('/properties/:id/room-types', validate({ params: idParam, body: roomBody.refine((b) => b.maxGuests >= b.baseOccupancy, { message: 'Max guests must be ≥ base occupancy', path: ['maxGuests'] }) }), h(async (req, res) => {
  await ownProperty(req.user, req.params.id);
  const b = req.body;
  const rt = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO room_types (property_id, name, description, bed_type, size_sqm, base_occupancy, max_guests, base_price, extra_guest_fee, total_units, amenities, image_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [req.params.id, b.name, b.description, b.bedType, b.sizeSqm || null, b.baseOccupancy, b.maxGuests, b.basePrice, b.extraGuestFee, b.totalUnits, b.amenities, b.imageUrl || null]);
    await db.query(`INSERT INTO rate_plans (room_type_id, name, description, is_refundable) VALUES ($1, 'Flexible', 'Free cancellation per property policy', TRUE)`, [rows[0].id]);
    await audit(db, { actorId: req.user.id, action: 'room_type.created', entityType: 'room_type', entityId: rows[0].id, requestId: req.id });
    return rows[0];
  });
  await bust();
  created(res, rt);
}));

router.patch('/room-types/:id', validate({ params: idParam, body: roomBody.partial() }), h(async (req, res) => {
  const rt = await ownRoomType(req.user, req.params.id);
  const b = req.body;
  const updated = await withTransaction(async (db) => {
    if (b.totalUnits !== undefined && b.totalUnits !== rt.total_units) {
      // Lock future nights; refuse to shrink capacity below already-committed units.
      const { rows: conflicts } = await db.query(
        `SELECT stay_date, booked_units + held_units AS committed FROM room_inventory
          WHERE room_type_id = $1 AND stay_date >= CURRENT_DATE AND booked_units + held_units > $2 ORDER BY stay_date FOR UPDATE`, [rt.id, b.totalUnits]);
      if (conflicts.length) throw Errors.conflict('CAPACITY_CONFLICT', `Cannot reduce to ${b.totalUnits} units: ${conflicts.length} future night(s) already have more rooms committed`, { nights: conflicts.slice(0, 10) });
      await db.query(`UPDATE room_inventory SET total_units = $2, updated_at = now() WHERE room_type_id = $1 AND stay_date >= CURRENT_DATE`, [rt.id, b.totalUnits]);
    }
    const map = { name: 'name', description: 'description', bedType: 'bed_type', sizeSqm: 'size_sqm', baseOccupancy: 'base_occupancy', maxGuests: 'max_guests', basePrice: 'base_price', extraGuestFee: 'extra_guest_fee', totalUnits: 'total_units', amenities: 'amenities', imageUrl: 'image_url', isActive: 'is_active' };
    const sets = []; const vals = [rt.id];
    for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { vals.push(b[k]); sets.push(`${col} = $${vals.length}`); }
    if (!sets.length) throw Errors.badRequest('Nothing to update');
    const { rows } = await db.query(`UPDATE room_types SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, vals);
    await audit(db, { actorId: req.user.id, action: 'room_type.updated', entityType: 'room_type', entityId: rt.id, metadata: { fields: Object.keys(b) }, requestId: req.id });
    return rows[0];
  });
  await bust();
  ok(res, updated);
}));

// ───────────── rate plans & seasonal rates ─────────────
const planBody = z.object({
  name: z.string().trim().min(2).max(60), description: z.string().max(300).default(''), isRefundable: z.boolean().default(true),
  discountPct: z.coerce.number().min(0).max(90).default(0), extraPerNight: money.default('0'), breakfastIncluded: z.boolean().default(false),
  minNights: z.coerce.number().int().min(1).max(30).default(1), isActive: z.boolean().optional(),
});
router.post('/room-types/:id/rate-plans', validate({ params: idParam, body: planBody }), h(async (req, res) => {
  const rt = await ownRoomType(req.user, req.params.id);
  const b = req.body;
  const { rows } = await query(
    `INSERT INTO rate_plans (room_type_id, name, description, is_refundable, discount_pct, extra_per_night, breakfast_included, min_nights)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [rt.id, b.name, b.description, b.isRefundable, b.discountPct, b.extraPerNight, b.breakfastIncluded, b.minNights]);
  await audit({ query }, { actorId: req.user.id, action: 'rate_plan.created', entityType: 'rate_plan', entityId: rows[0].id, requestId: req.id });
  created(res, rows[0]);
}));
router.patch('/rate-plans/:id', validate({ params: idParam, body: planBody.partial() }), h(async (req, res) => {
  const { rows: rp } = await query('SELECT room_type_id FROM rate_plans WHERE id = $1', [req.params.id]);
  if (!rp[0]) throw Errors.notFound('Rate plan');
  await ownRoomType(req.user, rp[0].room_type_id);
  const map = { name: 'name', description: 'description', isRefundable: 'is_refundable', discountPct: 'discount_pct', extraPerNight: 'extra_per_night', breakfastIncluded: 'breakfast_included', minNights: 'min_nights', isActive: 'is_active' };
  const sets = []; const vals = [req.params.id];
  for (const [k, col] of Object.entries(map)) if (req.body[k] !== undefined) { vals.push(req.body[k]); sets.push(`${col} = $${vals.length}`); }
  if (!sets.length) throw Errors.badRequest('Nothing to update');
  const { rows } = await query(`UPDATE rate_plans SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals);
  await audit({ query }, { actorId: req.user.id, action: 'rate_plan.updated', entityType: 'rate_plan', entityId: req.params.id, metadata: req.body, requestId: req.id });
  ok(res, rows[0]);
}));

router.post('/room-types/:id/seasonal-rates', validate({ params: idParam, body: z.object({ name: z.string().trim().min(2).max(60), startDate: isoDate, endDate: isoDate, multiplier: z.coerce.number().gt(0).max(5) }).refine((b) => b.endDate >= b.startDate, { message: 'End date must be on/after start date', path: ['endDate'] }) }), h(async (req, res) => {
  const rt = await ownRoomType(req.user, req.params.id);
  const { rows } = await query('INSERT INTO seasonal_rates (room_type_id, name, start_date, end_date, multiplier) VALUES ($1,$2,$3,$4,$5) RETURNING *', [rt.id, req.body.name, req.body.startDate, req.body.endDate, req.body.multiplier]);
  await audit({ query }, { actorId: req.user.id, action: 'seasonal_rate.created', entityType: 'room_type', entityId: rt.id, metadata: req.body, requestId: req.id });
  await bust();
  created(res, rows[0]);
}));
router.delete('/seasonal-rates/:id', validate({ params: idParam }), h(async (req, res) => {
  const { rows } = await query('SELECT room_type_id FROM seasonal_rates WHERE id = $1', [req.params.id]);
  if (!rows[0]) throw Errors.notFound('Seasonal rate');
  await ownRoomType(req.user, rows[0].room_type_id);
  await query('DELETE FROM seasonal_rates WHERE id = $1', [req.params.id]);
  await bust();
  ok(res, { deleted: true });
}));

// ───────────── inventory calendar ─────────────
router.get('/room-types/:id/inventory', validate({ params: idParam, query: z.object({ from: isoDate.optional(), days: z.coerce.number().int().min(1).max(90).default(30) }) }), h(async (req, res) => {
  const rt = await ownRoomType(req.user, req.params.id);
  const from = req.query.from || todayIn();
  const to = addDays(from, req.query.days);
  await inventory.ensureRows({ query }, rt.id, from, to);
  const { rows } = await query(
    `SELECT i.stay_date, i.total_units, i.booked_units, i.held_units, i.stop_sell, i.price_override,
            (i.total_units - i.booked_units - i.held_units) AS available,
            COALESCE(i.price_override, rt.base_price * COALESCE((SELECT max(multiplier) FROM seasonal_rates s WHERE s.room_type_id = rt.id AND i.stay_date BETWEEN s.start_date AND s.end_date), 1))::numeric(12,2) AS nightly_rate
       FROM room_inventory i JOIN room_types rt ON rt.id = i.room_type_id
      WHERE i.room_type_id = $1 AND i.stay_date >= $2 AND i.stay_date < $3 ORDER BY i.stay_date`, [rt.id, from, to]);
  ok(res, { roomType: { id: rt.id, name: rt.name, totalUnits: rt.total_units, basePrice: rt.base_price }, from, to, nights: rows });
}));

router.put('/room-types/:id/inventory', validate({ params: idParam, body: z.object({
  from: isoDate, to: isoDate, totalUnits: z.coerce.number().int().min(0).max(500).optional(), stopSell: z.boolean().optional(),
  priceOverride: money.nullable().optional(),
}).refine((b) => b.to >= b.from, { message: '"to" must be on/after "from"', path: ['to'] }).refine((b) => b.totalUnits !== undefined || b.stopSell !== undefined || b.priceOverride !== undefined, 'Provide at least one change') }), h(async (req, res) => {
  const rt = await ownRoomType(req.user, req.params.id);
  const { from, to, totalUnits, stopSell, priceOverride } = req.body;
  if (nightsBetween(from, to) > 365) throw Errors.badRequest('Range too large (max 365 nights)');
  const end = addDays(to, 1);
  const out = await withTransaction(async (db) => {
    const nights = await inventory.lockNights(db, rt.id, from, end);
    if (totalUnits !== undefined) {
      const bad = nights.filter((n) => n.booked_units + n.held_units > totalUnits);
      if (bad.length) throw Errors.conflict('CAPACITY_CONFLICT', `${bad.length} night(s) already have more than ${totalUnits} room(s) booked or held`, { nights: bad.map((n) => ({ date: n.stay_date, committed: n.booked_units + n.held_units })) });
    }
    const { rowCount } = await db.query(
      `UPDATE room_inventory SET total_units = COALESCE($4, total_units), stop_sell = COALESCE($5, stop_sell),
              price_override = CASE WHEN $7 THEN $6::numeric ELSE price_override END, updated_at = now()
        WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3`,
      [rt.id, from, end, totalUnits ?? null, stopSell ?? null, priceOverride ?? null, priceOverride !== undefined]);
    await audit(db, { actorId: req.user.id, action: 'inventory.updated', entityType: 'room_type', entityId: rt.id, metadata: req.body, requestId: req.id });
    return { updatedNights: rowCount };
  });
  await bust();
  ok(res, out);
}));

// Pull allotment/stop-sell updates from the (mock) channel manager. Outage-safe: local inventory stays authoritative.
router.post('/properties/:id/sync-inventory', validate({ params: idParam }), h(async (req, res) => {
  const p = await ownProperty(req.user, req.params.id);
  const { rows: rts } = await query('SELECT id FROM room_types WHERE property_id = $1 AND is_active', [p.id]);
  const from = todayIn(p.timezone);
  let feed;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try { feed = await provider.fetchAllotments({ roomTypeIds: rts.map((r) => r.id), from }); break; } catch (err) {
      if (attempt === 2) {
        await query(`INSERT INTO job_runs (job_name, status, details) VALUES ('inventory_sync','failed',$1)`, [{ propertyId: p.id, error: err.message, code: err.code }]);
        await audit({ query }, { actorId: req.user.id, action: 'inventory.sync_failed', entityType: 'property', entityId: p.id, metadata: { error: err.message }, requestId: req.id });
        throw Errors.unavailable('PROVIDER_UNAVAILABLE', 'The inventory provider is not responding. Your existing availability is unchanged — please retry shortly.');
      }
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  let applied = 0;
  await withTransaction(async (db) => {
    for (const u of feed.updates) {
      await inventory.ensureRows(db, u.roomTypeId, u.date, addDays(u.date, 1));
      const r = await db.query(`UPDATE room_inventory SET stop_sell = $3, updated_at = now() WHERE room_type_id = $1 AND stay_date = $2 AND stop_sell <> $3`, [u.roomTypeId, u.date, u.stopSell]);
      applied += r.rowCount;
    }
    await db.query(`INSERT INTO job_runs (job_name, status, details) VALUES ('inventory_sync','succeeded',$1)`, [{ propertyId: p.id, updates: feed.updates.length, applied }]);
  });
  await bust();
  ok(res, { provider: feed.provider, fetchedAt: feed.fetchedAt, updatesReceived: feed.updates.length, nightsChanged: applied });
}));

// ───────────── reservations ─────────────
router.get('/reservations', validate({ query: z.object({ propertyId: uuid.optional(), status: z.string().optional(), q: z.string().max(80).optional(), from: isoDate.optional(), to: isoDate.optional(), page: z.coerce.number().optional(), pageSize: z.coerce.number().optional() }) }), h(async (req, res) => {
  const p = paginate(req.query);
  const { rows } = await query(
    `SELECT r.id, r.reference, r.status, r.check_in, r.check_out, r.nights, r.guests_count, r.units, r.total_amount, r.created_at,
            p.name AS property_name, rt.name AS room_name,
            (SELECT first_name || ' ' || last_name FROM guests g WHERE g.reservation_id = r.id AND g.is_primary) AS guest_name,
            count(*) OVER()::int AS total_count
       FROM reservations r JOIN properties p ON p.id = r.property_id JOIN room_types rt ON rt.id = r.room_type_id
      WHERE ($1::uuid IS NULL OR p.manager_id = $1) AND ($2::uuid IS NULL OR p.id = $2) AND ($3::text IS NULL OR r.status::text = $3)
        AND ($4::text IS NULL OR r.reference ILIKE $4 OR EXISTS (SELECT 1 FROM guests g WHERE g.reservation_id = r.id AND (g.first_name || ' ' || g.last_name) ILIKE $4))
        AND ($5::date IS NULL OR r.check_out >= $5) AND ($6::date IS NULL OR r.check_in <= $6)
        AND r.status <> 'expired'
      ORDER BY r.check_in DESC LIMIT $7 OFFSET $8`,
    [scope(req.user), req.query.propertyId || null, req.query.status || null, req.query.q ? `%${req.query.q}%` : null, req.query.from || null, req.query.to || null, p.limit, p.offset]);
  ok(res, rows.map(({ total_count, ...r }) => r), pageMeta(p, rows[0] ? rows[0].total_count : 0));
}));

router.get('/reservations/:id', validate({ params: idParam }), h(async (req, res) => {
  const r = await booking.loadReservationFor(req.user, req.params.id);
  ok(res, { ...(await serializeReservation(r, req.user)), allowedTransitions: booking.RESERVATION_TRANSITIONS[r.status] || [] });
}));

router.patch('/reservations/:id/status', validate({ params: idParam, body: z.object({ status: z.enum(['checked_in', 'completed', 'no_show']) }) }), h(async (req, res) => {
  ok(res, await booking.updateReservationStatus(req.user, req.params.id, req.body.status, req.id));
}));

module.exports = router;
