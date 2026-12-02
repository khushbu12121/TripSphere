# TripSphere pricing & search service (FastAPI)

Stateless processing service. The Express API owns all data and sends the facts each computation needs; this service returns exact, itemised results. Interactive docs at `http://localhost:8110/docs`.

| Endpoint | Purpose |
|---|---|
| `POST /v1/pricing/quote` | Seasonal rates, occupancy pricing, extra-guest fees, rate-plan / length-of-stay / promo discounts, plan extras, taxes |
| `POST /v1/pricing/cancellation-fee` | Free / late / non-refundable / after-check-in fee and refund |
| `POST /v1/search/availability` | Aggregates nightly inventory into bookable room types per property |
| `POST /v1/search/rank` | Ranks candidate properties (price, Bayesian rating, relevance) with documented assumptions |
| `POST /v1/analytics/destinations` | Bookings, revenue, ADR, lead time, cancellation rate, occupancy per city |
| `GET /health` | Liveness |

## Pricing rules (configurable in `app/config.py`)

Order of operations, every step quantised to 2 dp with `ROUND_HALF_UP` so line items always sum to the total:

1. Nightly rate = manual override, else base × highest matching seasonal multiplier.
2. Occupancy uplift on that night: ≥ 85% committed → +15%, ≥ 65% → +8%.
3. Room subtotal = Σ nightly × rooms; extra-guest fee per guest above `base_occupancy × rooms`, per night.
4. Discounts in order: rate-plan %, length of stay (7+ nights 10%, 4+ nights 5%), promo (`WELCOME10` 10% cap ₹2,000; `FESTIVE500` ₹500 off ≥ ₹5,000).
5. Plan extras (e.g. breakfast) per room per night, not discounted.
6. Tax: India GST slab chosen on per-room-per-night taxable value (≤ ₹7,500 → 5%, above → 18%; defaults reflect the rationalised slabs — verify before real use), or a flat rate for other countries.

Cancellation: refundable plans are free until `free_cancel_hours` before the hotel-local check-in time, then `late_fee_pct`; non-refundable plans and post-check-in cancellations keep 100%. Timestamps must carry a time-zone offset.

## Ranking assumptions

Price score is min–max normalised (cheaper = better); rating uses a Bayesian average (prior 3.5, weight 20 reviews) so few-review perfect scores don't dominate; relevance = 50% destination match + 50% share of requested amenities; weights 0.35 / 0.40 / 0.25; sold-out candidates excluded; ties by review count then name.

## Sample input / output

`samples/` contains request/response pairs for a quote (seasonal + occupancy + saver plan + promo + 18% GST), a late cancellation, and a ranking call. Example: 3 nights at ₹6,500 base in peak winter (×1.2) with rising occupancy → nightly ₹7,800 / ₹8,424 / ₹8,970, extra guest ₹2,400, 10% saver + capped promo, GST 18% → **₹26,944.83**.

## Run & test

```bash
pip install -r requirements-dev.txt
uvicorn app.main:app --port 8110
pytest -q          # 25 tests: pricing, rounding, discounts, taxes, fees, time zones, validation, ranking, availability, analytics
python bench.py    # 2,000 random quotes: exact reconciliation + latency (mean ≈ 0.08 ms, p95 ≈ 0.13 ms in-process)
```
