"""Pydantic request/response contracts. Money crosses the wire as strings to keep precision."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Money = Decimal  # validated as Decimal; serialised as string by the engine


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ───────────── Pricing ─────────────
class SeasonalRate(Strict):
    name: str = Field(min_length=1, max_length=80)
    start_date: date
    end_date: date
    multiplier: Decimal = Field(gt=0, le=5)

    @model_validator(mode="after")
    def _range(self):
        if self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date")
        return self


class NightInput(Strict):
    date: date
    base_rate: Money = Field(gt=0, max_digits=12, decimal_places=2)
    occupancy_ratio: Decimal = Field(default=Decimal("0"), ge=0, le=1)
    price_override: Optional[Money] = Field(default=None, gt=0, max_digits=12, decimal_places=2)


class RatePlanInput(Strict):
    name: str = "Standard"
    discount_pct: Decimal = Field(default=Decimal("0"), ge=0, le=90)
    extra_per_night: Money = Field(default=Decimal("0"), ge=0)
    min_nights: int = Field(default=1, ge=1)


class TaxInput(Strict):
    type: Literal["IN_GST", "flat", "none"] = "IN_GST"
    rate_pct: Decimal = Field(default=Decimal("0"), ge=0, le=50)


class QuoteRequest(Strict):
    currency: str = Field(default="INR", min_length=3, max_length=3)
    check_in: date
    check_out: date
    units: int = Field(default=1, ge=1, le=10)
    guests: int = Field(ge=1, le=40)
    base_occupancy: int = Field(default=2, ge=1)
    extra_guest_fee: Money = Field(default=Decimal("0"), ge=0)
    nights: list[NightInput] = Field(min_length=1, max_length=60)
    seasonal_rates: list[SeasonalRate] = Field(default_factory=list)
    rate_plan: RatePlanInput = Field(default_factory=RatePlanInput)
    promo_code: Optional[str] = Field(default=None, max_length=32)
    tax: TaxInput = Field(default_factory=TaxInput)

    @field_validator("promo_code")
    @classmethod
    def _upper(cls, v):
        return v.strip().upper() if v else None

    @model_validator(mode="after")
    def _consistent(self):
        if self.check_out <= self.check_in:
            raise ValueError("check_out must be after check_in")
        span = (self.check_out - self.check_in).days
        if span != len(self.nights):
            raise ValueError(f"nights must contain exactly {span} entries (one per night)")
        expected = {self.check_in.toordinal() + i for i in range(span)}
        if {n.date.toordinal() for n in self.nights} != expected:
            raise ValueError("nights dates must cover each night between check_in and check_out")
        if span < self.rate_plan.min_nights:
            raise ValueError(f"rate plan requires a minimum stay of {self.rate_plan.min_nights} nights")
        return self


class NightlyLine(BaseModel):
    date: date
    base_rate: str
    season: Optional[str]
    seasonal_multiplier: str
    occupancy_adjustment_pct: str
    rate: str


class DiscountLine(BaseModel):
    code: str
    label: str
    amount: str


class TaxLine(BaseModel):
    label: str
    rate_pct: str
    amount: str


class QuoteResponse(BaseModel):
    currency: str
    nights: int
    units: int
    guests: int
    nightly: list[NightlyLine]
    room_subtotal: str
    extra_guest_total: str
    plan_extras_total: str
    subtotal: str
    discounts: list[DiscountLine]
    discount_total: str
    taxable_amount: str
    tax: TaxLine
    total: str
    average_nightly_rate: str
    warnings: list[str] = []


class CancellationFeeRequest(Strict):
    total_amount: Money = Field(ge=0)
    check_in_at: datetime
    cancel_at: datetime
    free_cancel_hours: int = Field(default=48, ge=0, le=24 * 60)
    late_fee_pct: Decimal = Field(default=Decimal("50"), ge=0, le=100)
    is_refundable: bool = True

    @model_validator(mode="after")
    def _tz(self):
        if self.check_in_at.tzinfo is None or self.cancel_at.tzinfo is None:
            raise ValueError("check_in_at and cancel_at must include a timezone offset")
        return self


class CancellationFeeResponse(BaseModel):
    policy_applied: Literal["free_cancellation", "late_cancellation", "non_refundable", "after_check_in"]
    hours_before_check_in: str
    fee: str
    refund_amount: str
    explanation: str


# ───────────── Search ─────────────
class Candidate(Strict):
    id: str
    name: str
    city: str
    property_type: Optional[str] = None
    min_price: Money = Field(gt=0)
    guest_rating: Decimal = Field(ge=0, le=5)
    review_count: int = Field(ge=0)
    star_rating: int = Field(default=3, ge=1, le=5)
    amenities: list[str] = Field(default_factory=list)
    available_units: int = Field(default=1, ge=0)


class RankWeights(Strict):
    price: Decimal = Field(default=Decimal("0.35"), ge=0, le=1)
    rating: Decimal = Field(default=Decimal("0.40"), ge=0, le=1)
    relevance: Decimal = Field(default=Decimal("0.25"), ge=0, le=1)


class RankQuery(Strict):
    destination: Optional[str] = None
    amenities: list[str] = Field(default_factory=list)
    max_price: Optional[Money] = None


class RankRequest(Strict):
    query: RankQuery = Field(default_factory=RankQuery)
    candidates: list[Candidate] = Field(max_length=500)
    weights: RankWeights = Field(default_factory=RankWeights)


class RankedItem(BaseModel):
    id: str
    score: float
    components: dict[str, float]


class RankResponse(BaseModel):
    ranked: list[RankedItem]
    assumptions: list[str]


class InventoryRow(Strict):
    property_id: str
    room_type_id: str
    stay_date: date
    total_units: int = Field(ge=0)
    booked_units: int = Field(ge=0)
    held_units: int = Field(ge=0)
    stop_sell: bool = False
    max_guests: int = Field(ge=1)


class AvailabilityRequest(Strict):
    check_in: date
    check_out: date
    guests: int = Field(ge=1)
    units: int = Field(default=1, ge=1)
    rows: list[InventoryRow] = Field(max_length=20000)

    @model_validator(mode="after")
    def _dates(self):
        if self.check_out <= self.check_in:
            raise ValueError("check_out must be after check_in")
        return self


class RoomAvailability(BaseModel):
    room_type_id: str
    min_available_units: int
    bookable: bool
    missing_nights: list[date]
    blocked_nights: list[date]


class PropertyAvailability(BaseModel):
    property_id: str
    bookable_room_types: int
    rooms: list[RoomAvailability]


class AvailabilityResponse(BaseModel):
    nights: int
    properties: list[PropertyAvailability]


# ───────────── Analytics ─────────────
class ReservationFact(Strict):
    city: str
    status: str
    total_amount: Money = Field(ge=0)
    nights: int = Field(ge=1)
    units: int = Field(default=1, ge=1)
    check_in: date
    created_at: datetime


class CapacityFact(Strict):
    city: str
    room_nights_available: int = Field(ge=0)


class DestinationAnalyticsRequest(Strict):
    reservations: list[ReservationFact] = Field(max_length=100000)
    capacity: list[CapacityFact] = Field(default_factory=list)


class DestinationStats(BaseModel):
    city: str
    bookings: int
    confirmed_bookings: int
    cancelled_bookings: int
    cancellation_rate_pct: str
    revenue: str
    room_nights: int
    adr: str
    avg_lead_time_days: str
    occupancy_pct: Optional[str]


class DestinationAnalyticsResponse(BaseModel):
    destinations: list[DestinationStats]
    totals: dict[str, str]
