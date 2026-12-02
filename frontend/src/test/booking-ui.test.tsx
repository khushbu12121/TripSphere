import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import PriceBreakdown from "@/components/PriceBreakdown";
import { StatusBadge } from "@/components/ui";
import SearchTicket, { validateSearch } from "@/components/SearchTicket";
import { addDaysIso, inr, isoToday, nightsBetween } from "@/lib/format";
import { api, ApiError, setAccessToken } from "@/lib/api";
import type { Quote } from "@/lib/types";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const quote: Quote = {
  nightly: [{ date: "2027-01-10", base_rate: "5000.00", season: "Peak winter", seasonal_multiplier: "1.200", occupancy_adjustment_pct: "8.00", rate: "6480.00" }],
  room_subtotal: "6480.00", extra_guest_total: "0.00", plan_extras_total: "0.00", subtotal: "6480.00",
  discounts: [{ code: "WELCOME10", label: "Welcome offer 10%", amount: "648.00" }], discount_total: "648.00", taxable_amount: "5832.00",
  tax: { label: "GST 5%", rate_pct: "5.00", amount: "291.60" }, total: "6123.60", average_nightly_rate: "6480.00", nights: 1, units: 1, guests: 2,
  pricing_source: "fallback-local",
};

describe("search validation", () => {
  const base = { destination: "Goa", checkIn: addDaysIso(isoToday(), 5), checkOut: addDaysIso(isoToday(), 7), guests: 2, rooms: 1 };
  it("accepts a valid stay", () => expect(validateSearch(base)).toBeNull());
  it("rejects past check-in", () => expect(validateSearch({ ...base, checkIn: "2020-01-01" })).toMatch(/past/));
  it("rejects check-out before check-in", () => expect(validateSearch({ ...base, checkOut: base.checkIn })).toMatch(/after check-in/));
  it("rejects stays over 30 nights", () => expect(validateSearch({ ...base, checkOut: addDaysIso(base.checkIn, 31) })).toMatch(/30 nights/));
  it("counts nights across months", () => expect(nightsBetween("2027-01-30", "2027-02-02")).toBe(3));
});

describe("SearchTicket", () => {
  beforeEach(() => { push.mockReset(); vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: [] }), { status: 200 }))); });
  const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

  it("navigates to search results with the chosen criteria", () => {
    wrap(<SearchTicket initial={{ destination: "Jaipur" }} />);
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toMatch(/^\/search\?destination=Jaipur&checkIn=\d{4}-\d{2}-\d{2}&checkOut=/);
  });

  it("shows an error and does not navigate for invalid dates", () => {
    wrap(<SearchTicket initial={{ checkIn: addDaysIso(isoToday(), 5), checkOut: addDaysIso(isoToday(), 3) }} />);
    fireEvent.click(screen.getByRole("button", { name: /search/i }));
    expect(screen.getByRole("alert")).toHaveTextContent("Check-out must be after check-in");
    expect(push).not.toHaveBeenCalled();
  });
});

describe("PriceBreakdown", () => {
  it("shows every line item and the exact total", () => {
    render(<PriceBreakdown q={quote} />);
    expect(screen.getByText("Welcome offer 10%")).toBeInTheDocument();
    expect(screen.getByText("GST 5%")).toBeInTheDocument();
    expect(screen.getByText(inr("6123.60", true))).toBeInTheDocument();
    expect(screen.getByText(/backup calculator/)).toBeInTheDocument();
  });
});

describe("StatusBadge", () => {
  it("humanises status names", () => {
    render(<StatusBadge status="pending_payment" />);
    expect(screen.getByText("pending payment")).toBeInTheDocument();
  });
});

describe("api client", () => {
  beforeEach(() => setAccessToken("expired"));
  it("refreshes once on 401 and retries the request with the new token", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url} ${(init.headers as Record<string, string>)?.authorization || ""}`);
      if (url === "/api/v1/auth/refresh") return new Response(JSON.stringify({ success: true, data: { accessToken: "fresh" } }), { status: 200 });
      const auth = (init.headers as Record<string, string>).authorization;
      if (auth === "Bearer fresh") return new Response(JSON.stringify({ success: true, data: { ok: 1 } }), { status: 200 });
      return new Response(JSON.stringify({ success: false, error: { code: "UNAUTHORIZED", message: "Access token expired" } }), { status: 401 });
    }));
    await expect(api("/reservations")).resolves.toEqual({ ok: 1 });
    expect(calls).toEqual(["GET /api/v1/reservations Bearer expired", "POST /api/v1/auth/refresh ", "GET /api/v1/reservations Bearer fresh"]);
  });

  it("surfaces API error codes and messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: "ROOM_UNAVAILABLE", message: "Sorry, this room is no longer available" }, requestId: "r1" }), { status: 409 })));
    const err = await api("/holds", { method: "POST", body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("ROOM_UNAVAILABLE");
    expect(err.status).toBe(409);
  });
});
