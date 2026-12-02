
# TripSphere Architecture

## System overview

```mermaid
flowchart LR
  B["Browser<br/>Next.js App Router<br/>React + TanStack Query"] -->|" /api/* same-origin rewrite "| API

  subgraph Backend
    API["Express booking API<br/>Modular monolith :4110"]
    W["Worker<br/>Hold expiry · payment reconcile · email outbox"]
    PS["FastAPI pricing & search<br/>Stateless :8110"]
  end

  API -->|"SQL transactions and row locks"| PG[("PostgreSQL 16<br/>System of record")]
  W --> PG
  API -->|"Cache: 30s search, 5m destinations"| R[("Redis 7")]
  API -->|"HTTP, 2s timeout, 1 retry"| PS
  API -->|"Charge / refund"| MP["MockPay sandbox<br/>In-process adapter"]
  MP -->|"Signed webhooks"| API
  API -->|"Allotment feed"| CM["Mock channel manager"]
  W -->|"Outbox"| EM["Mock email adapter"]
  B -.->|"Map tiles, no key"| OSM["OpenStreetMap embed"]
```

| Component | Responsibility | Owns data? |
|---|---|---|
| **Next.js frontend** | Traveler site, manager / support / admin portals. Client-side data fetching with TanStack Query. `/api/*` is proxied to Express so the refresh-token cookie stays first-party. | No |
| **Express API** (`backend/`) | Authentication, RBAC, catalogue, holds, reservations, payments, cancellations, refunds, itineraries, notifications, property management. | **Yes — every business entity** |
| **Worker** (`backend/src/worker.js`) | Expires holds, reconciles stuck payments, delivers the e-mail outbox. Idempotent; safe with several replicas (`FOR UPDATE SKIP LOCKED`). | Writes through the same tables |
| **FastAPI service** (`pricing-service/`) | Pricing engine (seasonal, occupancy, discounts, taxes, cancellation fees), availability aggregation, ranking, destination analytics. | **No** — stateless; Express sends the facts for each computation |
| **PostgreSQL** | System of record. Constraints + transactions enforce the booking invariants. | — |
| **Redis** | Optional cache. Every call degrades to "cache miss" if Redis is down. | No |

**Why a stateless pricing service?** It keeps one authoritative copy of inventory and rates (in PostgreSQL, owned by Express) and makes the Python engine trivially testable with pure inputs/outputs. Trade-off: Express must assemble the inputs (nights, occupancy, seasons) for each call.

**Why plain `pg` instead of an ORM?** The core of the system is a handful of concurrency-sensitive SQL statements (`SELECT … FOR UPDATE`, conditional updates, `SKIP LOCKED`). Writing them directly keeps locking behaviour explicit and reviewable. Migrations are plain SQL files applied by `src/db/migrate.js`.

## Module layout (Express)

```text
backend/src
├── app.js / server.js / worker.js      app wiring, graceful shutdown, background jobs
├── config.js                            env-driven configuration
├── db/            pool.js (transactions + retry on deadlock), migrate.js, seed.js, migrations/*.sql
├── middleware/    auth (JWT + requireRole), requestId, errorHandler, metrics
├── lib/           errors, validate (Zod), cache (Redis), audit, dates, reference
├── integrations/  pricingClient, localPricing (fallback), paymentGateway (MockPay), emailAdapter, geocoder, inventoryProvider
├── services/      inventory (consistency engine), booking (workflow), pricing (input builder), notify
├── modules/       auth, users, catalog, bookings, itineraries, notifications, manager, staff (support + admin)
└── docs/openapi.yaml
```

## Database ER diagram

