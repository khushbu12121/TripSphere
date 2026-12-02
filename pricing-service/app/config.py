"""Configurable pricing rules. Values here are synthetic/demo defaults and documented in the README."""
from decimal import Decimal

# Occupancy-based uplift: first matching threshold (ratio >= threshold) wins.
OCCUPANCY_RULES = [
    (Decimal("0.85"), Decimal("15")),  # very high demand: +15%
    (Decimal("0.65"), Decimal("8")),   # high demand: +8%
]

# Length-of-stay discounts: first matching (nights >= min) wins.
LENGTH_OF_STAY_RULES = [
    (7, Decimal("10"), "Weekly stay discount"),
    (4, Decimal("5"), "Extended stay discount"),
]

# Promo codes: percent (with optional cap) or flat amount (with optional minimum spend)
PROMO_CODES = {
    "WELCOME10": {"type": "percent", "value": Decimal("10"), "cap": Decimal("2000.00"), "label": "Welcome offer 10%"},
    "FESTIVE500": {"type": "flat", "value": Decimal("500.00"), "min_spend": Decimal("5000.00"), "label": "Festive ₹500 off"},
}

# Indian GST on hotel accommodation is slabbed on the per-unit-per-night value.
# Defaults follow the rationalised slabs (5% up to ₹7,500, 18% above); keep configurable.
GST_SLABS = [
    (Decimal("7500.00"), Decimal("5")),
    (None, Decimal("18")),
]
