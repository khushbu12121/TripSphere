# Incident simulation & RCA (Assessment 15)

Five production-style incidents were simulated against the local stack. Each has a reproduction, root cause, fix, a regression test that runs in CI, and a prevention note. These are **simulations on synthetic data** — not real production incidents.

| ID | Incident | Regression test |
|---|---|---|
| INC-01 | Double booking of the last room | `consistency.test.js` (race of 12, overlapping ranges, DB constraint), `incidents.test.js` (invariant audit) |
| INC-02 | Stale inventory shown to travelers | `incidents.test.js` › stale inventory |
| INC-03 | Payment mismatch (money received, booking not honoured) | `payments.test.js` › payment mismatch, late success, duplicate webhooks, stuck payment reconciliation |
| INC-04 | Cancellation / refund failure | `incidents.test.js` › cancellation failure; `cancellation.test.js` › idempotent cancel |
| INC-05 | Provider outage (pricing service, channel manager) | `pricing.test.js` › outage fallback; `incidents.test.js` › channel-manager outage |

---

## INC-01 — Double booking

**Symptom.** Two travelers receive confirmations for the one Presidential Suite on overlapping nights.

**Reproduction.** Fire 12 concurrent `POST /holds` for the same 1-unit room and dates (see the concurrency test). In a naive design — "`SELECT` availability, then `INSERT` reservation" — several requests read "1 available" before any of them writes.

**Root cause (of the naive design).** Check-then-act race: availability was read without a lock, and nothing at the database level forbade `booked > total`.

**Fix.**
1. Availability check and increment happen in one transaction with `SELECT … FOR UPDATE` on every night of the stay, locked in date order.
2. `CHECK (booked_units + held_units <= total_units)` makes overbooking impossible even for code paths that skip the service layer.
3. Booking flows through holds; confirmation converts held → booked atomically with the payment result.

**Verification.** 12-way race → exactly 1 × 201 and 11 × 409; overlapping-but-different ranges → one wins; direct SQL overbooking → `23514 inventory_no_overbooking`; post-suite invariant check finds zero drift between inventory counters and reservations/holds.

**Prevention.** Metric `tripsphere_double_booking_prevented_total`; the invariant query from `incidents.test.js` can be run as a scheduled data-integrity check.

---

## INC-02 — Stale inventory

**Symptom.** Search shows a property as available, but "Reserve" fails; or a room stays "sold out" long after a traveler abandoned checkout.

**Reproduction.** (a) Search Jaipur → book the last Presidential Suite in another session → act on the first search result. (b) Start checkout, close the tab, search again within 10 minutes.

**Root cause.** (a) Search results are cached in Redis for 30 s. (b) Abandoned holds keep `held_units` until they expire.

**Fix.**
* The hold endpoint is the source of truth — it re-checks under lock and returns a clear 409 with the conflicting nights; the UI refreshes availability on that error.
* Every inventory mutation (hold, release, confirm, cancel, manager updates, provider sync) invalidates `search:*` cache keys; TTL kept short (30 s).
* Abandoned holds: hold TTL 10 minutes; the worker sweeps every 15 s and the API also sweeps the room type before creating a new hold; travelers can release a hold explicitly ("Release room").

**Verification.** Regression test: stale search → hold returns 409 → availability endpoint shows the room as not bookable. Expiry tests confirm released inventory becomes bookable immediately.

---

## INC-03 — Payment mismatch

**Symptom.** A traveler is charged but has no confirmed booking, or is charged twice.

**Reproduction.**
1. Pay with test card `4000 0000 0000 0119`: MockPay records the charge but the API call times out.
2. Let the hold expire, let someone else book the room, then deliver the delayed `charge.succeeded` webhook.
3. Double-click "Pay" or replay webhooks.

**Root cause.** The provider is the source of truth for money, the database for rooms; timeouts and at-least-once webhooks make the two drift.

**Fix.**
* Payment row is written **before** calling the provider (`initiated`) and its id is the provider idempotency key, so any retry maps to the same charge.
* A single idempotent function `applyPaymentResult` handles API responses, webhooks and reconciliation; it locks hold → reservation → payment and ignores results for payments already in a terminal state. Webhook event ids are stored in `payment_events`.
* Timeouts return `202 processing`; the UI polls `/payments/:id/status`, which triggers provider reconciliation; the worker reconciles any payment stuck in `initiated` for over a minute; support has a "Check payment with provider" action.
* Late success: if the room is still free it is booked (`late_payment_rebooked`); otherwise the reservation is marked `expired` and a **full automatic refund** (`payment_mismatch`) is issued and the traveler notified. A second successful charge on an already-confirmed booking is refunded as `duplicate_charge`.

**Verification.** Tests cover duplicate webhooks (same and different event ids), concurrent payment clicks (one charge), timeout → webhook confirmation, timeout → reconciliation, late success honoured, late success refunded.

---

## INC-04 — Cancellation failure

**Symptom.** Cancelling a booking errors out when the payment provider's refund API is down; retries risk double refunds or double inventory release.

**Reproduction.** `MOCKPAY_REFUNDS_FAIL=true`, then cancel a confirmed booking; call cancel again; retry the refund twice.

**Root cause.** Coupling the cancellation (our state) to the refund call (provider state) in one step.

**Fix.**
* Cancellation is committed first in its own transaction: booking `cancelled`, inventory released (guarded by `reservations.inventory_applied`), refund row created as `pending`.
* The provider call happens afterwards; failure marks the refund `failed` with the provider message instead of rolling back the cancellation. Support can **Retry with provider**; the refund keeps one idempotency key (`refund_<id>`).
* Unique `(payment_id, reason)` guarantees at most one cancellation refund; repeating `POST /cancel` returns `replayed: true` without touching inventory.

**Verification.** Regression test: provider down → booking cancelled + refund `failed`; retry → `processing`; second retry → still exactly one refund row. Cancellation tests show inventory is never released twice (CHECK `booked_units >= 0`).

---

## INC-05 — Provider outage

**Symptom.** (a) Pricing service down → nobody can book. (b) Channel manager unreachable → inventory sync hangs or wipes availability.

**Reproduction.** (a) Stop the FastAPI container (or point `PRICING_SERVICE_URL` at a dead port). (b) `INVENTORY_PROVIDER_MODE=down` or `slow`, then "Sync now" in the manager portal.

**Root cause.** Synchronous dependencies without timeouts or fallbacks.

**Fix.**
* Pricing client: 2 s timeout, one retry (calls are pure computations, safe to retry), then a **local fallback engine** with the same rules in integer-cent arithmetic. Quotes carry `pricing_source: "fallback-local"` and the UI discloses it. Parity with the Python engine is tested to the paisa. Validation errors (422) are never mistaken for outages. Ranking falls back to rating order; analytics returns a clear 503.
* Channel manager: 1.5 s timeout, 2 attempts with back-off, failure recorded in `job_runs` and the audit log, **local inventory left untouched**, manager sees a 503 with a plain explanation.
* `/health/ready` reports Redis and pricing as degradable and gates only on the database.

**Verification.** Regression tests: holds succeed with `fallback-local` during an outage; channel sync returns 503 + failed job row, then succeeds when the provider recovers.

---

## Evaluator drill checklist

1. Reproduce with the steps above (all toggles are env variables or test cards).
2. Inspect: `docker compose logs api worker` (JSON logs with `requestId`), `audit_logs`, `job_runs`, `payment_events`, `GET /metrics`.
3. Identify the root cause; apply the fix; run `npm test` in `backend/`.
4. Add the regression test next to the existing ones in `backend/tests/incidents.test.js`.
