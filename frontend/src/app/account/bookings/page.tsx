"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Luggage } from "lucide-react";
import { Button, EmptyState, ErrorState, Skeleton, SmartImage, StatusBadge, Tabs } from "@/components/ui";
import { apiFull } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";

type Row = { id: string; reference: string; status: string; check_in: string; check_out: string; nights: number; guests_count: number; total_amount: string; property_name: string; city: string; country: string; room_name: string; cover_image?: string };

export default function MyBookings() {
  const [scope, setScope] = useState<"upcoming" | "past" | "all">("upcoming");
  const q = useQuery({ queryKey: ["my-bookings", scope], queryFn: () => apiFull<Row[]>(`/reservations?scope=${scope}&pageSize=50`) });
  return (
    <div>
      <h1 className="text-3xl font-bold">Your bookings</h1>
      <div className="mt-5"><Tabs value={scope} onChange={setScope} items={[{ value: "upcoming", label: "Upcoming" }, { value: "past", label: "Past & cancelled" }, { value: "all", label: "All" }]} /></div>
      <div className="mt-6 space-y-4">
        {q.isLoading && Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-32" />)}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data?.data.length === 0 && (
          <EmptyState icon={<Luggage className="h-6 w-6" />} title={scope === "upcoming" ? "No upcoming trips" : "Nothing here yet"} action={<Link href="/search"><Button variant="primary">Find a stay</Button></Link>}>
            When you book a stay it will appear here with its itinerary and receipts.
          </EmptyState>
        )}
        {q.data?.data.map((r) => (
          <Link key={r.id} href={`/account/bookings/${r.id}`} className="group flex overflow-hidden rounded-2xl border border-line hover:border-lagoon/40">
            <SmartImage src={r.cover_image} alt={r.property_name} className="hidden h-auto w-44 shrink-0 sm:block" />
            <div className="flex flex-1 flex-wrap items-center justify-between gap-4 p-5">
              <div>
                <div className="flex items-center gap-3"><h2 className="text-lg font-semibold group-hover:text-lagoon">{r.property_name}</h2><StatusBadge status={r.status} /></div>
                <p className="text-sm text-ink-soft">{r.city}, {r.country} · {r.room_name}</p>
                <p className="mt-2 text-sm"><span className="font-medium">{fmtDate(r.check_in)}</span> – <span className="font-medium">{fmtDate(r.check_out)}</span> · {r.nights} night{r.nights > 1 ? "s" : ""}, {r.guests_count} guest{r.guests_count > 1 ? "s" : ""}</p>
              </div>
              <div className="text-right">
                <p className="font-display text-xl font-semibold">{inr(r.total_amount)}</p>
                <p className="text-xs text-ink-soft">Ref {r.reference}</p>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
