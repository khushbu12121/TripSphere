"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageHeader, Panel } from "@/components/PortalShell";
import { ErrorState, Skeleton, Stat, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtShort, humanize, inr } from "@/lib/format";

type Dash = {
  properties: { n: number; active: number }; reservationsByStatus: Record<string, number>; revenue: string; cancellationFees: string; adr: string; occupancyNext30Pct: string;
  monthly: { month: string; revenue: string; bookings: number }[];
  upcomingArrivals: { id: string; reference: string; check_in: string; check_out: string; guest_name: string; property_name: string; room_name: string; status: string; guests_count: number }[];
  recentReservations: { id: string; reference: string; status: string; total_amount: string; property_name: string; check_in: string }[];
};

export default function ManagerDashboard() {
  const q = useQuery({ queryKey: ["mgr-dash"], queryFn: () => api<Dash>("/manager/dashboard") });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const s = d.reservationsByStatus;
  const active = (s.confirmed || 0) + (s.checked_in || 0);
  return (
    <>
      <PageHeader title="Dashboard" sub={`${d.properties.active} active properties`} />
      <Panel>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Booked revenue" value={inr(d.revenue)} sub={`+ ${inr(d.cancellationFees)} cancellation fees`} />
          <Stat label="Active reservations" value={active} sub={`${s.completed || 0} completed stays`} />
          <Stat label="Occupancy, next 30 days" value={`${d.occupancyNext30Pct}%`} sub="booked room-nights / capacity" />
          <Stat label="Average daily rate" value={inr(d.adr)} sub={`${s.cancelled || 0} cancellations`} />
        </div>
      </Panel>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Revenue by arrival month">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.monthly.map((m) => ({ ...m, revenue: Number(m.revenue) }))} margin={{ left: 0, right: 8 }}>
                <CartesianGrid vertical={false} stroke="#e3eceb" />
                <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={12} />
                <YAxis tickLine={false} axisLine={false} fontSize={12} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} width={52} />
                <Tooltip formatter={(v) => [inr(Number(v)), "Revenue"]} cursor={{ fill: "#f3f7f6" }} />
                <Bar dataKey="revenue" fill="#0e4a52" radius={[6, 6, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Arrivals this week" aside={<Link href="/manager/reservations" className="text-sm font-medium text-lagoon hover:underline">All reservations</Link>}>
          {d.upcomingArrivals.length === 0 ? <p className="py-8 text-center text-sm text-ink-soft">No arrivals in the next 7 days.</p> : (
            <ul className="divide-y divide-line">
              {d.upcomingArrivals.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div><p className="font-medium">{a.guest_name}</p><p className="text-xs text-ink-soft">{a.property_name} · {a.room_name}</p></div>
                  <div className="text-right"><p className="font-medium">{fmtShort(a.check_in)}</p><StatusBadge status={a.status} /></div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <Panel title="Reservation status" className="mt-6">
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          {Object.entries(s).map(([k, v]) => <div key={k} className="text-sm"><span className="font-display text-2xl font-semibold">{v}</span> <span className="text-ink-soft">{humanize(k)}</span></div>)}
        </div>
      </Panel>
    </>
  );
}
