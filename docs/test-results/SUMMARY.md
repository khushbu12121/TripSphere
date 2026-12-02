# Test run summary — 02 Dec 2026 12:59 IST

| Suite | Result | File |
|---|---|---|
| Backend Jest + Supertest (10 files) | 63 passed / 63 | backend-jest.txt |
| Pricing service Pytest | 25 passed / 25 | pricing-pytest.txt |
| Pricing benchmark | 2,000 random quotes reconciled exactly, p95 ≈ 0.13 ms | pricing-pytest.txt |
| Frontend Vitest + RTL | 11 passed / 11 | frontend-vitest.txt |
| Postman collection via newman (live local stack) | 43 requests, 53/53 assertions | postman-newman.txt |
| Frontend tsc / eslint / next build | clean / 0 errors (5 warnings) / success | — |

Also verified with headless Chrome against the running stack: search → hold → declined card → successful payment → confirmation; provider-timeout card → "confirming" state → confirmed; free cancellation → refund processing → completed by webhook; all manager / support / admin pages render without console errors.
