# TripSphere — Travel Search, Hotel Inventory & Reservation Platform

TripSphere is a full-stack hotel booking and reservation management platform designed to simplify the complete travel booking lifecycle. Travelers can search destinations, explore properties, compare rooms and rate plans, temporarily hold rooms during checkout, make sandbox payments, manage cancellations and refunds, and view their itineraries.

The platform also provides dedicated portals for property managers, booking support agents, and administrators to manage hotel listings, room inventory, reservations, customer support operations, and platform analytics.

> **Project 11 — TripSphere**  
> Technical Skills Evaluation Cohort  
> All application data is synthetic. Payment, email, channel-manager, and geocoding integrations are mocked for assessment and demonstration purposes.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4 |
| Data Fetching & UI | TanStack Query, Recharts |
| Backend API | Node.js 22, Express 5, PostgreSQL (`pg`), Zod |
| Authentication | JWT, rotating refresh tokens, role-based access control |
| Pricing & Search | Python 3.12, FastAPI, Pydantic v2, Decimal arithmetic |
| Database | PostgreSQL 16 |
| Caching | Redis 7 |
| Testing | Jest, Supertest, Pytest, Vitest, React Testing Library, Postman/Newman |
| Infrastructure | Docker, Docker Compose |
| CI/CD & Security | GitHub Actions, Trivy container image scanning |

## Key Features

### Traveler Portal
- Search hotels by destination, dates, guests, and availability.
- Explore property details, room types, amenities, and rate plans.
- View pricing, taxes, discounts, and promotional offers.
- Hold rooms for 10 minutes during checkout.
- Complete bookings through simulated sandbox payments.
- View reservations, booking status, and travel itineraries.
- Request cancellations and track refund status.

### Property Manager Portal
- Manage assigned hotel properties and listings.
- Manage room types, rate plans, and availability.
- Monitor reservations and property-level activity.
- Access property-specific management information.

### Booking Support Portal
- Review booking and payment issues.
- Handle cancellation requests.
- Review and process refund workflows.
- Track reservation-related support activities.

### Administrator Portal
- Manage users, properties, and platform operations.
- Access platform-level analytics.
- Monitor reservation and operational information.

## Architecture

TripSphere follows a modular full-stack architecture:

- **Next.js frontend:** Provides the traveler experience and role-specific management portals.
- **Express API:** Handles authentication, authorization, reservations, inventory, payments, and business rules.
- **FastAPI pricing service:** Provides stateless pricing calculations, search ranking, and analytics.
- **PostgreSQL:** Acts as the primary system of record.
- **Redis:** Supports search caching.
- **Background worker:** Handles hold expiration, payment reconciliation, and email outbox processing.

The Express API owns transactional business operations, while the FastAPI service handles pricing and search computations.

Detailed architecture, database ER diagrams, and booking flow diagrams are available in `docs/ARCHITECTURE.md`.

## Booking Consistency and Security

A major focus of TripSphere is preventing double bookings and maintaining reservation consistency.

| Requirement | Implementation |
|---|---|
| Prevent double booking | PostgreSQL row-level locking using `FOR UPDATE` |
| Inventory protection | Database constraint: `booked + held <= total` |
| Temporary room holds | 10-minute hold expiration |
| Expired hold handling | Background worker and API sweeper |
| Payment confirmation | Reservation confirmation only after successful payment |
| Payment failure | Failed payment does not confirm a reservation |
| Idempotency | Idempotency keys for holds and payments |
| Duplicate webhooks | Event deduplication |
| Refund processing | Refund state machine and transaction tracking |
| Access control | Role-based and resource-level authorization |
| Auditability | Reservation and operational audit records |

The backend tests also cover concurrent booking attempts, payment reconciliation, cancellation workflows, and database consistency checks.

## Demo Accounts

All demo accounts use the following password:

`Password@123`

| Role | Email | Portal |
|---|---|---|
| Traveler | traveler@tripsphere.dev | My Trips |
| Traveler | traveler2@tripsphere.dev | My Trips |
| Property Manager | manager@tripsphere.dev | `/manager` |
| Property Manager | manager2@tripsphere.dev | `/manager` |
| Booking Support | support@tripsphere.dev | `/support` |
| Administrator | admin@tripsphere.dev | `/admin` |

The sign-in page also provides one-click demo account access.

### Sandbox Payment Cards