```mermaid
erDiagram
  users ||--o{ properties : manages
  users ||--o{ reservations : books
  users ||--o{ refresh_tokens : has
  users ||--o{ itineraries : plans
  users ||--o{ notifications : receives

  properties ||--o{ property_images : shows
  properties ||--o{ room_types : offers
  room_types ||--o{ rate_plans : sold_as
  room_types ||--o{ seasonal_rates : priced_by
  room_types ||--o{ room_inventory : inventory_for
  room_types ||--o{ inventory_holds : held_for

  inventory_holds ||--o| reservations : converted_into
  reservations ||--o{ guests : includes
  reservations ||--o{ payment_transactions : paid_by
  reservations ||--o| cancellations : may_have
  payment_transactions ||--o{ refunds : refunded_by
  reservations ||--o{ itinerary_items : appears_in
  itineraries ||--o{ itinerary_items : contains

  room_inventory {
    uuid room_type_id PK
    date stay_date PK
    int total_units
    int booked_units
    int held_units
    bool stop_sell
    numeric price_override
  }

  inventory_holds {
    uuid id PK
    date check_in
    date check_out
    int units
    text status
    timestamptz expires_at
    jsonb quote
    text idempotency_key
  }

  reservations {
    uuid id PK
    text reference UK
    enum status
    date check_in
    date check_out
    numeric total_amount
    jsonb price_breakdown
    bool inventory_applied
  }

  payment_transactions {
    uuid id PK
    text provider_ref UK
    text status
    text idempotency_key
    numeric amount
  }

  refunds {
    uuid id PK
    text status
    text reason
    numeric amount
  }
```

Supporting tables: `payment_events` (webhook de-duplication), `email_outbox`, `job_runs`, `audit_logs`, `schema_migrations`. Full DDL: `backend/src/db/migrations/001_init.sql`.

Key constraints:

* `room_inventory`: `CHECK (booked_units + held_units <= total_units)`, `CHECK (booked_units >= 0)`, `CHECK (held_units >= 0)`.
* `reservations`: `CHECK (check_out > check_in)`, unique `reference`, unique `hold_id` (one reservation per hold).
* `payment_transactions`: unique `(reservation_id, idempotency_key)`, unique `provider_ref`.
* `payment_events`: primary key on the provider event id.
* `refunds`: unique `(payment_id, reason)` — a retried cancellation can never create a second refund.
* `cancellations`: unique `reservation_id`.

## Booking flow

```mermaid
sequenceDiagram
  actor T as Traveler
  participant FE as Next.js
  participant API as Express
  participant DB as PostgreSQL
  participant PR as FastAPI pricing
  participant MP as MockPay

  T->>FE: Reserve room, rate and dates
  FE->>API: POST /holds with Idempotency-Key
  API->>PR: Request pricing quote
  PR-->>API: Return itemised quote
  API->>DB: Begin transaction
  API->>DB: Lock inventory rows in date order
  API->>DB: Check capacity and increment held units
  API->>DB: Insert hold and commit
  API-->>FE: Return hold, quote and expiresAt
  T->>FE: Enter guest details
  FE->>API: POST /reservations with holdId and guests
  API->>DB: Lock hold and create pending reservation
  T->>FE: Enter card details
  FE->>API: POST /payments with Idempotency-Key
  API->>DB: Lock hold and reservation
  API->>DB: Verify hold and create payment record
  API->>MP: Charge using payment idempotency key
  MP-->>API: Return succeeded or failed
  MP--)API: Send signed payment webhook
  API->>DB: Lock hold, reservation, payment and inventory
  API->>DB: Convert held units to booked units
  API->>DB: Confirm reservation and create related records
  API->>DB: Commit transaction
  API-->>FE: Return payment and reservation status
```

Reservation states: `pending_payment → confirmed → checked_in → completed`, with `payment_failed` (retry allowed while the hold lives), `expired` (hold lapsed unpaid), `cancelled`, `no_show`. Transitions are validated server-side (`RESERVATION_TRANSITIONS`, `REFUND_TRANSITIONS` in `services/booking.js`).

## Inventory consistency strategy (how double booking is prevented)

