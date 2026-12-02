def cand(id, price, rating, reviews, city="Goa", amenities=("pool", "wifi"), units=3, name=None):
    return {"id": id, "name": name or f"Hotel {id}", "city": city, "min_price": price, "guest_rating": rating,
            "review_count": reviews, "amenities": list(amenities), "available_units": units}


def test_rank_prefers_good_value_and_excludes_sold_out(client):
    body = {"query": {"destination": "goa"}, "candidates": [
        cand("a", "9000.00", "4.9", 800), cand("b", "4000.00", "4.6", 1200), cand("c", "3000.00", "3.2", 50),
        cand("d", "2000.00", "5.0", 10, units=0)]}
    r = client.post("/v1/search/rank", json=body).json()
    ids = [x["id"] for x in r["ranked"]]
    assert "d" not in ids
    assert ids[0] == "b"
    assert len(r["assumptions"]) >= 3


def test_bayesian_rating_beats_few_reviews(client):
    body = {"candidates": [cand("few", "5000.00", "5.0", 2), cand("many", "5000.00", "4.7", 900)]}
    r = client.post("/v1/search/rank", json=body).json()
    assert r["ranked"][0]["id"] == "many"


def test_relevance_amenities_and_destination(client):
    body = {"query": {"destination": "jaipur", "amenities": ["spa", "pool"]},
            "weights": {"price": "0", "rating": "0", "relevance": "1"},
            "candidates": [cand("x", "5000.00", "4.0", 100, city="Jaipur", amenities=("spa", "pool")),
                           cand("y", "5000.00", "4.0", 100, city="Goa", amenities=("spa",))]}
    r = client.post("/v1/search/rank", json=body).json()
    assert [i["id"] for i in r["ranked"]] == ["x", "y"]
    assert r["ranked"][0]["components"]["relevance"] == 1.0
    assert r["ranked"][1]["components"]["relevance"] == 0.25


def test_rank_empty_and_max_price(client):
    r = client.post("/v1/search/rank", json={"query": {"max_price": "1000.00"}, "candidates": [cand("a", "5000.00", "4", 1)]})
    assert r.json()["ranked"] == []


def test_availability_aggregation(client):
    rows = []
    for d in ["2027-01-10", "2027-01-11"]:
        rows.append({"property_id": "p1", "room_type_id": "r1", "stay_date": d, "total_units": 2, "booked_units": 1, "held_units": 0, "max_guests": 2})
    rows.append({"property_id": "p1", "room_type_id": "r2", "stay_date": "2027-01-10", "total_units": 2, "booked_units": 2, "held_units": 0, "max_guests": 4})
    rows.append({"property_id": "p1", "room_type_id": "r2", "stay_date": "2027-01-11", "total_units": 2, "booked_units": 0, "held_units": 0, "max_guests": 4})
    rows.append({"property_id": "p1", "room_type_id": "r3", "stay_date": "2027-01-10", "total_units": 5, "booked_units": 0, "held_units": 0, "stop_sell": True, "max_guests": 2})
    body = {"check_in": "2027-01-10", "check_out": "2027-01-12", "guests": 2, "rows": rows}
    r = client.post("/v1/search/availability", json=body).json()
    rooms = {x["room_type_id"]: x for x in r["properties"][0]["rooms"]}
    assert rooms["r1"]["bookable"] and rooms["r1"]["min_available_units"] == 1
    assert not rooms["r2"]["bookable"]  # sold out on first night
    assert not rooms["r3"]["bookable"] and rooms["r3"]["missing_nights"] == ["2027-01-11"]
    assert r["properties"][0]["bookable_room_types"] == 1


def test_availability_guest_capacity(client):
    rows = [{"property_id": "p", "room_type_id": "r", "stay_date": "2027-01-10", "total_units": 3, "booked_units": 0, "held_units": 0, "max_guests": 2}]
    body = {"check_in": "2027-01-10", "check_out": "2027-01-11", "guests": 3, "rows": rows}
    assert not client.post("/v1/search/availability", json=body).json()["properties"][0]["rooms"][0]["bookable"]


def test_destination_analytics(client):
    res = [
        {"city": "Goa", "status": "confirmed", "total_amount": "10000.00", "nights": 2, "check_in": "2027-01-10", "created_at": "2027-01-01T10:00:00Z"},
        {"city": "Goa", "status": "cancelled", "total_amount": "5000.00", "nights": 1, "check_in": "2027-01-10", "created_at": "2027-01-02T10:00:00Z"},
        {"city": "Jaipur", "status": "completed", "total_amount": "30000.00", "nights": 3, "check_in": "2027-01-20", "created_at": "2027-01-10T10:00:00Z"},
        {"city": "Jaipur", "status": "pending_payment", "total_amount": "9000.00", "nights": 1, "check_in": "2027-01-20", "created_at": "2027-01-10T10:00:00Z"},
    ]
    body = {"reservations": res, "capacity": [{"city": "Goa", "room_nights_available": 20}]}
    r = client.post("/v1/analytics/destinations", json=body).json()
    d = {x["city"]: x for x in r["destinations"]}
    assert r["destinations"][0]["city"] == "Jaipur"
    assert d["Goa"]["cancellation_rate_pct"] == "50.00"
    assert d["Goa"]["adr"] == "5000.00" and d["Goa"]["occupancy_pct"] == "10.00"
    assert d["Jaipur"]["revenue"] == "30000.00" and d["Jaipur"]["occupancy_pct"] is None
    assert r["totals"]["revenue"] == "40000.00"


def test_health(client):
    assert client.get("/health").json()["status"] == "ok"
