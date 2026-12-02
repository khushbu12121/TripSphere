// ─────────────────────────────────────────────────────────────────────────────
// MockPay SANDBOX — an in-process simulation of a card payment provider.
// This is NOT a real payment integration. No real cards are charged.
//
// Behaviour modelled after real gateways:
//  * idempotency keys (same key → same result, never a second charge)
//  * signed webhooks (HMAC-SHA256 over "timestamp.body"), delivered asynchronously,
//    optionally duplicated to exercise at-least-once delivery handling
//  * ambiguous timeouts: test card ...0119 records a successful charge but the
//    API call times out, so the booking API must reconcile via webhook/lookup
//
// Test cards: 4242 4242 4242 4242 success | 4000 0000 0000 0002 declined
//             4000 0000 0000 9995 insufficient funds | 4000 0000 0000 0119 timeout (charge succeeds)
// ─────────────────────────────────────────────────────────────────────────────
const crypto = require('crypto');
const config = require('../config');
const logger = require('../lib/logger');

const charges = new Map(); // idempotencyKey -> charge
const refunds = new Map(); // idempotencyKey -> refund

const opts = {
  webhooks: process.env.MOCKPAY_WEBHOOKS !== 'false' && !config.isTest,
  duplicateWebhooks: process.env.MOCKPAY_DUPLICATE_WEBHOOKS === 'true',
  latencyMs: config.isTest ? 0 : 250,
  webhookUrl: process.env.MOCKPAY_WEBHOOK_URL || `http://localhost:${config.port}/api/v1/payments/webhook`,
};

class GatewayTimeoutError extends Error { constructor() { super('Payment provider timed out'); this.code = 'GATEWAY_TIMEOUT'; } }

function luhn(num) {
  let sum = 0; let dbl = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let d = Number(num[i]);
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d; dbl = !dbl;
  }
  return sum % 10 === 0;
}
const brandOf = (n) => (n.startsWith('4') ? 'visa' : /^5[1-5]/.test(n) ? 'mastercard' : /^3[47]/.test(n) ? 'amex' : 'card');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sign(body, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha256', config.paymentWebhookSecret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

function verifySignature(rawBody, header, toleranceSec = 300) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const t = Number(parts.t);
  if (!t || !parts.v1 || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', config.paymentWebhookSecret).update(`${t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected); const b = Buffer.from(parts.v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function buildEvent(type, data) {
  return { id: `evt_${crypto.randomBytes(10).toString('hex')}`, type, created: Math.floor(Date.now() / 1000), data };
}

async function deliver(event) {
  if (!opts.webhooks) return;
  const body = JSON.stringify(event);
  const send = async () => {
    try {
      await fetch(opts.webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'mockpay-signature': sign(body) }, body, signal: AbortSignal.timeout(3000) });
    } catch (err) { logger.warn({ err: err.message, event: event.type }, 'MockPay webhook delivery failed'); }
  };
  setTimeout(send, 600);
  if (opts.duplicateWebhooks) setTimeout(send, 1500); // at-least-once delivery simulation
}

async function charge({ amount, currency, card, idempotencyKey, metadata = {} }) {
  if (charges.has(idempotencyKey)) return { ...charges.get(idempotencyKey), idempotentReplay: true };
  await sleep(opts.latencyMs);
  const number = String(card.number).replace(/\s+/g, '');
  const base = { providerRef: `mp_ch_${crypto.randomBytes(9).toString('hex')}`, amount, currency, brand: brandOf(number), last4: number.slice(-4), metadata, idempotencyKey };
  let result;
  if (!/^\d{13,19}$/.test(number) || !luhn(number)) result = { ...base, status: 'failed', failureCode: 'invalid_card', failureMessage: 'The card number is invalid.' };
  else if (number === '4000000000000002') result = { ...base, status: 'failed', failureCode: 'card_declined', failureMessage: 'Your card was declined.' };
  else if (number === '4000000000009995') result = { ...base, status: 'failed', failureCode: 'insufficient_funds', failureMessage: 'Your card has insufficient funds.' };
  else result = { ...base, status: 'succeeded' };
  charges.set(idempotencyKey, result);
  deliver(buildEvent(result.status === 'succeeded' ? 'charge.succeeded' : 'charge.failed', result));
  if (number === '4000000000000119') throw new GatewayTimeoutError(); // charge recorded, response lost
  return result;
}

// Provider-side lookup used for reconciliation after timeouts.
async function retrieveCharge(idempotencyKey) {
  await sleep(opts.latencyMs / 2);
  return charges.get(idempotencyKey) || null;
}

async function refund({ providerRef, amount, idempotencyKey }) {
  if (refunds.has(idempotencyKey)) return refunds.get(idempotencyKey);
  await sleep(opts.latencyMs);
  if (process.env.MOCKPAY_REFUNDS_FAIL === 'true') {
    const r = { status: 'failed', failureMessage: 'Provider rejected the refund (simulated outage).', idempotencyKey };
    return r; // not cached so a retry can succeed later
  }
  const r = { refundRef: `mp_re_${crypto.randomBytes(9).toString('hex')}`, providerRef, amount, status: 'processing', idempotencyKey };
  refunds.set(idempotencyKey, r);
  deliver(buildEvent('refund.succeeded', r));
  return r;
}

module.exports = { charge, retrieveCharge, refund, sign, verifySignature, buildEvent, GatewayTimeoutError, _opts: opts, _reset: () => { charges.clear(); refunds.clear(); } };