1. **Date-based inventory.** One `room_inventory` row per room type per night. A stay from 10→13 Jan touches the rows for 10, 11, 12 Jan; check-out day is not consumed, so back-to-back stays share no row.
2. **Pessimistic row locks.** Every mutation runs `SELECT … FROM room_inventory WHERE room_type_id = $1 AND stay_date >= $2 AND stay_date < $3 ORDER BY stay_date FOR UPDATE` inside a transaction. Two requests whose stays overlap compete for at least one common row; the second waits until the first commits, then sees the updated counts and receives **409 ROOM_UNAVAILABLE**. Locking in ascending date order prevents deadlocks between overlapping ranges.
3. **Database constraint as the last line of defence.** `CHECK (booked_units + held_units <= total_units)` rejects any write that would overbook, even if application code were bypassed (tested in `consistency.test.js`).
4. **Holds, not optimistic checkout.** Inventory is moved to `held_units` when checkout starts and converted to `booked_units` only after a successful payment, in the same transaction that confirms the reservation. Payment failure never confirms; the hold remains until expiry so the traveler can retry.
5. **Expiry.** Holds expire after `HOLD_TTL_MINUTES` (10). The worker and the API both release overdue holds using `FOR UPDATE SKIP LOCKED`, so concurrent sweepers never double-release (a double release would violate `held_units >= 0`). Hold creation also sweeps the room type first so expired holds never look like sold-out rooms.
6. **Idempotency everywhere money or inventory moves.** Hold creation (`Idempotency-Key`), reservation creation (one per hold), payments (`(reservation_id, idempotency_key)` + gateway idempotency key), webhooks (`payment_events` PK + state check), cancellations (`inventory_applied` flag), refunds (unique `(payment_id, reason)`).
7. **Global lock order:** `inventory_holds → reservations → payment_transactions → room_inventory (by date)`. `withTransaction` retries once on `40001/40P01` as a safety net.
8. **Search cache is advisory.** Search results may be up to 30 s old (Redis). The hold endpoint always re-checks under lock; caches are invalidated on every inventory mutation.

Evidence: the concurrency test launches 12 simultaneous holds for the last unit — exactly one succeeds, 11 receive 409 — and an invariant test recomputes booked/held units from reservations and active holds for every inventory row after the whole suite (zero drift).

## Security model

* **Authentication:** 15-minute JWT access tokens (in memory on the client) + 7-day rotating refresh tokens stored as SHA-256 hashes, delivered as an `httpOnly`, `SameSite=Lax` cookie scoped to `/api/v1/auth`. Re-use of a rotated refresh token revokes every session of that user. Password change and role/activation changes revoke refresh tokens.
* **RBAC:** `requireRole()` per router (traveler / property_manager / support_agent / admin).
* **Resource-level authorization:** `loadReservationFor()` allows the owner, support/admin, or the manager of that property — and answers **404** (not 403) otherwise so IDs and booking references cannot be probed. Managers' queries are always scoped by `manager_id`. Only travelers can create holds and pay; only the booking owner can pay.
* **Booking references** are random 8-character codes from a 32-symbol alphabet (no sequence to enumerate) and lookups still require authorization.
* **Payment verification:** status is only changed by the gateway response, signed webhooks (HMAC-SHA256, 5-minute replay window, constant-time compare) or provider reconciliation — never by the client.
* **Data minimisation:** card numbers are never stored (only brand + last 4); provider references are hidden from travelers; Pino redacts authorization headers, cookies, passwords and card fields.
* **Input validation:** Zod on every body/query/param (Express) and Pydantic with `extra="forbid"` (FastAPI). Errors are returned in a consistent envelope without stack traces.
* Helmet headers, CORS allow-list, rate limits (auth: 50 / 15 min per IP; API: 600 / min), request IDs propagated to the pricing service.

## Observability

* Structured JSON logs (Pino / Python logging) with `requestId`.
* `GET /health` (liveness), `GET /health/ready` (DB gate; Redis + pricing reported as degradable), `GET /metrics` (Prometheus text: request counts/latency per route + business counters such as `double_booking_prevented`).
* `audit_logs` for every important state change; `job_runs` for worker and provider-sync results (including failures for controlled recovery).
