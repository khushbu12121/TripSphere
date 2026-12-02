// Synthetic seed data: 4 roles, 10 properties across 8 destinations, rooms, rate plans,
// seasonal rates, 240 days of inventory and ~50 reservations in consistent states.
// All people, emails and payments are fictional. Run: npm run seed  (idempotent: wipes app data first)
const bcrypt = require('bcryptjs');
const { pool, withTransaction } = require('./pool');
const migrate = require('./migrate');
const local = require('../integrations/localPricing');
const { addDays, todayIn, eachNight, localToUtc } = require('../lib/dates');
const bookingReference = require('../lib/reference');
const { taxFor } = require('../services/pricing');

const PASSWORD = 'Password@123';
const img = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1400&q=80`;

const USERS = [
  ['admin@tripsphere.dev', 'Aarav Mehta', 'admin', '+91 98100 11001'],
  ['manager@tripsphere.dev', 'Priya Nair', 'property_manager', '+91 98100 11002'],
  ['manager2@tripsphere.dev', 'Rohan Kapoor', 'property_manager', '+91 98100 11003'],
  ['support@tripsphere.dev', 'Neha Sharma', 'support_agent', '+91 98100 11004'],
  ['traveler@tripsphere.dev', 'Ananya Iyer', 'traveler', '+91 98100 11005'],
  ['traveler2@tripsphere.dev', 'Kabir Singh', 'traveler', '+91 98100 11006'],
  ['meera.joshi@example.com', 'Meera Joshi', 'traveler', null],
  ['arjun.rao@example.com', 'Arjun Rao', 'traveler', null],
  ['sara.thomas@example.com', 'Sara Thomas', 'traveler', null],
  ['vikram.desai@example.com', 'Vikram Desai', 'traveler', null],
];

const ROOM_IMG = ['photo-1611892440504-42a792e24d32', 'photo-1582719478250-c89cae4dc85b', 'photo-1590490360182-c33d57733427', 'photo-1618773928121-c32242e63f39', 'photo-1631049307264-da0ec9d70304', 'photo-1578683010236-d716f9a3f461'];

// [name, type, city, state, country, address, lat, lng, stars, rating, reviews, manager, amenities, images, description, rooms]
const PROPERTIES = [
  { name: 'Azure Sands Beach Resort', type: 'resort', city: 'Goa', state: 'Goa', country: 'India', address: 'Candolim Beach Road, Candolim, North Goa 403515', lat: 15.5180, lng: 73.7623, stars: 5, rating: 4.7, reviews: 1284, mgr: 1,
    amenities: ['pool', 'spa', 'beachfront', 'wifi', 'restaurant', 'bar', 'gym', 'airport-shuttle', 'parking'],
    images: ['photo-1566073771259-6a8506099945', 'photo-1520250497591-112f2f40a3f4', 'photo-1512343879784-a960bf40e7f2', 'photo-1582719478250-c89cae4dc85b'],
    description: 'A sun-washed beachfront resort steps from Candolim\'s golden sand. Lagoon-style pools, an Ayurvedic spa and sunset dining at the shack-style Tide Bar make it a favourite for families and couples alike. Rooms open onto palm-fringed gardens or the Arabian Sea.',
    rooms: [['Garden View Deluxe', 'King', 32, 2, 3, '6200', '900', 8], ['Sea View Premier', 'King', 38, 2, 3, '8900', '1100', 6], ['Beach Villa with Plunge Pool', 'King', 70, 2, 4, '16500', '1500', 2]] },
  { name: 'Casa Palmeira Boutique Stay', type: 'boutique', city: 'Goa', state: 'Goa', country: 'India', address: 'Fontainhas Latin Quarter, Panaji, Goa 403001', lat: 15.4989, lng: 73.8278, stars: 4, rating: 4.5, reviews: 412, mgr: 2,
    amenities: ['pool', 'wifi', 'breakfast', 'heritage', 'bicycle-rental'],
    images: ['photo-1584132967334-10e028bd69f7', 'photo-1578683010236-d716f9a3f461', 'photo-1445019980597-93fa8acb246c', 'photo-1590490360182-c33d57733427'],
    description: 'A restored 1920s Indo-Portuguese mansion in the colourful lanes of Fontainhas. Twelve individually styled rooms, azulejo-tiled courtyards and a tiny courtyard pool — walking distance to Panaji\'s cafés and galleries.',
    rooms: [['Courtyard Room', 'Queen', 24, 2, 2, '4200', '700', 6], ['Heritage Suite', 'King', 40, 2, 3, '6900', '900', 3]] },
  { name: 'The Pink City Palace Hotel', type: 'heritage', city: 'Jaipur', state: 'Rajasthan', country: 'India', address: 'Jacob Road, Civil Lines, Jaipur, Rajasthan 302006', lat: 26.9196, lng: 75.7878, stars: 5, rating: 4.8, reviews: 2210, mgr: 1,
    amenities: ['pool', 'spa', 'wifi', 'restaurant', 'heritage', 'gym', 'parking', 'airport-shuttle'],
    images: ['photo-1477587458883-47145ed94245', 'photo-1542314831-068cd1dbfeeb', 'photo-1618773928121-c32242e63f39', 'photo-1564501049412-61c2a3083791'],
    description: 'A former royal guest house set in eight acres of Mughal gardens. Hand-painted frescoes, a marble pool, nightly Rajasthani folk performances and suites once reserved for visiting dignitaries.',
    rooms: [['Palace Room', 'King', 36, 2, 3, '9500', '1200', 10], ['Maharaja Suite', 'King', 65, 2, 4, '18500', '1500', 3], ['Presidential Suite', 'King', 120, 2, 4, '42000', '2500', 1]] },
  { name: 'Backwater Bliss Retreat', type: 'resort', city: 'Alleppey', state: 'Kerala', country: 'India', address: 'Punnamada Lake, Alappuzha, Kerala 688006', lat: 9.5146, lng: 76.3418, stars: 4, rating: 4.6, reviews: 865, mgr: 1,
    amenities: ['pool', 'spa', 'wifi', 'restaurant', 'lake-view', 'yoga', 'breakfast'],
    images: ['photo-1602216056096-3b40cc0c9944', 'photo-1540541338287-41700207dee6', 'photo-1611892440504-42a792e24d32', 'photo-1571896349842-33c89424de2d'],
    description: 'Lakeside cottages on the edge of Punnamada Lake with private sit-outs over the water. Morning yoga, Ayurveda treatments and sunset canoe rides through the backwaters are all on site.',
    rooms: [['Lake View Cottage', 'King', 34, 2, 3, '7400', '900', 8], ['Pool Villa', 'King', 55, 2, 4, '12800', '1200', 4]] },
  { name: 'Pine Crest Mountain Lodge', type: 'lodge', city: 'Manali', state: 'Himachal Pradesh', country: 'India', address: 'Old Manali Road, Manali, Himachal Pradesh 175131', lat: 32.2582, lng: 77.1814, stars: 3, rating: 4.4, reviews: 538, mgr: 2,
    amenities: ['wifi', 'restaurant', 'mountain-view', 'fireplace', 'parking', 'pet-friendly'],
    images: ['photo-1626621341517-bbf3d9990a23', 'photo-1445019980597-93fa8acb246c', 'photo-1631049307264-da0ec9d70304', 'photo-1578683010236-d716f9a3f461'],
    description: 'A timber-and-stone lodge among deodar forests with views of the Dhauladhar range. Wood-fired fireplaces, Himachali home cooking and easy access to Old Manali\'s cafés and trailheads.',
    rooms: [['Valley View Room', 'Queen', 26, 2, 3, '3600', '600', 10], ['Family Loft', 'King + 2 Singles', 45, 3, 5, '5900', '700', 4]] },
  { name: 'Marine Drive Grand', type: 'hotel', city: 'Mumbai', state: 'Maharashtra', country: 'India', address: '135 Netaji Subhash Chandra Bose Road, Marine Drive, Mumbai 400020', lat: 18.9432, lng: 72.8236, stars: 5, rating: 4.3, reviews: 3120, mgr: 1,
    amenities: ['pool', 'spa', 'wifi', 'restaurant', 'bar', 'gym', 'sea-view', 'business-center', 'parking'],
    images: ['photo-1551882547-ff40c63fe5fa', 'photo-1564501049412-61c2a3083791', 'photo-1590490360182-c33d57733427', 'photo-1618773928121-c32242e63f39'],
    description: 'An art-deco landmark overlooking the Queen\'s Necklace. Rooftop pool, a celebrated coastal-Indian restaurant and quick access to Nariman Point and Colaba.',
    rooms: [['City View King', 'King', 30, 2, 2, '10500', '1500', 14], ['Bay View Executive', 'King', 42, 2, 3, '14800', '1800', 8]] },
  { name: 'Harbour Business Suites', type: 'apartment', city: 'Mumbai', state: 'Maharashtra', country: 'India', address: 'G Block, Bandra Kurla Complex, Mumbai 400051', lat: 19.0660, lng: 72.8656, stars: 4, rating: 4.1, reviews: 690, mgr: 2,
    amenities: ['wifi', 'kitchen', 'gym', 'business-center', 'parking', 'laundry'],
    images: ['photo-1502672260266-1c1ef2d93688', 'photo-1551882547-ff40c63fe5fa', 'photo-1582719478250-c89cae4dc85b', 'photo-1611892440504-42a792e24d32'],
    description: 'Serviced studios and one-bedroom apartments in BKC for longer business stays — full kitchens, workspaces, weekly housekeeping and a 24-hour gym.',
    rooms: [['Studio Apartment', 'Queen', 35, 2, 2, '5200', '700', 12], ['One-Bedroom Suite', 'King', 58, 2, 4, '7900', '900', 6]] },
  { name: 'Skyline Marina Hotel', type: 'hotel', city: 'Dubai', state: 'Dubai', country: 'United Arab Emirates', address: 'Al Marsa Street, Dubai Marina, Dubai', lat: 25.0805, lng: 55.1403, stars: 5, rating: 4.6, reviews: 1890, mgr: 1,
    amenities: ['pool', 'spa', 'wifi', 'restaurant', 'bar', 'gym', 'sea-view', 'beach-access'],
    images: ['photo-1512453979798-5ea266f8880c', 'photo-1571896349842-33c89424de2d', 'photo-1631049307264-da0ec9d70304', 'photo-1582719478250-c89cae4dc85b'],
    description: 'Floor-to-ceiling marina views, an infinity pool on the 42nd floor and a private beach club shuttle. Minutes from JBR Walk and the Dubai Tram.',
    rooms: [['Deluxe Marina View', 'King', 40, 2, 3, '15500', '2000', 12], ['Skyline Suite', 'King', 75, 2, 4, '28500', '2500', 4]] },
  { name: 'Ubud Jungle Villas', type: 'villa', city: 'Bali', state: 'Ubud', country: 'Indonesia', address: 'Jalan Raya Sayan, Ubud, Gianyar, Bali 80571', lat: -8.5069, lng: 115.2441, stars: 5, rating: 4.9, reviews: 742, mgr: 2,
    amenities: ['pool', 'spa', 'wifi', 'breakfast', 'yoga', 'airport-shuttle', 'jungle-view'],
    images: ['photo-1540541338287-41700207dee6', 'photo-1537996194471-e657df975ab4', 'photo-1584132967334-10e028bd69f7', 'photo-1578683010236-d716f9a3f461'],
    description: 'Private pool villas cantilevered over the Ayung River gorge. Floating breakfasts, a Balinese healing spa and daily yoga in an open-air bamboo shala.',
    rooms: [['One-Bedroom Pool Villa', 'King', 90, 2, 3, '18900', '2000', 5], ['Two-Bedroom Family Villa', '2 Kings', 160, 4, 6, '32000', '2500', 2]] },
  { name: 'Le Petit Montmartre', type: 'boutique', city: 'Paris', state: 'Île-de-France', country: 'France', address: '18 Rue Lepic, 75018 Paris', lat: 48.8849, lng: 2.3337, stars: 4, rating: 4.4, reviews: 980, mgr: 2,
    amenities: ['wifi', 'breakfast', 'bar', 'city-view', 'concierge'],
    images: ['photo-1502602898657-3e91760cbb34', 'photo-1499856871958-5b9627545d1a', 'photo-1590490360182-c33d57733427', 'photo-1618773928121-c32242e63f39'],
    description: 'A twenty-room boutique hotel on the slopes of Montmartre, a short climb from Sacré-Cœur. Parisian bistro breakfast, a cosy cocktail bar and balconies over Rue Lepic.',
    rooms: [['Classic Double', 'Queen', 16, 2, 2, '13500', '2000', 10], ['Balcony Junior Suite', 'King', 28, 2, 3, '21000', '2500', 4]] },
];

// Deterministic PRNG so seeds are reproducible
let s = 1234567;
const rand = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const pick = (a) => a[Math.floor(rand() * a.length)];

async function seed({ ifEmpty = false } = {}) {
  if (ifEmpty) {
    await migrate();
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
    if (rows[0].n > 0) { console.log('Database already has data — seed skipped (run without --if-empty to reset).'); return; }
  }
  await migrate({ reset: true });
  const today = todayIn('Asia/Kolkata');
  const hash = await bcrypt.hash(PASSWORD, 10);

  await withTransaction(async (db) => {
    const users = [];
    for (const [email, name, role, phone] of USERS) {
      const { rows } = await db.query('INSERT INTO users (email, password_hash, full_name, role, phone) VALUES ($1,$2,$3,$4,$5) RETURNING id, role, email, full_name', [email, hash, name, role, phone]);
      users.push(rows[0]);
    }
    const travelers = users.filter((u) => u.role === 'traveler');
    const support = users.find((u) => u.role === 'support_agent');
    const managers = [users[1], users[2]];

    const roomTypes = [];
    for (const p of PROPERTIES) {
      const slug = `${p.name}-${p.city}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
      const { rows: [prop] } = await db.query(
        `INSERT INTO properties (manager_id, name, slug, description, property_type, city, state, country, address, latitude, longitude, star_rating, guest_rating, review_count, amenities, timezone, free_cancel_hours, late_cancel_fee_pct)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
        [managers[p.mgr - 1].id, p.name, slug, p.description, p.type, p.city, p.state, p.country, p.address, p.lat, p.lng, p.stars, p.rating, p.reviews, p.amenities,
          p.country === 'India' ? 'Asia/Kolkata' : p.country === 'France' ? 'Europe/Paris' : p.country === 'Indonesia' ? 'Asia/Makassar' : 'Asia/Dubai',
          p.type === 'apartment' ? 24 : 48, p.type === 'villa' ? 100 : 50],
      );
      for (const [i, id] of p.images.entries()) await db.query('INSERT INTO property_images (property_id, url, alt_text, sort_order) VALUES ($1,$2,$3,$4)', [prop.id, img(id), `${p.name} photo ${i + 1}`, i]);
      for (const [ri, [name, bed, size, baseOcc, maxG, price, extra, units]] of p.rooms.entries()) {
        const amen = ['wifi', 'air-conditioning', 'tv', 'minibar', ...(size > 40 ? ['bathtub', 'lounge-area'] : []), ...(name.includes('Pool') ? ['private-pool'] : [])];
        const { rows: [rt] } = await db.query(
          `INSERT INTO room_types (property_id, name, description, bed_type, size_sqm, base_occupancy, max_guests, base_price, extra_guest_fee, total_units, amenities, image_url)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [prop.id, name, `${size} m² ${name.toLowerCase()} with ${bed.toLowerCase()} bed${maxG > 2 ? `, sleeps up to ${maxG}` : ''}.`, bed, size, baseOcc, maxG, price, extra, units, amen, img(ROOM_IMG[(ri + PROPERTIES.indexOf(p)) % ROOM_IMG.length])],
        );
        const plans = [];
        const add = async (n, d, refundable, disc, extraN, bf, minN) => {
          const { rows: [rp] } = await db.query(`INSERT INTO rate_plans (room_type_id, name, description, is_refundable, discount_pct, extra_per_night, breakfast_included, min_nights) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [rt.id, n, d, refundable, disc, extraN, bf, minN]);
          plans.push(rp);
        };
        await add('Flexible', 'Free cancellation up to the property deadline. Pay now, cancel later.', true, 0, 0, false, 1);
        await add('Non-refundable Saver', 'Save 12% — no changes or refunds after booking.', false, 12, 0, false, 1);
        if (!p.amenities.includes('breakfast')) await add('Bed & Breakfast', 'Flexible rate with daily breakfast for two.', true, 0, Math.round(Number(price) * 0.08), true, 1);
        // Seasonal pricing: peak winter + summer holiday + long weekend
        await db.query(`INSERT INTO seasonal_rates (room_type_id, name, start_date, end_date, multiplier) VALUES
          ($1, 'Peak winter season', make_date(EXTRACT(YEAR FROM $2::date)::int, 12, 20), make_date(EXTRACT(YEAR FROM $2::date)::int + 1, 1, 5), 1.35),
          ($1, 'Summer holidays', make_date(EXTRACT(YEAR FROM $2::date)::int + 1, 5, 1), make_date(EXTRACT(YEAR FROM $2::date)::int + 1, 6, 15), ${['Manali', 'Paris'].includes(p.city) ? 1.25 : 0.9}),
          ($1, 'Republic Day long weekend', make_date(EXTRACT(YEAR FROM $2::date)::int + 1, 1, 23), make_date(EXTRACT(YEAR FROM $2::date)::int + 1, 1, 26), 1.15)`, [rt.id, today]);
        roomTypes.push({ ...rt, property: prop, plans });
      }
    }

    // Inventory: 60 days back, 180 days ahead
    await db.query(`INSERT INTO room_inventory (room_type_id, stay_date, total_units)
                    SELECT rt.id, d::date, rt.total_units FROM room_types rt, generate_series($1::date - 60, $1::date + 180, interval '1 day') d`, [today]);
    // A few stop-sell nights for maintenance
    await db.query(`UPDATE room_inventory SET stop_sell = TRUE WHERE room_type_id = $1 AND stay_date BETWEEN $2::date + 40 AND $2::date + 42`, [roomTypes[0].id, today]);

    // Reservations
    let count = 0;
    const seasonsFor = async (rtId) => (await db.query('SELECT name, start_date, end_date, multiplier FROM seasonal_rates WHERE room_type_id = $1', [rtId])).rows;
    for (let i = 0; i < 260 && count < 140; i++) {
      const rt = roomTypes[Math.floor(rand() * roomTypes.length)];
      if (rt.name === 'Presidential Suite') continue; // kept free for the double-booking demo
      const plan = pick(rt.plans);
      const offset = Math.floor(rand() * 115) - 55;
      const nights = 1 + Math.floor(rand() * 4);
      const checkIn = addDays(today, offset);
      const checkOut = addDays(checkIn, nights);
      const guests = Math.min(rt.max_guests, 1 + Math.floor(rand() * 3));
      const traveler = i % 4 === 0 ? travelers[0] : pick(travelers);
      const inv = await db.query(`SELECT * FROM room_inventory WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3 FOR UPDATE`, [rt.id, checkIn, checkOut]);
      if (inv.rows.length !== nights || inv.rows.some((r) => r.stop_sell || r.total_units - r.booked_units - r.held_units < 1)) continue;

      const quote = local.quote({
        check_in: checkIn, check_out: checkOut, units: 1, guests, base_occupancy: rt.base_occupancy, extra_guest_fee: rt.extra_guest_fee,
        nights: eachNight(checkIn, checkOut).map((d) => ({ date: d, base_rate: rt.base_price, occupancy_ratio: '0.3' })),
        seasonal_rates: await seasonsFor(rt.id),
        rate_plan: { name: plan.name, discount_pct: plan.discount_pct, extra_per_night: plan.extra_per_night, min_nights: 1 },
        promo_code: rand() < 0.15 ? 'WELCOME10' : null, tax: taxFor(rt.property.country),
      });
      quote.pricing_source = 'seed';

      let status;
      const roll = rand();
      if (checkOut <= today) status = roll < 0.85 ? 'completed' : roll < 0.95 ? 'cancelled' : 'no_show';
      else if (checkIn <= today) status = 'checked_in';
      else status = roll < 0.8 ? 'confirmed' : 'cancelled';
      const createdAt = new Date(Date.now() - (Math.max(0, -offset) + 3 + Math.floor(rand() * 25)) * 86400000);
      const isBooked = status !== 'cancelled';
      if (isBooked) await db.query(`UPDATE room_inventory SET booked_units = booked_units + 1 WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3`, [rt.id, checkIn, checkOut]);

      const { rows: [r] } = await db.query(
        `INSERT INTO reservations (reference, user_id, property_id, room_type_id, rate_plan_id, check_in, check_out, guests_count, units, status,
            subtotal, discount_total, tax_total, total_amount, price_breakdown, is_refundable, inventory_applied, created_at, updated_at, confirmed_at, cancelled_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$10,$11,$12,$13,$14,$15,$16,$17::timestamptz,$17::timestamptz,$17::timestamptz + interval '2 minutes',$18) RETURNING *`,
        [bookingReference(), traveler.id, rt.property.id, rt.id, plan.id, checkIn, checkOut, guests, status, quote.subtotal, quote.discount_total, quote.tax.amount, quote.total, quote, plan.is_refundable, isBooked, createdAt,
          status === 'cancelled' ? new Date(createdAt.getTime() + 2 * 86400000) : null],
      );
      const [first, last] = traveler.full_name.split(' ');
      await db.query(`INSERT INTO guests (reservation_id, first_name, last_name, email, is_primary) VALUES ($1,$2,$3,$4,TRUE)`, [r.id, first, last, traveler.email]);
      if (guests > 1) await db.query(`INSERT INTO guests (reservation_id, first_name, last_name) VALUES ($1,'Guest','Two')`, [r.id]);
      if (rand() < 0.12) await db.query(`INSERT INTO payment_transactions (reservation_id, provider_ref, amount, status, card_brand, card_last4, failure_code, failure_message, idempotency_key, created_at) VALUES ($1,$2,$3,'failed','visa','0002','card_declined','Your card was declined.',$4,$5)`, [r.id, `mp_ch_seedf${count}`, quote.total, `seed-fail-${count}`, createdAt]);
      const { rows: [pay] } = await db.query(
        `INSERT INTO payment_transactions (reservation_id, provider_ref, amount, status, card_brand, card_last4, idempotency_key, created_at) VALUES ($1,$2,$3,'succeeded',$4,'4242',$5,$6) RETURNING *`,
        [r.id, `mp_ch_seed${String(count).padStart(4, '0')}`, quote.total, 'visa', `seed-${count}`, createdAt]);

      if (status === 'cancelled') {
        const fee = plan.is_refundable ? (rand() < 0.6 ? '0.00' : local.fmt(Math.round(local.toCents(quote.total) / 2))) : quote.total;
        const refund = local.fmt(local.toCents(quote.total) - local.toCents(fee));
        const { rows: [c] } = await db.query(`INSERT INTO cancellations (reservation_id, requested_by, processed_by, reason, status, fee_amount, refund_amount, processed_at, created_at) VALUES ($1,$2,$3,$4,'approved',$5,$6,$7,$7) RETURNING id`,
          [r.id, traveler.id, rand() < 0.5 ? support.id : traveler.id, pick(['Change of plans', 'Flight cancelled', 'Found a closer hotel', 'Family emergency']), fee, refund, r.cancelled_at]);
        if (Number(refund) > 0) {
          const rs = offset > 20 && rand() < 0.5 ? 'processing' : 'completed';
          await db.query(`INSERT INTO refunds (reservation_id, payment_id, cancellation_id, amount, status, provider_ref, processed_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [r.id, pay.id, c.id, refund, rs, `mp_re_seed${count}`, support.id, r.cancelled_at]);
          if (rs === 'completed') await db.query(`UPDATE payment_transactions SET status = $2 WHERE id = $1`, [pay.id, Number(fee) > 0 ? 'partially_refunded' : 'refunded']);
        }
      }
      if (['confirmed', 'checked_in'].includes(status)) {
        const { rows: [it] } = await db.query(`INSERT INTO itineraries (user_id, title, start_date, end_date, notes) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [traveler.id, `Trip to ${rt.property.city}`, checkIn, checkOut, `Booking ${r.reference}`]);
        await db.query(`INSERT INTO itinerary_items (itinerary_id, reservation_id, item_type, title, starts_at, location) VALUES ($1,$2,'check_in',$3,$4,$5),($1,$2,'check_out',$6,$7,$5)`,
          [it.id, r.id, `Check in at ${rt.property.name}`, localToUtc(checkIn, '14:00', rt.property.timezone), rt.property.address, `Check out from ${rt.property.name}`, localToUtc(checkOut, '11:00', rt.property.timezone)]);
        if (rt.property.city === 'Goa') await db.query(`INSERT INTO itinerary_items (itinerary_id, item_type, title, starts_at, location, notes) VALUES ($1,'activity','Sunset cruise on the Mandovi',$2,'Panaji Jetty','Tickets at the counter, 45 min')`, [it.id, localToUtc(checkIn, '17:30', 'Asia/Kolkata')]);
      }
      await db.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, metadata, created_at) VALUES ($1,'reservation.confirmed','reservation',$2,$3,$4)`, [traveler.id, r.id, { reference: r.reference, source: 'seed' }, createdAt]);
      count++;
    }

    // One pending cancellation request (late cancellation) for the support queue
    const { rows: pend } = await db.query(`SELECT r.* FROM reservations r WHERE r.status = 'confirmed' AND r.is_refundable ORDER BY r.check_in LIMIT 1`);
    if (pend[0]) {
      await db.query(`INSERT INTO cancellations (reservation_id, requested_by, reason, status, fee_amount, refund_amount) VALUES ($1,$2,'Visa appointment rescheduled — requesting fee waiver','requested',$3,$4)`,
        [pend[0].id, pend[0].user_id, local.fmt(Math.round(local.toCents(pend[0].total_amount) / 2)), local.fmt(local.toCents(pend[0].total_amount) - Math.round(local.toCents(pend[0].total_amount) / 2))]);
    }

    // Welcome notifications
    for (const u of users) {
      await db.query(`INSERT INTO notifications (user_id, type, title, message, link) VALUES ($1,'welcome','Welcome to TripSphere',$2,$3)`,
        [u.id, u.role === 'traveler' ? 'Discover hand-picked stays across India and beyond. Your bookings and itineraries live under My Trips.' : 'Your workspace is ready. Use the sidebar to manage your area.', u.role === 'traveler' ? '/search' : null]);
    }
    console.log(`Seeded ${users.length} users, ${PROPERTIES.length} properties, ${roomTypes.length} room types, ${count} reservations.`);
  });
}

if (require.main === module) {
  seed({ ifEmpty: process.argv.includes('--if-empty') }).then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
}
module.exports = { seed, PASSWORD };
