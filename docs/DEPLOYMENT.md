# Deployment notes (Assessment 14 — prepared, **not deployed**)

The application was **not deployed** as part of this submission (by instruction). This document describes what a production deployment requires so the stack is deployment-ready.

## Target topology

```mermaid
flowchart LR
  U[Users] -->|HTTPS 443| RP[Reverse proxy<br/>Caddy / Nginx + Let's Encrypt]
  RP -->|/| WEB[web :3110]
  RP -->|/api/*| API[api :4110]
  API --> PS[pricing :8110]
  API --> PG[(PostgreSQL<br/>private network only)]
  API --> RD[(Redis<br/>private network only)]
  W[worker] --> PG
```

* One cloud VM (e.g. 2 vCPU / 4 GB) running the same `docker-compose.yml`, or managed Postgres/Redis with the containers on a VM / container service.
* **Only the reverse proxy is public.** Compose already binds every port to `127.0.0.1`; in production remove the `ports:` entries for postgres, redis, pricing and api entirely.
* DNS: `A` record for `tripsphere.example.com` → VM. HTTPS via Caddy (automatic certificates) or Nginx + certbot. Set `COOKIE_SECURE=true` and `CORS_ORIGINS=https://tripsphere.example.com`.

Example Caddyfile:

```
tripsphere.example.com {
  encode gzip
  handle /api/* { reverse_proxy api:4110 }
  handle { reverse_proxy web:3110 }
}
```

## Environment separation

| | local | staging | production |
|---|---|---|---|
| Config source | `.env` from `.env.example` | CI secrets → `.env` on host | secret manager / CI environment secrets |
| Database | compose volume | separate DB, nightly copy of anonymised data | managed Postgres, PITR enabled |
| Payments | MockPay sandbox | MockPay or real provider **test mode** | real provider (requires replacing `integrations/paymentGateway.js`) |
| Seed | `--if-empty` synthetic data | synthetic | **never** (`seed` service removed) |
| Logs | stdout | stdout → log shipper | stdout → log shipper, 30-day retention |

## Backups & restore

```bash
# nightly (cron on the host)
docker compose exec -T postgres pg_dump -U tripsphere -Fc tripsphere > backups/tripsphere-$(date +%F).dump
# restore drill (staging)
docker compose exec -T postgres pg_restore -U tripsphere -d tripsphere --clean < backups/tripsphere-YYYY-MM-DD.dump
```

Keep 14 daily + 8 weekly copies off-host (object storage). Run the restore drill monthly and record it.

## Monitoring

* Uptime check on `https://…/api/../health/ready` (API) and `/` (web).
* Scrape `GET /metrics` (Prometheus) — alert on 5xx rate, `tripsphere_payments_failed_total` spikes, refunds stuck in `failed`/`processing` (SQL check), `job_runs` failures, and pricing-service fallback usage (`pricingService.ok=false` in `/admin/overview`).
* Graceful shutdown is implemented (SIGTERM drains HTTP and closes pools), so rolling restarts are safe.

## Release process

Tag `vX.Y.Z` → CI builds and scans images → `deploy-staging` job (protected GitHub environment with required reviewers) → smoke test with the Postman collection (`newman run postman/TripSphere.postman_collection.json --env-var baseUrl=https://staging…/api/v1`) → promote the same images to production.

## Before a real launch

Replace the mocks (payments, e-mail, channel manager), add a privacy/compliance review, and load-test the hold endpoint. See the README's *Known limitations*.
