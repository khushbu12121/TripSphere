import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture
def client():
    return TestClient(app)


def nights(start_ord_date, n, base="5000.00", occ="0"):
    from datetime import date, timedelta
    d0 = date.fromisoformat(start_ord_date)
    return [{"date": (d0 + timedelta(days=i)).isoformat(), "base_rate": base, "occupancy_ratio": occ} for i in range(n)]