Use any future expiry date and any CVC.

| Card Number | Expected Result |
|---|---|
| `4242 4242 4242 4242` | Payment succeeds and booking is confirmed |
| `4000 0000 0000 0002` | Payment declined; retry is allowed |
| `4000 0000 0000 9995` | Insufficient funds |
| `4000 0000 0000 0119` | Simulated timeout followed by reconciliation |

### Promotional Codes

- `WELCOME10` — 10% discount, capped at ₹2,000.
- `FESTIVE500` — ₹500 discount on bookings of ₹5,000 or more.

## Running the Project with Docker

### Prerequisites
- Docker Desktop
- Docker Compose v2

### Setup

```bash
# Clone the repository
git clone https://github.com/khushbu12121/TripSphere.git
cd TripSphere

# Create environment configuration
cp .env.example .env

# Update the environment variables and secrets
# Build and start all services
docker compose up --build -d

# Check service status
docker compose ps
```

Wait until the API and frontend services report healthy status.

### Application URLs

| Service | URL |
|---|---|
| Web Application | http://localhost:3110 |
| Backend API | http://localhost:4110/api/v1 |
| Swagger API Documentation | http://localhost:4110/api/docs |
| OpenAPI JSON | http://localhost:4110/api/docs.json |
| API Health | http://localhost:4110/health |
| API Readiness | http://localhost:4110/health/ready |
| API Metrics | http://localhost:4110/metrics |
| Pricing Service | http://localhost:8110 |
| Pricing API Documentation | http://localhost:8110/docs |

PostgreSQL and Redis are exposed locally on ports `5442` and `6389`, respectively.

The ports are offset to avoid conflicts with other development projects.

### Useful Docker Commands

```bash
# View running services
docker compose ps

# Follow API and worker logs
docker compose logs -f api worker

# View logs for all services
docker compose logs -f

# Stop services without deleting database data
docker compose down

# Stop services and delete database volumes
docker compose down -v
```

The seed service initializes an empty database with synthetic demo data. Restarting the stack does not intentionally reset existing bookings.

## Testing and Quality Assurance

TripSphere includes automated tests across the backend, pricing service, and frontend.

| Test Suite | Coverage | Result |
|---|---|---|
| Backend API — Jest + Supertest | Authentication, bookings, payments, security, consistency, incidents | **63 / 63 passed** |
| Pricing Service — Pytest | Pricing engine and search functionality | **25 / 25 passed** |
| Frontend — Vitest + RTL | Frontend component and interaction tests | **11 / 11 passed** |
| Pricing Benchmark | 2,000 randomized pricing calculations | Exact reconciliation; p95 approximately 0.13 ms |
| Postman/Newman | API workflow and integration assertions | **53 / 53 assertions passed** |
| TypeScript | Frontend type checking | Passed |
| Frontend Lint | ESLint | 0 errors, 5 `no-explicit-any` warnings |
| Production Build | Next.js build | Passed |

Backend tests cover:
- Authentication and refresh-token rotation.
- Role-based and resource-level authorization.
- Property and room management.
- Search filters and guest capacity.
- Complete reservation workflows.
- Concurrent booking protection, including a 12-way race test.
- Expired room holds and inventory release.
- Payment failures and duplicate payment requests.
- Duplicate webhook handling and payment reconciliation.
- Cancellation and refund state transitions.
- Pricing-service and channel-manager failure scenarios.
- Database consistency and invariant checks.

Playwright browser E2E automation is not included. UI workflows were manually exercised during development using scripted headless Chrome.

Test outputs and supporting evidence are available in `docs/test-results/`.

## Docker, CI/CD and Security

The project includes Dockerfiles for the frontend, backend, and pricing service, along with a Docker Compose configuration for the application stack.

A GitHub Actions workflow is configured at:

`.github/workflows/ci.yml`

The workflow includes:
- Pricing service checks.
- Backend tests.
- Frontend tests and build.
- Docker image builds.
- Trivy vulnerability scanning.
- A staging deployment placeholder.

**CI/CD status:** The GitHub Actions workflow has been executed successfully. The pricing, backend, frontend, and image security jobs passed in the successful run.

Trivy scanning is configured to check HIGH and CRITICAL vulnerabilities in container images. The pricing image was rebuilt with updated system packages, and its latest local scan reported no HIGH or CRITICAL findings.

