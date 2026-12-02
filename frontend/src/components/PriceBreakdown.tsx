import type { Quote } from "@/lib/types";
import { fmtShort, inr } from "@/lib/format";

export default function PriceBreakdown({ q, showNightly = true }: { q: Quote; showNightly?: boolean }) {
  const row = "flex justify-between gap-4 py-1";
  return (
    <div className="text-sm">
      {showNightly && (
        <details className="mb-2 rounded-lg bg-mist px-3 py-2">
          <summary className="cursor-pointer font-medium">{q.nights} night{q.nights > 1 ? "s" : ""} × {q.units} room{q.units > 1 ? "s" : ""} · avg {inr(q.average_nightly_rate)}/night</summary>
          <ul className="mt-2 space-y-1 text-ink-soft">
            {q.nightly.map((n) => (
              <li key={n.date} className="flex justify-between">
                <span>{fmtShort(n.date)}{n.season && <span className="ml-1 text-xs">({n.season}{Number(n.occupancy_adjustment_pct) > 0 ? `, +${Number(n.occupancy_adjustment_pct)}% demand` : ""})</span>}{!n.season && Number(n.occupancy_adjustment_pct) > 0 && <span className="ml-1 text-xs">(+{Number(n.occupancy_adjustment_pct)}% demand)</span>}</span>
                <span>{inr(n.rate, true)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className={row}><span>Room charges</span><span>{inr(q.room_subtotal, true)}</span></div>
      {Number(q.extra_guest_total) > 0 && <div className={row}><span>Extra guests</span><span>{inr(q.extra_guest_total, true)}</span></div>}
      {q.discounts.map((d) => <div key={d.code} className={`${row} text-leaf`}><span>{d.label}</span><span>−{inr(d.amount, true)}</span></div>)}
      {Number(q.plan_extras_total) > 0 && <div className={row}><span>Breakfast &amp; extras</span><span>{inr(q.plan_extras_total, true)}</span></div>}
      <div className={row}><span>{q.tax.label}</span><span>{inr(q.tax.amount, true)}</span></div>
      <div className="mt-2 flex justify-between border-t border-line pt-3 text-base font-semibold"><span>Total</span><span className="font-display text-xl">{inr(q.total, true)}</span></div>
      {q.pricing_source === "fallback-local" && <p className="mt-2 text-xs text-ink-soft">Priced by the backup calculator while the pricing service is unavailable.</p>}
      {q.warnings?.map((w) => <p key={w} className="mt-2 text-xs text-chili">{w}</p>)}
    </div>
  );
}
