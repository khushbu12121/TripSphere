from decimal import Decimal

from tests.conftest import nights


def base_req(**over):
    req = {
        "check_in": "2027-01-10",
        "check_out": "2027-01-12",
        "units": 1,
        "guests": 2,
        "nights": nights("2027-01-10", 2),
        "tax": {"type": "IN_GST"},
    }
    req.update(over)
    return req


def test_simple_two_night_quote_with_gst_5(client):
    r = client.post("/v1/pricing/quote", json=base_req())
    assert r.status_code == 200
    b = r.json()
    assert b["room_subtotal"] == "10000.00"
    assert b["tax"]["rate_pct"] == "5.00"
    assert b["tax"]["amount"] == "500.00"
    assert b["total"] == "10500.00"


def test_gst_18_above_7500_per_night(client):
    r = client.post("/v1/pricing/quote", json=base_req(nights=nights("2027-01-10", 2, base="9000.00")))
    b = r.json()
    assert b["tax"]["rate_pct"] == "18.00"
    assert b["total"] == "21240.00"  # 18000 + 18%


def test_seasonal_multiplier_highest_wins_and_occupancy_uplift(client):
    req = base_req(
        nights=[
            {"date": "2027-01-10", "base_rate": "4000.00", "occupancy_ratio": "0.90"},
            {"date": "2027-01-11", "base_rate": "4000.00", "occupancy_ratio": "0.70"},
        ],
        seasonal_rates=[
            {"name": "Winter", "start_date": "2027-01-01", "end_date": "2027-01-31", "multiplier": "1.25"},
            {"name": "Festival", "start_date": "2027-01-11", "end_date": "2027-01-11", "multiplier": "1.5"},
        ],
    )
    b = client.post("/v1/pricing/quote", json=req).json()
    n1, n2 = b["nightly"]
    assert n1["season"] == "Winter" and n1["rate"] == "5750.00"  # 4000*1.25=5000 +15%
    assert n2["season"] == "Festival" and n2["rate"] == "6480.00"  # 4000*1.5=6000 +8%
    assert b["room_subtotal"] == "12230.00"


def test_discounts_stack_in_order_and_round_half_up(client):
    req = base_req(
        check_out="2027-01-17",
        nights=nights("2027-01-10", 7, base="3333.33"),
        rate_plan={"name": "Non-refundable", "discount_pct": "10"},
        promo_code="welcome10",
    )
    b = client.post("/v1/pricing/quote", json=req).json()
    codes = [d["code"] for d in b["discounts"]]
    assert codes == ["RATE_PLAN", "LENGTH_OF_STAY", "WELCOME10"]
    subtotal = Decimal(b["subtotal"])
    assert subtotal == Decimal("23333.31")
    assert b["discounts"][0]["amount"] == "2333.33"  # 10% of 23333.31 rounded half-up
    total_check = Decimal(b["taxable_amount"]) + Decimal(b["tax"]["amount"])
    assert total_check == Decimal(b["total"])
    assert Decimal(b["subtotal"]) - Decimal(b["discount_total"]) == Decimal(b["taxable_amount"])


def test_promo_cap_and_invalid_promo_warning(client):
    big = base_req(nights=nights("2027-01-10", 2, base="50000.00"), promo_code="WELCOME10")
    b = client.post("/v1/pricing/quote", json=big).json()
    assert b["discounts"][-1]["amount"] == "2000.00"
    bad = client.post("/v1/pricing/quote", json=base_req(promo_code="NOPE")).json()
    assert bad["discounts"] == [] and "not valid" in bad["warnings"][0]


def test_extra_guests_and_plan_extras(client):
    req = base_req(guests=3, extra_guest_fee="800.00", rate_plan={"name": "Bed & Breakfast", "extra_per_night": "600.00"})
    b = client.post("/v1/pricing/quote", json=req).json()
    assert b["extra_guest_total"] == "1600.00"
    assert b["plan_extras_total"] == "1200.00"
    assert b["taxable_amount"] == "12800.00"


def test_price_override_wins(client):
    req = base_req(nights=[{"date": "2027-01-10", "base_rate": "5000.00", "price_override": "3999.99"}, {"date": "2027-01-11", "base_rate": "5000.00"}])
    b = client.post("/v1/pricing/quote", json=req).json()
    assert b["nightly"][0]["rate"] == "3999.99"
    assert b["nightly"][0]["season"] == "Manual override"


def test_flat_tax(client):
    b = client.post("/v1/pricing/quote", json=base_req(tax={"type": "flat", "rate_pct": "12.5"})).json()
    assert b["tax"]["amount"] == "1250.00" and b["tax"]["label"] == "Taxes & fees 12.5%"


def test_invalid_dates_and_night_mismatch_rejected(client):
    r = client.post("/v1/pricing/quote", json=base_req(check_out="2027-01-10"))
    assert r.status_code == 422
    r = client.post("/v1/pricing/quote", json=base_req(nights=nights("2027-01-10", 1)))
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "VALIDATION_ERROR"


def test_negative_price_and_unknown_fields_rejected(client):
    r = client.post("/v1/pricing/quote", json=base_req(nights=nights("2027-01-10", 2, base="-1")))
    assert r.status_code == 422
    r = client.post("/v1/pricing/quote", json={**base_req(), "hack": True})
    assert r.status_code == 422


def test_min_nights_enforced(client):
    r = client.post("/v1/pricing/quote", json=base_req(rate_plan={"name": "Long stay", "min_nights": 3}))
    assert r.status_code == 422


# ── cancellation fees ──
def cancel(client, **over):
    req = {"total_amount": "10000.00", "check_in_at": "2027-01-10T08:30:00Z", "cancel_at": "2027-01-05T08:30:00Z",
           "free_cancel_hours": 48, "late_fee_pct": "50", "is_refundable": True}
    req.update(over)
    return client.post("/v1/pricing/cancellation-fee", json=req)


def test_free_cancellation(client):
    b = cancel(client).json()
    assert b["policy_applied"] == "free_cancellation" and b["fee"] == "0.00" and b["refund_amount"] == "10000.00"


def test_late_cancellation_fee(client):
    b = cancel(client, cancel_at="2027-01-09T08:30:00Z").json()
    assert b["policy_applied"] == "late_cancellation" and b["fee"] == "5000.00" and b["refund_amount"] == "5000.00"


def test_boundary_exactly_at_free_window_is_free(client):
    b = cancel(client, cancel_at="2027-01-08T08:30:00Z").json()
    assert b["policy_applied"] == "free_cancellation"


def test_timezone_offsets_respected(client):
    # check-in 14:00 IST == 08:30Z; cancelling 2027-01-08T14:00+05:30 is exactly 48h before
    b = cancel(client, check_in_at="2027-01-10T14:00:00+05:30", cancel_at="2027-01-08T14:00:00+05:30").json()
    assert b["policy_applied"] == "free_cancellation" and b["hours_before_check_in"] == "48.0"


def test_non_refundable_and_after_check_in(client):
    assert cancel(client, is_refundable=False).json()["policy_applied"] == "non_refundable"
    b = cancel(client, cancel_at="2027-01-11T00:00:00Z").json()
    assert b["policy_applied"] == "after_check_in" and b["refund_amount"] == "0.00"


def test_naive_datetimes_rejected(client):
    assert cancel(client, cancel_at="2027-01-05T08:30:00").status_code == 422
