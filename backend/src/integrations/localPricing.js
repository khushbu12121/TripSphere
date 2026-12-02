// Degraded-mode pricing used ONLY when the FastAPI pricing service is unreachable.
// Mirrors the Python engine's rules with integer-cent arithmetic (ROUND_HALF_UP).
// Parity with the Python engine is covered by tests/pricingFallback.test.js.

const toCents = (v) => {
  const s = String(v).trim();
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  const c = Number(i) * 100 + Number((f + '00').slice(0, 2)) + (Number((f + '000')[2]) >= 5 ? 1 : 0);
  return neg ? -c : c;
};
const fmt = (c) => `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
const scaled = (v, scale) => Math.round(Number(v) * scale);
// cents × percent / 100, half-up
const pct = (cents, percent) => Math.floor((cents * scaled(percent, 10000) + 500000) / 1000000);
const mul = (cents, multiplier) => Math.floor((cents * scaled(multiplier, 1000) + 500) / 1000);

const OCCUPANCY_RULES = [[0.85, 15], [0.65, 8]];
const LOS_RULES = [[7, 10, 'Weekly stay discount'], [4, 5, 'Extended stay discount']];
const PROMOS = {
  WELCOME10: { type: 'percent', value: 10, cap: 200000, label: 'Welcome offer 10%' },
  FESTIVE500: { type: 'flat', value: 50000, minSpend: 500000, label: 'Festive ₹500 off' },
};
const GST = [[750000, 5], [null, 18]];
const pStr = (n) => String(Number(n));

function quote(req) {
  const nights = [...req.nights].sort((a, b) => (a.date < b.date ? -1 : 1));
  const n = nights.length;
  const units = req.units || 1;
  let roomSubtotal = 0;
  const nightly = nights.map((night) => {
    const seasons = (req.seasonal_rates || []).filter((s) => s.start_date <= night.date && night.date <= s.end_date);
    const season = seasons.sort((a, b) => Number(b.multiplier) - Number(a.multiplier))[0];
    let rate; let mult = '1.000'; let seasonName = null;
    if (night.price_override) { rate = toCents(night.price_override); seasonName = 'Manual override'; }
    else { mult = season ? Number(season.multiplier).toFixed(3) : '1.000'; rate = mul(toCents(night.base_rate), mult); seasonName = season ? season.name : null; }
    const occ = (OCCUPANCY_RULES.find(([t]) => Number(night.occupancy_ratio || 0) >= t) || [0, 0])[1];
    if (occ) rate += pct(rate, occ);
    roomSubtotal += rate * units;
    return { date: night.date, base_rate: fmt(toCents(night.base_rate)), season: seasonName, seasonal_multiplier: mult, occupancy_adjustment_pct: occ.toFixed(2), rate: fmt(rate) };
  });
  const extraGuests = Math.max(0, req.guests - (req.base_occupancy || 2) * units);
  const extraGuestTotal = toCents(req.extra_guest_fee || '0') * extraGuests * n;
  const subtotal = roomSubtotal + extraGuestTotal;
  const plan = req.rate_plan || { name: 'Standard', discount_pct: '0', extra_per_night: '0' };
  const discounts = [];
  let remaining = subtotal;
  if (Number(plan.discount_pct) > 0) {
    const a = pct(subtotal, plan.discount_pct);
    discounts.push({ code: 'RATE_PLAN', label: `${plan.name} (${pStr(plan.discount_pct)}% off)`, amount: fmt(a) });
    remaining -= a;
  }
  const los = LOS_RULES.find(([min]) => n >= min);
  if (los) { const a = pct(remaining, los[1]); discounts.push({ code: 'LENGTH_OF_STAY', label: `${los[2]} (${los[1]}%)`, amount: fmt(a) }); remaining -= a; }
  const warnings = [];
  const code = req.promo_code ? req.promo_code.trim().toUpperCase() : null;
  if (code) {
    const p = PROMOS[code];
    if (!p) warnings.push(`Promo code ${code} is not valid and was ignored`);
    else if (p.type === 'percent') { const a = Math.min(pct(remaining, p.value), p.cap); discounts.push({ code, label: p.label, amount: fmt(a) }); remaining -= a; }
    else if (remaining >= p.minSpend) { const a = Math.min(p.value, remaining); discounts.push({ code, label: p.label, amount: fmt(a) }); remaining -= a; }
    else warnings.push(`Promo code ${code} requires a minimum spend of ${fmt(p.minSpend)}`);
  }
  const discountTotal = discounts.reduce((s, d) => s + toCents(d.amount), 0);
  const extras = toCents(plan.extra_per_night || '0') * units * n;
  const taxable = subtotal - discountTotal + extras;
  let ratePct = 0; let label = 'No tax';
  const tax = req.tax || { type: 'IN_GST' };
  if (tax.type === 'IN_GST') {
    const perUnitNight = Math.floor((taxable + (units * n) / 2) / (units * n));
    ratePct = GST.find(([ceil]) => ceil === null || perUnitNight <= ceil)[1];
    label = `GST ${ratePct}%`;
  } else if (tax.type === 'flat') { ratePct = Number(tax.rate_pct); label = `Taxes & fees ${pStr(tax.rate_pct)}%`; }
  const taxAmount = pct(taxable, ratePct);
  return {
    currency: (req.currency || 'INR').toUpperCase(), nights: n, units, guests: req.guests, nightly,
    room_subtotal: fmt(roomSubtotal), extra_guest_total: fmt(extraGuestTotal), plan_extras_total: fmt(extras),
    subtotal: fmt(subtotal), discounts, discount_total: fmt(discountTotal), taxable_amount: fmt(taxable),
    tax: { label, rate_pct: ratePct.toFixed(2), amount: fmt(taxAmount) }, total: fmt(taxable + taxAmount),
    average_nightly_rate: fmt(Math.floor((roomSubtotal + (n * units) / 2) / (n * units))), warnings,
  };
}

function cancellationFee(req) {
  const total = toCents(req.total_amount);
  const hours = (new Date(req.check_in_at) - new Date(req.cancel_at)) / 3600000;
  let fee; let policy; let explanation;
  if (hours <= 0) { fee = total; policy = 'after_check_in'; explanation = 'Cancellation after the check-in time is charged in full.'; }
  else if (!req.is_refundable) { fee = total; policy = 'non_refundable'; explanation = 'Non-refundable rate: the full amount is retained.'; }
  else if (hours >= req.free_cancel_hours) { fee = 0; policy = 'free_cancellation'; explanation = `Cancelled at least ${req.free_cancel_hours}h before check-in: free cancellation.`; }
  else { fee = pct(total, req.late_fee_pct); policy = 'late_cancellation'; explanation = `Cancelled within ${req.free_cancel_hours}h of check-in: ${pStr(req.late_fee_pct)}% fee applies.`; }
  return { policy_applied: policy, hours_before_check_in: hours.toFixed(1), fee: fmt(fee), refund_amount: fmt(total - fee), explanation };
}

module.exports = { quote, cancellationFee, toCents, fmt };
