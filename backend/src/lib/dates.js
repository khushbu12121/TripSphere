// Stay dates are calendar dates (no time-of-day) and are handled as 'YYYY-MM-DD' strings
// to avoid timezone drift. Hotel-local time is only used for cancellation deadlines.
const DAY = 86400000;

const toDate = (s) => new Date(`${s}T00:00:00Z`);
const fmt = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => fmt(new Date(toDate(s).getTime() + n * DAY));
const nightsBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY);
function eachNight(checkIn, checkOut) {
  const out = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) out.push(d);
  return out;
}
// "Today" in a given IANA timezone, as YYYY-MM-DD
function todayIn(tz = 'Asia/Kolkata', now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
// Convert hotel-local wall time (date + HH:MM) to a UTC Date
function localToUtc(dateStr, time, tz = 'Asia/Kolkata') {
  const [h, m] = String(time).split(':').map(Number);
  const guess = new Date(Date.UTC(...dateStr.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))), h, m));
  const asLocal = new Date(guess.toLocaleString('en-US', { timeZone: tz }));
  const asUtc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess.getTime() - (asLocal - asUtc));
}

module.exports = { DAY, toDate, fmt, addDays, nightsBetween, eachNight, todayIn, localToUtc };
