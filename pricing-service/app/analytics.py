"""Destination analytics: bookings, revenue, ADR, lead time, cancellation rate and occupancy per city."""
from __future__ import annotations

from collections import defaultdict
from decimal import Decimal

from .money import ZERO, fmt, q
from .schemas import DestinationAnalyticsRequest, DestinationAnalyticsResponse, DestinationStats

REVENUE_STATUSES = {"confirmed", "checked_in", "completed", "no_show"}
CANCELLED_STATUSES = {"cancelled"}


def destination_analytics(req: DestinationAnalyticsRequest) -> DestinationAnalyticsResponse:
    groups: dict[str, list] = defaultdict(list)
    for r in req.reservations:
        groups[r.city].append(r)
    capacity = {c.city: c.room_nights_available for c in req.capacity}

    stats = []
    tot_rev, tot_bookings, tot_nights = ZERO, 0, 0
    for city in sorted(set(groups) | set(capacity)):
        rows = groups.get(city, [])
        revenue_rows = [r for r in rows if r.status in REVENUE_STATUSES]
        cancelled = sum(1 for r in rows if r.status in CANCELLED_STATUSES)
        decided = len(revenue_rows) + cancelled
        revenue = q(sum((r.total_amount for r in revenue_rows), ZERO))
        room_nights = sum(r.nights * r.units for r in revenue_rows)
        lead = [(r.check_in - r.created_at.date()).days for r in revenue_rows]
        cap = capacity.get(city)
        stats.append(
            DestinationStats(
                city=city,
                bookings=len(rows),
                confirmed_bookings=len(revenue_rows),
                cancelled_bookings=cancelled,
                cancellation_rate_pct=fmt(Decimal(cancelled * 100) / decided) if decided else "0.00",
                revenue=fmt(revenue),
                room_nights=room_nights,
                adr=fmt(revenue / room_nights) if room_nights else "0.00",
                avg_lead_time_days=f"{(Decimal(sum(lead)) / len(lead)).quantize(Decimal('0.1'))}" if lead else "0.0",
                occupancy_pct=fmt(Decimal(room_nights * 100) / cap) if cap else None,
            )
        )
        tot_rev += revenue
        tot_bookings += len(rows)
        tot_nights += room_nights

    stats.sort(key=lambda s: -Decimal(s.revenue))
    return DestinationAnalyticsResponse(
        destinations=stats,
        totals={"revenue": fmt(tot_rev), "bookings": str(tot_bookings), "room_nights": str(tot_nights)},
    )
