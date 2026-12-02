# TripSphere — Travel Search, Hotel Inventory & Reservation Platform

TripSphere is a hotel booking platform. Travelers search destinations, compare rooms and rate plans, hold a room for ten minutes while they check out, pay in a sandbox, cancel and track refunds, and keep itineraries. Property managers run their listings, rooms, rates and availability. Booking support handles cancellations, refunds and payment problems. Administrators manage users, properties and platform analytics.

> Built for **Project 11 — TripSphere** (Technical Skills Evaluation Cohort). All data is synthetic. **Payments, e-mail, the channel manager and geocoding are mocks** — see [Mocked integrations](#mocked-integrations).

| | |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, TanStack Query, Recharts |
| Booking API | Node.js 22, Express 5, `pg`, Zod, JWT + rotating refresh tokens, Pino, Swagger UI |
| Pricing & search | Python 3.12+, FastAPI, Pydantic v2, `Decimal` arithmetic |
| Data | PostgreSQL 16 (system of record), Redis 7 (cache) |
| Tests | Jest + Supertest (63), Pytest (25 + benchmark), Vitest + React Testing Library (11), Postman/newman (53 assertions) |
| Infra | Docker, Docker Compose, GitHub Actions workflow (prepared, not run) |

**Docs:** [Architecture, ER & flow diagrams, consistency strategy](docs/ARCHITECTURE.md) · [Incident RCAs](docs/INCIDENTS.md) · [Deployment](docs/DEPLOYMENT.md) · [Git workflow](docs/GIT_WORKFLOW.md) · [Assessment coverage](docs/ASSESSMENT_COVERAGE.md) · [Pricing service](pricing-service/README.md) · [Test results](docs/test-results/) · [Screenshots](docs/screenshots/)

---

## Quick start (Docker)

Requires Docker with Compose v2.

```bash
cp .env.example .env          # then put real random values in the secrets
docker compose up --build -d  # postgres → redis → pricing → seed → api → worker → web
docker compose ps             # wait until api and web are "healthy"
```

| Service | URL |
|---|---|
| Web app | http://localhost:3110 |
| API | http://localhost:4110/api/v1 |
| Swagger UI | http://localhost:4110/api/docs (JSON: `/api/docs.json`) |
| Health / readiness / metrics | http://localhost:4110/health · `/health/ready` · `/metrics` |
| Pricing service (FastAPI docs) | http://localhost:8110/docs |
| PostgreSQL / Redis (localhost only) | `localhost:5442` / `localhost:6389` |

Ports are offset (3110 / 4110 / 8110 / 5442 / 6389) to avoid clashes with other local projects. All are bound to `127.0.0.1`.

Useful commands:

```bash
docker compose logs -f api worker              # structured JSON logs with requestId
docker compose run --rm seed node src/db/seed.js  # RESET database to fresh demo data
docker compose down                            # stop (data kept in the pgdata volume)
docker compose down -v                         # stop and delete data
```

The `seed` service migrates and seeds **only an empty database**, so restarting keeps your bookings.

## Demo accounts

Password for every account: **`Password@123`**

| Role | Email | Lands on |
|---|---|---|
| Traveler | traveler@tripsphere.dev | My trips |
| Traveler (second) | traveler2@tripsphere.dev | My trips |
| Property manager (6 properties) | manager@tripsphere.dev | /manager |
| Property manager (4 properties) | manager2@tripsphere.dev | /manager |
| Booking support agent | support@tripsphere.dev | /support |
| Administrator | admin@tripsphere.dev | /admin |

The sign-in page has one-click buttons for these accounts.

**Sandbox test cards** (any future expiry, any CVC):

| Card | Result |
|---|---|
| 4242 4242 4242 4242 | Payment succeeds → booking confirmed |
| 4000 0000 0000 0002 | Declined → not confirmed, hold kept, retry allowed |
| 4000 0000 0000 9995 | Insufficient funds |
| 4000 0000 0000 0119 | Provider timeout: charge succeeds, confirmed seconds later via webhook/reconciliation |

Promo codes: `WELCOME10` (10%, capped at ₹2,000), `FESTIVE500` (₹500 off ₹5,000+).

Try the double-booking guard: *The Pink City Palace Hotel → Presidential Suite* has a single unit and no seeded bookings. Reserve it in one browser, then try the same dates as `traveler2` in another — the second gets "no longer available".

## Running without Docker

Prerequisites: Node 22, Python 3.12+, PostgreSQL 16, Redis 7 (Redis is optional).

```bash
# 1. Database (example)
createuser -P tripsphere && createdb -O tripsphere tripsphere && createdb -O tripsphere tripsphere_test

# 2. Pricing service
cd pricing-service && python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt && uvicorn app.main:app --port 8110

# 3. API + worker
cd backend && cp .env.example .env   # edit DATABASE_URL and secrets
npm install && npm run db:reset      # migrate + seed
npm run dev                          # API on :4110
npm run worker                       # second terminal

# 4. Web
cd frontend && npm install && npm run dev -- -p 3110   # proxies /api/* to BACKEND_URL (default http://localhost:4110)
```

## Testing

| Suite | Command | Result (this build) |
|---|---|---|
| Backend API, consistency, payments, security, incidents | `cd backend && npm test` | **63 / 63 passed** |
| Pricing engine & search (Pytest) | `cd pricing-service && pytest -q` | **25 / 25 passed** |
| Pricing correctness + perf benchmark | `cd pricing-service && python bench.py` | 2,000 random quotes reconcile exactly; p95 ≈ 0.13 ms |
| Frontend (Vitest + RTL) | `cd frontend && npm test` | **11 / 11 passed** |
| Postman end-to-end against a running stack | `npx newman run postman/TripSphere.postman_collection.json` | **43 requests, 53 / 53 assertions passed** |
| Type check / lint / production build | `cd frontend && npx tsc --noEmit && npm run lint && npm run build` | clean (lint: 0 errors, 5 `no-explicit-any` warnings) |

Captured outputs are in [`docs/test-results/`](docs/test-results/). Backend tests use a separate `tripsphere_test` database (`TEST_DATABASE_URL`), which they wipe and re-seed. The Express↔FastAPI parity tests run when the pricing service is up on `:8110` and are skipped otherwise.

What the backend tests prove: authentication & refresh-token rotation/reuse detection; RBAC and resource-level authorization (incl. 404-not-403 probing protection); property/room APIs and manager isolation; search filters and capacity; the full booking journey; **overlapping booking prevention including a 12-way concurrent race**; expired holds releasing inventory; payment failure never confirming; duplicate payment requests and **duplicate webhook callbacks** processed once; provider timeout reconciliation; payment-mismatch auto-refund; free/late/non-refundable cancellations, support approval/rejection and refund state machine; pricing-service outage fallback; channel-manager outage; and a whole-database invariant audit.

Not automated: Playwright browser E2E (not set up). The UI flows were exercised with scripted headless Chrome during development (search → reserve → declined card → successful payment → confirmation, and every portal page loads without console errors) — screenshots in `docs/screenshots/`.

## Environment variables

Root `.env` (Docker Compose) — see `.env.example`:

| Variable | Purpose |
|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Database credentials |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Token signing secrets (required) |
| `PAYMENT_WEBHOOK_SECRET` | HMAC secret for MockPay webhooks (required) |
| `HOLD_TTL_MINUTES` | Room hold length (default 10) |
| `LOG_LEVEL` | `info` / `debug` / `warn` |

Backend (`backend/.env.example`) additionally supports: `DATABASE_URL`, `REDIS_URL`, `PRICING_SERVICE_URL`, `PRICING_TIMEOUT_MS`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL_DAYS`, `CORS_ORIGINS`, `COOKIE_SECURE`, `SEARCH_CACHE_TTL_SEC`, `RUN_MIGRATIONS`, `IN_PROCESS_SWEEPER`, `WORKER_INTERVAL_MS`, and the mock switches `MOCKPAY_WEBHOOKS`, `MOCKPAY_DUPLICATE_WEBHOOKS`, `MOCKPAY_REFUNDS_FAIL`, `INVENTORY_PROVIDER_MODE` (`ok`/`down`/`slow`), `MOCK_EMAIL_FILE`, `MOCK_EMAIL_FAIL`.

Frontend: `BACKEND_URL` (build time; where `/api/*` is proxied).

## Database

* Schema: `backend/src/db/migrations/001_init.sql` (applied by `npm run migrate`, tracked in `schema_migrations`). ER diagram in [ARCHITECTURE.md](docs/ARCHITECTURE.md#database-er-diagram).
* Seed: `npm run seed` (reset) / `npm run seed:if-empty`. Creates 10 users across 4 roles, 10 properties in 8 destinations (Goa ×2, Jaipur, Alleppey, Manali, Mumbai ×2, Dubai, Bali, Paris), 22 room types, 2–3 rate plans each, seasonal rates, 240 days of nightly inventory, ~140 reservations in consistent states (completed, checked-in, confirmed, cancelled with refunds, a pending cancellation request) with payments, itineraries and notifications.

## Architecture in brief

Next.js UI → Express modular monolith (system of record owner) → PostgreSQL; FastAPI is a **stateless** pricing/search/analytics engine that receives facts from Express and returns computations; Redis caches searches; a worker process expires holds, reconciles payments and sends the e-mail outbox. Full diagrams: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Important business rules and where they are enforced

| Rule | Enforcement |
|---|---|
| No double booking of the last unit | Per-night inventory rows locked `FOR UPDATE` in date order + `CHECK (booked + held <= total)` |
| Inventory held during checkout | `POST /holds` moves units to `held_units` for 10 min |
| Expired holds release inventory | Worker + API sweeper (`SKIP LOCKED`); unpaid reservation → `expired` |
| Confirm only after successful payment | Held → booked conversion happens in the same transaction as the successful payment result |
| Payment failure never confirms | Reservation → `payment_failed`, hold kept for retry until expiry |
| Cancellation updates booking + inventory | One transaction; `inventory_applied` flag prevents double release |
| Refund status recorded | `refunds` table with state machine `pending → processing → completed | failed`, webhook + manual updates, audit log |
| Duplicate bookings/payments safe | Idempotency keys on holds and payments, one reservation per hold, webhook event de-dup, unique refund per payment/reason |
| Users see only their bookings | Ownership check, 404 for others; staff scoped by role; managers by property ownership |
| Managers manage only their properties | Every manager query scoped by `manager_id` (admins exempt) |

Inventory consistency strategy and double-booking prevention are explained step by step in [ARCHITECTURE.md › Inventory consistency strategy](docs/ARCHITECTURE.md#inventory-consistency-strategy-how-double-booking-is-prevented).

## Mocked integrations

| Integration | What it is here | Real-world replacement |
|---|---|---|
| **Payments — MockPay sandbox** (`backend/src/integrations/paymentGateway.js`) | In-process simulation: test cards, idempotency keys, HMAC-signed asynchronous webhooks (optionally duplicated), ambiguous timeouts, refunds. **No real provider, no real money.** State is in memory and resets when the API restarts. | Razorpay / Stripe test mode behind the same adapter interface |
| **E-mail** (`emailAdapter.js`) | Writes messages to the log (optionally a file) via a transactional outbox drained by the worker. Nothing is actually sent. | SMTP / SES / SendGrid |
| **Hotel inventory provider** (`inventoryProvider.js`) | Mock channel manager returning deterministic stop-sell nights, with `down`/`slow` modes for outage drills. | Real channel-manager API |
| **Geocoding** (`geocoder.js`) | Offline gazetteer of the seeded cities. | Google / Mapbox / Nominatim |
| **Maps** | OpenStreetMap public embed (no key). Falls back to the address text when coordinates are missing. | — (real, but third-party) |
| **Images** | Unsplash URLs; the UI shows a neutral placeholder if an image can't load. | Own media storage |

## Known limitations

* **Not deployed**, no Git history, no CI run — by instruction. Deployment requirements are documented in [DEPLOYMENT.md](docs/DEPLOYMENT.md); the CI workflow is in `.github/workflows/ci.yml` but has never executed. Assessments 10, 11 and 14 are therefore *prepared*, not completed.
* **Docker images were not built or run in the development environment** (the base images could not be pulled — container registries were blocked from that environment). `docker compose config` validates, and every service was run natively with the same commands and ports; please run `docker compose up --build` as the first check.
* MockPay keeps provider-side state in memory, so a payment stuck in `initiated` across an API restart reconciles to "failed / not found".
* Search loads up to 500 matching properties and ranks them in the pricing service — fine for this catalogue, would need SQL-side pagination at scale.
* No browser E2E suite (Playwright) and no load test; UI was verified manually with headless Chrome.
* Currency is INR for every property (international taxes use synthetic flat rates; not tax advice). Stay dates are hotel-local calendar dates; cancellation deadlines use the property's time zone.
* Images and the map need internet access in the browser.

## Project structure

```
tripsphere/
├── backend/            Express API, worker, migrations, seed, Jest tests, OpenAPI spec
├── pricing-service/    FastAPI pricing/search/analytics, Pytest, benchmark, sample I/O
├── frontend/           Next.js app (traveler site + manager/support/admin portals), Vitest
├── postman/            Postman collection (+ generator script)
├── docs/               Architecture, RCAs, deployment, Git workflow, coverage, test results, screenshots
├── .github/workflows/  CI pipeline (prepared, not executed)
├── docker-compose.yml
└── .env.example
```
