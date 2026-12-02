"""TripSphere Pricing & Search service (FastAPI).

Stateless processing service: the Express booking API owns all data and sends the facts
needed for each computation. This keeps PostgreSQL the single system of record.
"""
from __future__ import annotations

import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from . import analytics, pricing, search
from .schemas import (
    AvailabilityRequest,
    AvailabilityResponse,
    CancellationFeeRequest,
    CancellationFeeResponse,
    DestinationAnalyticsRequest,
    DestinationAnalyticsResponse,
    QuoteRequest,
    QuoteResponse,
    RankRequest,
    RankResponse,
)

logging.basicConfig(level=logging.INFO, format='{"level":"%(levelname)s","service":"pricing","msg":"%(message)s"}')
log = logging.getLogger("pricing")

app = FastAPI(
    title="TripSphere Pricing & Search Service",
    version="1.0.0",
    description="Decimal-precise pricing engine, cancellation fees, availability aggregation, ranking and destination analytics.",
)


@app.middleware("http")
async def request_id_and_timing(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    log.info("%s %s %s %.1fms rid=%s", request.method, request.url.path, response.status_code, (time.perf_counter() - start) * 1000, rid)
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    details = [{"path": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"error": {"code": "VALIDATION_ERROR", "message": "Invalid request", "details": details}})


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):  # pragma: no cover - safety net
    log.exception("unhandled error")
    return JSONResponse(status_code=500, content={"error": {"code": "INTERNAL_ERROR", "message": "Pricing service error"}})


@app.get("/health")
def health():
    return {"status": "ok", "service": "pricing-search", "version": app.version}


@app.post("/v1/pricing/quote", response_model=QuoteResponse)
def quote(req: QuoteRequest):
    return pricing.quote(req)


@app.post("/v1/pricing/cancellation-fee", response_model=CancellationFeeResponse)
def cancellation_fee(req: CancellationFeeRequest):
    return pricing.cancellation_fee(req)


@app.post("/v1/search/rank", response_model=RankResponse)
def rank(req: RankRequest):
    return search.rank(req)


@app.post("/v1/search/availability", response_model=AvailabilityResponse)
def availability(req: AvailabilityRequest):
    return search.aggregate_availability(req)


@app.post("/v1/analytics/destinations", response_model=DestinationAnalyticsResponse)
def destinations(req: DestinationAnalyticsRequest):
    return analytics.destination_analytics(req)
