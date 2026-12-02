// HTTP client for the FastAPI pricing/search service.
// - hard timeout per attempt, one retry for network/5xx (all calls are pure computations → safe to retry)
// - 4xx validation errors are surfaced to the caller (business rule violations)
// - pricing + cancellation fee fall back to the local engine during an outage (flagged as degraded)
const config = require('../config');
const logger = require('../lib/logger');
const { Errors } = require('../lib/errors');
const local = require('./localPricing');

let lastStatus = { ok: null, checkedAt: null };

async function post(path, body, { timeoutMs = config.pricingTimeoutMs, retries = 1, requestId } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(`${config.pricingServiceUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(requestId ? { 'x-request-id': requestId } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 422) {
        throw Errors.validation((json.error && json.error.details) || [{ path: '', message: 'Pricing input rejected' }]);
      }
      if (!res.ok) throw new Error(`pricing service HTTP ${res.status}`);
      lastStatus = { ok: true, checkedAt: new Date().toISOString() };
      return json;
    } catch (err) {
      if (err.status === 422) throw err;
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
    }
  }
  lastStatus = { ok: false, checkedAt: new Date().toISOString(), error: lastErr.message };
  logger.warn({ path, err: lastErr.message }, 'Pricing service unavailable');
  const e = new Error('PRICING_UNAVAILABLE');
  e.cause = lastErr;
  throw e;
}

async function quote(input, opts) {
  try {
    return { ...(await post('/v1/pricing/quote', input, opts)), pricing_source: 'pricing-service' };
  } catch (err) {
    if (err.status) throw err;
    return { ...local.quote(input), pricing_source: 'fallback-local' };
  }
}

async function cancellationFee(input, opts) {
  try {
    return { ...(await post('/v1/pricing/cancellation-fee', input, opts)), pricing_source: 'pricing-service' };
  } catch (err) {
    if (err.status) throw err;
    return { ...local.cancellationFee(input), pricing_source: 'fallback-local' };
  }
}

async function rank(input, opts) {
  try {
    return await post('/v1/search/rank', input, { ...opts, retries: 0 });
  } catch (err) {
    if (err.status) throw err;
    // degraded: sort by rating then reviews
    const ranked = [...input.candidates]
      .sort((a, b) => Number(b.guest_rating) - Number(a.guest_rating) || b.review_count - a.review_count)
      .map((c) => ({ id: c.id, score: null, components: {} }));
    return { ranked, assumptions: ['Ranking service unavailable: sorted by guest rating.'], degraded: true };
  }
}

async function aggregateAvailability(input, opts) {
  try {
    return await post('/v1/search/availability', input, opts);
  } catch (err) {
    if (err.status) throw err;
    return null; // caller computes locally
  }
}

async function destinationAnalytics(input, opts) {
  try {
    return await post('/v1/analytics/destinations', input, { ...opts, timeoutMs: 5000 });
  } catch (err) {
    if (err.status) throw err;
    throw Errors.unavailable('ANALYTICS_UNAVAILABLE', 'Destination analytics service is temporarily unavailable');
  }
}

async function health() {
  try {
    const res = await fetch(`${config.pricingServiceUrl}/health`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch { return false; }
}

module.exports = { quote, cancellationFee, rank, aggregateAvailability, destinationAnalytics, health, status: () => lastStatus };
