"use client";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/PortalShell";
import ReservationDrawer from "@/components/ReservationDrawer";
import { Button, ErrorState, Input, Select, Skeleton, StatusBadge, Table } from "@/components/ui";
import { api, apiFull, qs } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";

type Row = { id: string; reference: string; status: string; check_in: string; check_out: string; nights: number; guests_count: number; total_amount: string; property_name: string; room_name: string; guest_name: string };
const STATUSES = ["confirmed", "checked_in", "completed", "pending_payment", "payment_failed", "cancelled", "no_show"];

function List() {
  const sp = useSearchParams();
  const [f, setF] = useState({ q: sp.get("ref") || "", status: "", propertyId: "", page: 1 });
  const props = useQuery({ queryKey: ["mgr-props"], queryFn: () => api<{ id: string; name: string }[]>("/manager/properties") });
  const q = useQuery({ queryKey: ["staff-list", "mgr", f], queryFn: () => apiFull<Row[]>(`/manager/reservations${qs({ ...f, pageSize: 15 })}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Reservations" sub="Bookings across your properties" />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input aria-label="Search" placeholder="Reference or guest name" className="w-64" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} />
        <Select aria-label="Property" className="w-56" value={f.propertyId} onChange={(e) => setF({ ...f, propertyId: e.target.value, page: 1 })}><option value="">All properties</option>{props.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Select aria-label="Status" className="w-44" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="">Any status</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</Select>
      </div>
      {q.isLoading ? <Skeleton className="h-80" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <Table head={["Reference", "Guest", "Property / room", "Stay", "Total", "Status"]} empty={q.data!.data.length === 0}>
          {q.data!.data.map((r) => (
            <tr key={r.id} className="cursor-pointer hover:bg-mist/60" onClick={() => setOpen(r.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpen(r.id)}>
              <td className="px-4 py-3 font-mono text-xs font-semibold">{r.reference}</td>
              <td className="px-4 py-3">{r.guest_name}<span className="block text-xs text-ink-soft">{r.guests_count} guest{r.guests_count > 1 ? "s" : ""}</span></td>
              <td className="px-4 py-3">{r.property_name}<span className="block text-xs text-ink-soft">{r.room_name}</span></td>
              <td className="px-4 py-3">{fmtDate(r.check_in)}<span className="block text-xs text-ink-soft">{r.nights} night{r.nights > 1 ? "s" : ""}</span></td>
              <td className="px-4 py-3 font-medium">{inr(r.total_amount)}</td>
              <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
            </tr>
          ))}
        </Table>
      )}
      {q.data?.meta && q.data.meta.totalPages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button>
          <span className="text-ink-soft">Page {f.page} of {q.data.meta.totalPages}</span>
          <Button size="sm" variant="outline" disabled={f.page >= q.data.meta.totalPages} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button>
        </div>
      )}
      <ReservationDrawer id={open} mode="manager" onClose={() => setOpen(null)} />
    </>
  );
}
export default function Page() { return <Suspense><List /></Suspense>; }
