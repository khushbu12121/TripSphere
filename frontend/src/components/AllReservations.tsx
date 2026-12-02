"use client";
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import ReservationDrawer from "./ReservationDrawer";
import { Button, ErrorState, Input, Select, Skeleton, StatusBadge, Table } from "./ui";
import { apiFull, qs } from "@/lib/api";
import { fmtDate, fmtDateTime, inr } from "@/lib/format";

type Row = { id: string; reference: string; status: string; check_in: string; check_out: string; total_amount: string; created_at: string; property_name: string; city: string; traveler_name: string; traveler_email: string; payment_status?: string; refund_status?: string; cancellation_status?: string };
const STATUSES = ["pending_payment", "payment_failed", "confirmed", "checked_in", "completed", "cancelled", "expired", "no_show"];

// Shared by the support desk and the admin console (both call /support/reservations or /admin/reservations).
export default function AllReservations({ endpoint }: { endpoint: string }) {
  const [f, setF] = useState({ q: "", status: "", page: 1 });
  const [search, setSearch] = useState("");
  const q = useQuery({ queryKey: ["staff-list", endpoint, f], queryFn: () => apiFull<Row[]>(`${endpoint}${qs({ ...f, pageSize: 20 })}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setF({ ...f, q: search.trim(), page: 1 }); }}>
        <Input aria-label="Search bookings" placeholder="Booking reference (TS-…), email or name" className="w-80" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Button type="submit" variant="outline">Search</Button>
        <Select aria-label="Status" className="w-48" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="">Any status</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</Select>
      </form>
      {q.isLoading ? <Skeleton className="h-80" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <Table head={["Reference", "Traveler", "Property", "Stay", "Total", "Booking", "Payment", "Refund"]} empty={q.data!.data.length === 0}>
          {q.data!.data.map((r) => (
            <tr key={r.id} className="cursor-pointer hover:bg-mist/60" onClick={() => setOpen(r.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpen(r.id)}>
              <td className="px-4 py-3"><span className="font-mono text-xs font-semibold">{r.reference}</span><span className="block text-xs text-ink-soft">{fmtDateTime(r.created_at)}</span></td>
              <td className="px-4 py-3">{r.traveler_name}<span className="block text-xs text-ink-soft">{r.traveler_email}</span></td>
              <td className="px-4 py-3">{r.property_name}<span className="block text-xs text-ink-soft">{r.city}</span></td>
              <td className="px-4 py-3 whitespace-nowrap">{fmtDate(r.check_in)}</td>
              <td className="px-4 py-3 font-medium">{inr(r.total_amount)}</td>
              <td className="px-4 py-3"><StatusBadge status={r.status} />{r.cancellation_status === "requested" && <span className="mt-1 block text-xs font-semibold text-[#8a5a00]">Cancellation requested</span>}</td>
              <td className="px-4 py-3"><StatusBadge status={r.payment_status} /></td>
              <td className="px-4 py-3"><StatusBadge status={r.refund_status} /></td>
            </tr>
          ))}
        </Table>
      )}
      {q.data?.meta && q.data.meta.totalPages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button>
          <span className="text-ink-soft">Page {f.page} of {q.data.meta.totalPages} · {q.data.meta.total} bookings</span>
          <Button size="sm" variant="outline" disabled={f.page >= q.data.meta.totalPages} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button>
        </div>
      )}
      <ReservationDrawer id={open} mode="support" onClose={() => setOpen(null)} />
    </>
  );
}
