const crypto = require('crypto');
// Booking references are random, non-sequential and unguessable (no enumeration of other bookings).
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
module.exports = function bookingReference() {
  const bytes = crypto.randomBytes(8);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return `TS-${s}`;
};
