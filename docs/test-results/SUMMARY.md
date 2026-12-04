# TripSphere Test Run Summary

## Latest verification — 05 Dec 2026

| Suite | Result | Notes |
|---|---|---|
| Backend Jest + Supertest | **67/67 passed** | 10 suites; includes 4 deterministic timezone/cancellation-boundary tests |
| Focused Assessment 12 pricing tests | **8/8 passed** | Existing pricing tests plus hotel-local timezone and cancellation-boundary cases |
| Focused Assessment 12/15 regression group | **25/25 passed** | incidents, consistency, payments and cancellation suites |

Detailed output:
- `backend-jest.txt`
- `assessment-12-15-verification.txt`

## Previously recorded project verification

The following results were recorded in the earlier project verification run. They were not rerun as part of the 05 Dec backend-only verification.

| Suite | Previously recorded result | File |
|---|---|---|
| Pricing service Pytest | 25 passed / 25 | `pricing-pytest.txt` |
| Pricing benchmark | 2,000 random quotes reconciled exactly; p95 approximately 0.13 ms | `pricing-pytest.txt` |
| Frontend Vitest + React Testing Library | 11 passed / 11 | `frontend-vitest.txt` |
| Postman/Newman against local stack | 43 requests; 53/53 assertions | `postman-newman.txt` |
| Frontend type check / lint / production build | Type check and build passed; lint had 0 errors and 5 warnings | Earlier project record |

GitHub Actions Run #5 separately showed successful pricing-service, backend, frontend and image jobs. The deploy-staging job was skipped; no deployment is claimed.
