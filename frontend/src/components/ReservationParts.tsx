import type { Reservation } from "@/lib/types";
import { fmtDate, fmtDateTime, humanize, inr } from "@/lib/format";
import { StatusBadge } from "./ui";
import PriceBreakdown from "./PriceBreakdown";

export function StayFacts({ r }: { r: Reservation }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-4">
      <div><dt className="text-ink-soft">Check-in</dt><dd className="font-semibold">{fmtDate(r.checkIn)}</dd><dd className="text-xs text-ink-soft">from {r.property.checkInTime}</dd></div>
      <div><dt className="text-ink-soft">Check-out</dt><dd className="font-semibold">{fmtDate(r.checkOut)}</dd><dd className="text-xs text-ink-soft">by {r.property.checkOutTime}</dd></div>
      <div><dt className="text-ink-soft">Room</dt><dd className="font-semibold">{r.units > 1 ? `${r.units} × ` : ""}{r.roomType.name}</dd><dd className="text-xs text-ink-soft">{r.ratePlan.name}</dd></div>
      <div><dt className="text-ink-soft">Guests</dt><dd className="font-semibold">{r.guestsCount}</dd><dd className="text-xs text-ink-soft">{r.nights} night{r.nights > 1 ? "s" : ""}</dd></div>
    </dl>
  );
}

export function GuestList({ r }: { r: Reservation }) {
  return (
    <ul className="divide-y divide-line text-sm">
      {r.guests.map((g, i) => (
        <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
          <span className="font-medium">{g.firstName} {g.lastName}{g.isPrimary && <span className="ml-2 text-xs text-ink-soft">Primary guest</span>}</span>
          <span className="text-ink-soft">{[g.email, g.phone].filter(Boolean).join(" · ")}</span>
        </li>
      ))}
      {r.specialRequests && <li className="py-2 text-ink-soft"><span className="font-medium text-ink">Requests:</span> {r.specialRequests}</li>}
    </ul>
  );
}

export function PaymentsList({ r, staff }: { r: Reservation; staff?: boolean }) {
  if (!r.payments.length) return <p className="text-sm text-ink-soft">No payment attempts yet.</p>;
  return (
    <ul className="divide-y divide-line text-sm">
      {r.payments.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{inr(p.amount, true)} · {p.cardBrand ? `${humanize(p.cardBrand)} •••• ${p.cardLast4}` : "Card"} <span className="text-xs text-ink-soft">{fmtDateTime(p.createdAt)}</span>
            {p.failureMessage && <span className="block text-xs text-chili">{p.failureMessage}</span>}
            {staff && p.providerRef && <span className="block font-mono text-xs text-ink-soft">{p.providerRef}</span>}
          </span>
          <StatusBadge status={p.status} />
        </li>
      ))}
    </ul>
  );
}

export function RefundsList({ r }: { r: Reservation }) {
  if (!r.refunds.length) return null;
  return (
    <ul className="divide-y divide-line text-sm">
      {r.refunds.map((f) => (
        <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>Refund {inr(f.amount, true)} <span className="text-xs text-ink-soft">({humanize(f.reason)}, updated {fmtDateTime(f.updatedAt)})</span>{f.failureMessage && <span className="block text-xs text-chili">{f.failureMessage}</span>}</span>
          <StatusBadge status={f.status} />
        </li>
      ))}
    </ul>
  );
}

export function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line p-5">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-semibold">{title}</h2>{aside}</div>
      {children}
    </section>
  );
}

export { PriceBreakdown };
