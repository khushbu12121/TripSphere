"""Exact currency arithmetic. All amounts are Decimal and quantised to 2 places with ROUND_HALF_UP."""
from decimal import Decimal, ROUND_HALF_UP, getcontext

getcontext().prec = 28
CENT = Decimal("0.01")
ZERO = Decimal("0.00")


def q(value) -> Decimal:
    """Quantise to currency precision (2dp, half-up)."""
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def pct(amount: Decimal, percent: Decimal) -> Decimal:
    return q(Decimal(amount) * Decimal(percent) / Decimal(100))


def fmt(value: Decimal) -> str:
    return f"{q(value):.2f}"
