# Git collaboration plan (Assessment 10 — documented, **not executed**)

No Git operations (commits, branches, tags, pushes) were performed for this submission, by instruction. This is the workflow the repository is set up for.

## Branching

* `main` — always deployable, **protected**: PR required, 1 approving review, status checks `pricing-service`, `backend`, `frontend` must pass, no force pushes, linear history.
* Feature branches: `feat/<area>-<short-desc>` (e.g. `feat/booking-hold-expiry`), fixes `fix/…`, docs `docs/…`, incidents `hotfix/inc-03-payment-mismatch`.
* Changes to booking state (`backend/src/services/booking.js`, `services/inventory.js`, `db/migrations/`) require review from a second engineer — enforce with `CODEOWNERS`:

```
/backend/src/services/   @booking-owners
/backend/src/db/migrations/ @booking-owners
```

## Commits — Conventional Commits

```
feat(holds): release expired holds before creating a new one
fix(payments): refund duplicate successful charges automatically
test(consistency): add 12-way race for the last unit
docs(incidents): add INC-04 cancellation failure RCA
```

## Releases

Semantic versioning with annotated tags (`v1.0.0`). A tag triggers the CI image build and the approval-gated staging deploy (`.github/workflows/ci.yml`). Release notes are generated from Conventional Commit messages.

## Suggested history for this codebase

1. `chore: scaffold monorepo (backend, pricing-service, frontend)`
2. `feat(db): initial schema with inventory constraints`
3. `feat(pricing): decimal pricing engine and cancellation fees`
4. `feat(api): auth, RBAC and catalogue`
5. `feat(booking): holds, reservations and consistency engine`
6. `feat(payments): MockPay sandbox, webhooks and reconciliation`
7. `feat(web): traveler booking flow`
8. `feat(web): manager, support and admin portals`
9. `test: reservation, concurrency and incident regression suites`
10. `docs: architecture, RCA, API docs and Postman collection`
