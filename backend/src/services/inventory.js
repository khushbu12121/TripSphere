// Reservation consistency engine — date-based inventory with pessimistic row locks.
//
// Invariant (enforced by CHECK inventory_no_overbooking):
//    booked_units + held_units <= total_units   for every (room_type, night)
//
// Every mutation locks the affected nights with SELECT … FOR UPDATE in ascending date order,
// so concurrent requests for overlapping stays serialise on the shared nights and can never
// both succeed when only one unit remains. Lock order across the system:
//    inventory_holds → reservations → payment_transactions → room_inventory (by date)
const { Errors } = require('../lib/errors');
const metrics = require('../middleware/metrics');

async function ensureRows(db, roomTypeId, checkIn, checkOut) {
  await db.query(
    `INSERT INTO room_inventory (room_type_id, stay_date, total_units)
     SELECT rt.id, d::date, rt.total_units
       FROM room_types rt, generate_series($2::date, $3::date - 1, interval '1 day') d
      WHERE rt.id = $1
     ON CONFLICT (room_type_id, stay_date) DO NOTHING`,
    [roomTypeId, checkIn, checkOut],
  );
}

async function lockNights(db, roomTypeId, checkIn, checkOut) {
  await ensureRows(db, roomTypeId, checkIn, checkOut);
  const { rows } = await db.query(
    `SELECT stay_date, total_units, booked_units, held_units, stop_sell, price_override
       FROM room_inventory
      WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3
      ORDER BY stay_date
      FOR UPDATE`,
    [roomTypeId, checkIn, checkOut],
  );
  return rows;
}

function assertAvailable(rows, units) {
  const blocked = rows.filter((r) => r.stop_sell || r.total_units - r.booked_units - r.held_units < units);
  if (blocked.length) {
    metrics.inc('double_booking_prevented');
    throw Errors.conflict('ROOM_UNAVAILABLE', 'Sorry, this room is no longer available for the selected dates', {
      unavailableNights: blocked.map((r) => r.stay_date),
    });
  }
}

// Place a temporary hold (held_units += units). Caller must be inside a transaction.
async function hold(db, { roomTypeId, checkIn, checkOut, units }) {
  const rows = await lockNights(db, roomTypeId, checkIn, checkOut);
  assertAvailable(rows, units);
  await db.query(
    `UPDATE room_inventory SET held_units = held_units + $4, updated_at = now()
      WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3`,
    [roomTypeId, checkIn, checkOut, units],
  );
  return rows;
}

async function releaseHold(db, { roomTypeId, checkIn, checkOut, units }) {
  await lockNights(db, roomTypeId, checkIn, checkOut);
  await db.query(
    `UPDATE room_inventory SET held_units = held_units - $4, updated_at = now()
      WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3`,
    [roomTypeId, checkIn, checkOut, units],
  );
}

// Held → booked (payment succeeded while the hold was still active).
async function convertHold(db, { roomTypeId, checkIn, checkOut, units }) {
  await lockNights(db, roomTypeId, checkIn, checkOut);
  await db.query(
    `UPDATE room_inventory SET held_units = held_units - $4, booked_units = booked_units + $4, updated_at = now()
      WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3`,
    [roomTypeId, checkIn, checkOut, units],
  );
}

// Book directly (late payment after the hold expired) — re-checks availability.
async function book(db, { roomTypeId, checkIn, checkOut, units }) {
  const rows = await lockNights(db, roomTypeId, checkIn, checkOut);
  assertAvailable(rows, units);
  await db.query(
    `UPDATE room_inventory SET booked_units = booked_units + $4, updated_at = now()
      WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3`,
    [roomTypeId, checkIn, checkOut, units],
  );
}

async function releaseBooking(db, { roomTypeId, checkIn, checkOut, units }) {
  await lockNights(db, roomTypeId, checkIn, checkOut);
  await db.query(
    `UPDATE room_inventory SET booked_units = booked_units - $4, updated_at = now()
      WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3`,
    [roomTypeId, checkIn, checkOut, units],
  );
}

module.exports = { ensureRows, lockNights, assertAvailable, hold, releaseHold, convertHold, book, releaseBooking };
