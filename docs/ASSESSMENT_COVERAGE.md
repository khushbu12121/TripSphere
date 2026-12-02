# Assessment coverage (honest status)

Legend: **Done** = implemented, tested and runnable locally · **Prepared** = configuration/documentation written but the activity itself was not performed (by instruction) · **Partial** = implemented with a stated gap.

| # | Assessment | Status | Evidence |
|---|---|---|---|
| 01 | Travel frontend | **Done** | Destination search, filters, sort, property details with gallery/map/policies, room & rate selection, date pickers, 10-min hold checkout with countdown, guest form, sandbox payment, confirmation, My bookings, booking detail + itinerary + cancellation, itineraries, profile; manager, support and admin portals. Vitest suite (11). Screenshots in `docs/screenshots/`. Gap: no Playwright suite. |
| 02 | Booking backend APIs | **Done** | Search, availability, holds, reservations, payments, webhook, cancellation, refunds, itineraries, notifications, manager inventory. `backend/tests/*.test.js`, Swagger. |
| 03 | Reservation database | **Done** | `001_init.sql`: 21 tables, CHECK/UNIQUE/partial indexes, date-based inventory, holds, payment references, cancellation policy per property, migrations + seed. |
| 04 | Booking security | **Done** | JWT + rotating refresh tokens with reuse detection, RBAC, ownership checks (404 on foreign IDs/references), manager scoping, payment status only from gateway/webhook/reconciliation, signed webhooks, redacted logs. `auth.test.js`, `rbac.test.js`, `payments.test.js`. |
| 05 | Python pricing engine | **Done** | `pricing-service/app/pricing.py`, `Decimal` + ROUND_HALF_UP, configurable rules, sample I/O, benchmark, 13 pricing tests + parity tests from Express. |
| 06 | FastAPI search/recommendation | **Done** | Availability aggregation, ranking with documented assumptions, destination analytics; 8 tests; used by Express search, availability and admin analytics. |
| 07 | Reservation consistency engine | **Done** | Row-locked holds, expiry sweeper (`SKIP LOCKED`), confirmation-on-payment, cancellation release, DB constraint; 12-way concurrency test and invariant audit. |
| 08 | Travel integrations | **Done (mocked)** | MockPay sandbox with signed/duplicated webhooks, timeouts, reconciliation; mock e-mail outbox; mock channel manager with outage modes; mock geocoder; OpenStreetMap embed. Clearly labelled as mocks — no real third-party integration. |
| 09 | Docker travel stack | **Partial** | Dockerfiles for web, API/worker, pricing; Compose with Postgres, Redis, health checks, start ordering, persistent volumes, localhost-only ports, `.env.example`. `docker compose config` validates. **Images were not built/run** in the build environment (container registries were unreachable, so base images could not be pulled); every service was verified natively with the same ports and env. |
| 10 | Git collaboration | **Prepared** | `docs/GIT_WORKFLOW.md` (branching, protection, CODEOWNERS for booking-state code, Conventional Commits, tags). No Git operations performed. |
| 11 | Travel CI/CD | **Prepared** | `.github/workflows/ci.yml` (unit/integration/concurrency tests, lint, build, audit, image build + Trivy scan, approval-gated staging). Never executed. |
| 12 | Reservation testing | **Done** | Overlapping dates, back-to-back stays, time-zone cancellation boundaries, expired holds, payment failures, cancellations, duplicate callbacks, inventory invariant. 63 Jest + 25 Pytest. |
| 13 | Travel API documentation | **Done** | OpenAPI 3 at `/api/docs` (`backend/src/docs/openapi.yaml`), Postman collection run with newman (53/53 assertions), README. |
| 14 | Production deployment | **Prepared** | `docs/DEPLOYMENT.md` (topology, HTTPS proxy, private DB, environments, backups/restore drill, monitoring, release flow). Not deployed. |
| 15 | Incident simulation | **Done** | `docs/INCIDENTS.md` — five RCAs with reproduction, root cause, fix, prevention; regression tests in `incidents.test.js`, `payments.test.js`, `consistency.test.js`, `pricing.test.js`. |

Summary: 11 assessments done (08 with mocked providers, as the brief requires), 1 partial (09 — not run in Docker here), 3 prepared but intentionally not performed (10, 11, 14). The project should **not** be described as having all 15 assessments fully completed.