The `deploy-staging` job is currently a placeholder. The application has not been deployed to a production or staging hosting environment.

## Environment Variables

The root `.env` file is used by Docker Compose. Refer to `.env.example` for the configuration template.

Important variables include:

| Variable | Purpose |
|---|---|
| `POSTGRES_USER` | PostgreSQL username |
| `POSTGRES_PASSWORD` | PostgreSQL password |
| `POSTGRES_DB` | Database name |
| `JWT_ACCESS_SECRET` | Access-token signing secret |
| `JWT_REFRESH_SECRET` | Refresh-token signing secret |
| `PAYMENT_WEBHOOK_SECRET` | MockPay webhook HMAC secret |
| `HOLD_TTL_MINUTES` | Room hold duration |
| `LOG_LEVEL` | Application logging level |

The backend also supports database, Redis, pricing-service, CORS, cookie-security, worker, and mock integration configuration.

Never commit real `.env` secrets to GitHub.

## Database and Seed Data

PostgreSQL is the primary database and stores application and reservation records.

- Database schema: `backend/src/db/migrations/001_init.sql`
- Migration tracking: `schema_migrations`
- Seed implementation: backend database seed scripts.

The synthetic seed dataset includes:
- Demo users across four roles.
- Multiple hotel properties and destinations.
- Room types and rate plans.
- Seasonal rates and nightly inventory.
- Reservations in different lifecycle states.
- Payments, itineraries, and notifications.

The seed data is designed to support functional demonstrations and booking workflow testing.

## Mocked Integrations

| Integration | Current Implementation | Possible Real Integration |
|---|---|---|
| Payments | MockPay sandbox with simulated cards, webhooks, and refunds | Razorpay / Stripe |
| Email | Transactional outbox and log-based email adapter | SMTP / SES / SendGrid |
| Hotel Inventory | Mock channel manager with outage simulation | Real channel-manager API |
| Geocoding | Offline gazetteer for seeded cities | Google Maps / Mapbox / Nominatim |
| Maps | OpenStreetMap public embed | Third-party map provider |
| Images | Unsplash image URLs with placeholders | Dedicated media storage |

These integrations are intentionally mocked. No real payments are processed and no real emails are sent.

## Known Limitations

- The application is not deployed to a public production environment.
- The staging deployment workflow is currently a placeholder.
- Payment provider state is stored in memory and resets when the API restarts.
- Search ranking is suitable for the synthetic catalogue; larger datasets would require database-level pagination and optimization.
- Playwright browser E2E automation and load testing are not included.
- Currency is INR across the synthetic property dataset.
- Images and map embeds require browser internet access.

## Project Structure

```text
tripsphere/
│
├── backend/
│   ├── src/
│   │   ├── db/
│   │   ├── integrations/
│   │   ├── routes/
│   │   └── ...
│   └── tests/
│
├── pricing-service/
│   ├── app/
│   ├── requirements.txt
│   └── ...
│
├── frontend/
│   ├── app/
│   ├── components/
│   └── ...
│
├── postman/
│   └── TripSphere.postman_collection.json
│
├── docs/
│   ├── screenshots/
│   ├── test-results/
│   ├── ARCHITECTURE.md
│   ├── INCIDENTS.md
│   ├── DEPLOYMENT.md
│   ├── GIT_WORKFLOW.md
│   └── ASSESSMENT_COVERAGE.md
│
├── .github/
│   └── workflows/
│       └── ci.yml
│
├── docker-compose.yml
├── .env.example
└── README.md
```

## Project Documentation

Additional technical documentation is available in the repository:

- `docs/ARCHITECTURE.md` — System architecture, database ER diagrams, booking flows, and inventory consistency.
- `docs/INCIDENTS.md` — Incident scenarios and root-cause analyses.
- `docs/DEPLOYMENT.md` — Deployment architecture and instructions.
- `docs/GIT_WORKFLOW.md` — Git collaboration and workflow documentation.
- `docs/ASSESSMENT_COVERAGE.md` — Technical assessment requirement coverage.
- `docs/test-results/` — Automated test outputs.
- `docs/screenshots/` — Application screenshots and demonstration evidence.
- `pricing-service/README.md` — Pricing service documentation.

---

**TripSphere — A full-stack travel booking platform focused on reservation consistency, secure access control, payment workflows, and reliable hotel inventory management.**