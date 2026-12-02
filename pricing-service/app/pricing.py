"""Pricing engine: seasonal rates, occupancy pricing, discounts, taxes and cancellation fees.

Order of operations (documented in README):
 1. nightly rate  = price_override OR base_rate × seasonal multiplier (highest matching season)
 2. occupancy uplift applied to the nightly rate (configurable thresholds)
 3. room_subtotal = Σ nightly rate × units
 4. extra-guest fees for guests above base_occupancy × units, per night
 5. discounts on room charges: rate-plan %, length-of-stay %, promo code (capped / min spend)
 6. plan extras (e.g. breakfast) per unit per night — not discounted
 7. tax on (subtotal − discounts + extras); Indian GST slab chosen by per-unit-per-night value
Every intermediate amount is quantised to 2dp (ROUND_HALF_UP) so line items sum exactly to the total.
"""
from __future__ import annotations

from decimal import Decimal

from . import config
from .money import ZERO, fmt, pct, q


def _p(d: Decimal) -> str:
    """Human percent without trailing zeros or exponent (10.00 -> '10')."""
    return format(Decimal(d).normalize(), "f")
from .schemas import (
    CancellationFeeRequest,
    CancellationFeeResponse,
    DiscountLine,
    NightlyLine,
    QuoteRequest,
    QuoteResponse,
    TaxLine,
)


class PricingError(ValueError):
    pass


def _season_for(day, seasons):
    matching = [s for s in seasons if s.start_date <= day <= s.end_date]
    if not matching:
        return None
    return max(matching, key=lambda s: s.multiplier)


def _occupancy_pct(ratio: Decimal) -> Decimal:
    for threshold, uplift in config.OCCUPANCY_RULES:
        if ratio >= threshold:
            return uplift
    return Decimal("0")


def _gst_rate(per_unit_night: Decimal) -> Decimal:
    for ceiling, rate in config.GST_SLABS:
        if ceiling is None or per_unit_night <= ceiling:
            return rate
    return config.GST_SLABS[-1][1]


def quote(req: QuoteRequest) -> QuoteResponse:
    nights = sorted(req.nights, key=lambda n: n.date)
    n_nights = len(nights)
    lines: list[NightlyLine] = []
    room_subtotal = ZERO

    for night in nights:
        season = _season_for(night.date, req.seasonal_rates)
        multiplier = season.multiplier if season else Decimal("1")
        if night.price_override is not None:
            rate = q(night.price_override)
            multiplier = Decimal("1")
            season_name = "Manual override"
        else:
            rate = q(night.base_rate * multiplier)
            season_name = season.name if season else None
        occ = _occupancy_pct(night.occupancy_ratio)
        if occ:
            rate = q(rate + pct(rate, occ))
        room_subtotal += rate * req.units
        lines.append(
            NightlyLine(
                date=night.date,
                base_rate=fmt(night.base_rate),
                season=season_name,
                seasonal_multiplier=f"{multiplier:.3f}",
                occupancy_adjustment_pct=f"{occ:.2f}",
                rate=fmt(rate),
            )
        )
    room_subtotal = q(room_subtotal)

    extra_guests = max(0, req.guests - req.base_occupancy * req.units)
    extra_guest_total = q(req.extra_guest_fee * extra_guests * n_nights)
    subtotal = q(room_subtotal + extra_guest_total)

    discounts: list[DiscountLine] = []
    remaining = subtotal
    if req.rate_plan.discount_pct > 0:
        amt = pct(subtotal, req.rate_plan.discount_pct)
        discounts.append(DiscountLine(code="RATE_PLAN", label=f"{req.rate_plan.name} ({_p(req.rate_plan.discount_pct)}% off)", amount=fmt(amt)))
        remaining -= amt
    for min_nights, percent, label in config.LENGTH_OF_STAY_RULES:
        if n_nights >= min_nights:
            amt = pct(remaining, percent)
            discounts.append(DiscountLine(code="LENGTH_OF_STAY", label=f"{label} ({percent}%)", amount=fmt(amt)))
            remaining -= amt
            break

    warnings: list[str] = []
    if req.promo_code:
        promo = config.PROMO_CODES.get(req.promo_code)
        if not promo:
            warnings.append(f"Promo code {req.promo_code} is not valid and was ignored")
        elif promo["type"] == "percent":
            amt = pct(remaining, promo["value"])
            if promo.get("cap") is not None:
                amt = min(amt, promo["cap"])
            discounts.append(DiscountLine(code=req.promo_code, label=promo["label"], amount=fmt(amt)))
            remaining -= amt
        else:
            if remaining >= promo.get("min_spend", ZERO):
                amt = min(promo["value"], remaining)
                discounts.append(DiscountLine(code=req.promo_code, label=promo["label"], amount=fmt(amt)))
                remaining -= amt
            else:
                warnings.append(f"Promo code {req.promo_code} requires a minimum spend of {fmt(promo['min_spend'])}")

    discount_total = q(sum((Decimal(d.amount) for d in discounts), ZERO))
    plan_extras_total = q(req.rate_plan.extra_per_night * req.units * n_nights)
    taxable = q(subtotal - discount_total + plan_extras_total)

    if req.tax.type == "IN_GST":
        per_unit_night = q(taxable / (req.units * n_nights))
        rate_pct = _gst_rate(per_unit_night)
        label = f"GST {_p(rate_pct)}%"
    elif req.tax.type == "flat":
        rate_pct = req.tax.rate_pct
        label = f"Taxes & fees {_p(rate_pct)}%"
    else:
        rate_pct = Decimal("0")
        label = "No tax"
    tax_amount = pct(taxable, rate_pct)
    total = q(taxable + tax_amount)

    return QuoteResponse(
        currency=req.currency.upper(),
        nights=n_nights,
        units=req.units,
        guests=req.guests,
        nightly=lines,
        room_subtotal=fmt(room_subtotal),
        extra_guest_total=fmt(extra_guest_total),
        plan_extras_total=fmt(plan_extras_total),
        subtotal=fmt(subtotal),
        discounts=discounts,
        discount_total=fmt(discount_total),
        taxable_amount=fmt(taxable),
        tax=TaxLine(label=label, rate_pct=f"{rate_pct:.2f}", amount=fmt(tax_amount)),
        total=fmt(total),
        average_nightly_rate=fmt(q(room_subtotal / (n_nights * req.units))),
        warnings=warnings,
    )


def cancellation_fee(req: CancellationFeeRequest) -> CancellationFeeResponse:
    total = q(req.total_amount)
    hours = Decimal((req.check_in_at - req.cancel_at).total_seconds()) / Decimal(3600)
    hours_str = f"{hours.quantize(Decimal('0.1'))}"

    if hours <= 0:
        fee, policy = total, "after_check_in"
        why = "Cancellation after the check-in time is charged in full."
    elif not req.is_refundable:
        fee, policy = total, "non_refundable"
        why = "Non-refundable rate: the full amount is retained."
    elif hours >= req.free_cancel_hours:
        fee, policy = ZERO, "free_cancellation"
        why = f"Cancelled at least {req.free_cancel_hours}h before check-in: free cancellation."
    else:
        fee, policy = pct(total, req.late_fee_pct), "late_cancellation"
        why = f"Cancelled within {req.free_cancel_hours}h of check-in: {_p(req.late_fee_pct)}% fee applies."

    return CancellationFeeResponse(
        policy_applied=policy,
        hours_before_check_in=hours_str,
        fee=fmt(fee),
        refund_amount=fmt(q(total - fee)),
        explanation=why,
    )
