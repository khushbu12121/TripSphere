"""Availability aggregation and ranking.

Ranking assumptions (also returned in every response):
 * price score   = 1 − (price − min) / (max − min) over the candidate set (cheaper is better; 1.0 when all equal)
 * rating score  = Bayesian average of guest_rating (prior 3.5 with weight 20 reviews) scaled to 0..1,
                   so a 5.0 with 3 reviews does not beat a 4.7 with 900 reviews
 * relevance     = 0.5 exact destination match + 0.5 share of requested amenities present
                   (1.0 when no destination/amenities requested)
 * final score   = weighted sum (default 0.35 price, 0.40 rating, 0.25 relevance), normalised by weight sum
 * properties with 0 available units are excluded; ties broken by review_count then name
"""
from __future__ import annotations

from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from .schemas import (
    AvailabilityRequest,
    AvailabilityResponse,
    PropertyAvailability,
    RankedItem,
    RankRequest,
    RankResponse,
    RoomAvailability,
)

PRIOR_MEAN = Decimal("3.5")
PRIOR_WEIGHT = Decimal("20")

ASSUMPTIONS = [
    "Cheaper properties score higher on price (min-max normalised across the result set).",
    "Ratings use a Bayesian average (prior 3.5, weight 20 reviews) to avoid over-trusting few reviews.",
    "Relevance = 50% destination match + 50% share of requested amenities.",
    "Default weights: price 0.35, rating 0.40, relevance 0.25.",
    "Sold-out properties (0 available units) are excluded from ranking.",
]


def rank(req: RankRequest) -> RankResponse:
    cands = [c for c in req.candidates if c.available_units > 0]
    if req.query.max_price is not None:
        cands = [c for c in cands if c.min_price <= req.query.max_price]
    if not cands:
        return RankResponse(ranked=[], assumptions=ASSUMPTIONS)

    prices = [c.min_price for c in cands]
    lo, hi = min(prices), max(prices)
    wanted = {a.lower() for a in req.query.amenities}
    dest = (req.query.destination or "").strip().lower()
    w = req.weights
    w_sum = (w.price + w.rating + w.relevance) or Decimal("1")

    items = []
    for c in cands:
        price_score = Decimal("1") if hi == lo else (Decimal("1") - (c.min_price - lo) / (hi - lo))
        bayes = (c.guest_rating * c.review_count + PRIOR_MEAN * PRIOR_WEIGHT) / (c.review_count + PRIOR_WEIGHT)
        rating_score = bayes / Decimal("5")
        if not dest and not wanted:
            relevance = Decimal("1")
        else:
            dest_part = Decimal("1") if not dest or dest in c.city.lower() or dest in c.name.lower() else Decimal("0")
            have = {a.lower() for a in c.amenities}
            amen_part = Decimal("1") if not wanted else Decimal(len(wanted & have)) / Decimal(len(wanted))
            relevance = (dest_part + amen_part) / 2
        score = (w.price * price_score + w.rating * rating_score + w.relevance * relevance) / w_sum
        items.append((score, c, price_score, rating_score, relevance))

    items.sort(key=lambda t: (-t[0], -t[1].review_count, t[1].name))
    ranked = [
        RankedItem(
            id=c.id,
            score=round(float(score), 4),
            components={"price": round(float(p), 4), "rating": round(float(r), 4), "relevance": round(float(rel), 4)},
        )
        for score, c, p, r, rel in items
    ]
    return RankResponse(ranked=ranked, assumptions=ASSUMPTIONS)


def aggregate_availability(req: AvailabilityRequest) -> AvailabilityResponse:
    span = (req.check_out - req.check_in).days
    nights = [req.check_in + timedelta(days=i) for i in range(span)]
    by_room: dict[tuple[str, str], dict] = defaultdict(dict)
    max_guests: dict[str, int] = {}
    for row in req.rows:
        if req.check_in <= row.stay_date < req.check_out:
            by_room[(row.property_id, row.room_type_id)][row.stay_date] = row
            max_guests[row.room_type_id] = row.max_guests

    props: dict[str, list[RoomAvailability]] = defaultdict(list)
    for (prop_id, room_id), per_day in by_room.items():
        missing = [d for d in nights if d not in per_day]
        blocked = [d for d, r in per_day.items() if r.stop_sell]
        avail = [max(0, r.total_units - r.booked_units - r.held_units) for d, r in per_day.items() if not r.stop_sell]
        min_avail = 0 if missing or blocked or not avail else min(avail)
        fits = max_guests[room_id] * req.units >= req.guests
        props[prop_id].append(
            RoomAvailability(
                room_type_id=room_id,
                min_available_units=min_avail,
                bookable=fits and min_avail >= req.units,
                missing_nights=missing,
                blocked_nights=sorted(blocked),
            )
        )
    out = [
        PropertyAvailability(property_id=pid, bookable_room_types=sum(1 for r in rooms if r.bookable), rooms=rooms)
        for pid, rooms in props.items()
    ]
    out.sort(key=lambda p: -p.bookable_room_types)
    return AvailabilityResponse(nights=span, properties=out)
