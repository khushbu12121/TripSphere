"""Small correctness + performance benchmark for the pricing engine.

Run: python bench.py
 * Correctness: 2,000 random quotes — asserts line items always reconcile to the total exactly.
 * Performance: reports mean / p95 latency of the in-process quote() call.
"""
import random
import statistics
import time
from datetime import date, timedelta
from decimal import Decimal

from app.pricing import quote
from app.schemas import QuoteRequest

random.seed(42)
lat = []
for i in range(2000):
    n = random.randint(1, 14)
    start = date(2027, 1, 1) + timedelta(days=random.randint(0, 300))
    nights = [{"date": (start + timedelta(days=k)).isoformat(),
               "base_rate": f"{random.randint(1500, 25000)}.{random.randint(0, 99):02d}",
               "occupancy_ratio": f"{random.random():.2f}"} for k in range(n)]
    req = QuoteRequest(check_in=start, check_out=start + timedelta(days=n), units=random.randint(1, 3),
                       guests=random.randint(1, 6), extra_guest_fee="750.00", nights=nights,
                       rate_plan={"name": "x", "discount_pct": random.choice(["0", "10", "15"]), "extra_per_night": random.choice(["0", "650.00"])},
                       promo_code=random.choice([None, "WELCOME10", "FESTIVE500"]),
                       seasonal_rates=[{"name": "Peak", "start_date": "2027-03-01", "end_date": "2027-05-31", "multiplier": "1.3"}])
    t = time.perf_counter()
    r = quote(req)
    lat.append((time.perf_counter() - t) * 1000)
    assert Decimal(r.subtotal) - Decimal(r.discount_total) + Decimal(r.plan_extras_total) == Decimal(r.taxable_amount)
    assert Decimal(r.taxable_amount) + Decimal(r.tax.amount) == Decimal(r.total)
    assert sum(Decimal(d.amount) for d in r.discounts) == Decimal(r.discount_total)

lat.sort()
print(f"2000 quotes reconciled exactly. mean={statistics.mean(lat):.3f}ms p95={lat[int(len(lat)*0.95)]:.3f}ms max={lat[-1]:.3f}ms")
