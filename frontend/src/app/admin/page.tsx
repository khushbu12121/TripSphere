"use client";
import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageHeader, Panel } from "@/components/PortalShell";
import { ErrorState, Skeleton, Stat, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDateTime, humanize, inr } from "@/lib/format";

type Overview = {
  usersByRole: Record<string, number>; propertiesByStatus: Record<string, number>; reservationsByStatus: Record<string, number>;
  gross_payments: string; refunds_completed: string; refunds_open: string; payments: { succeeded: number; failed: number; pending: number };
  daily: { day: string; bookings: number; revenue: string }[]; recentActivity: { action: string; entity_type: string; created_at: string; actor?: string }[];
  recentJobs: { job_name: string; status: string; created_at: string }[]; pricingService: { ok: boolean | null; checkedAt?: string };
};
type Analytics = { destinations: { city: string; bookings: number; confirmed_bookings: number; cancelled_bookings: number; cancellation_rate_pct: string; revenue: string; room_nights: number; adr: string; avg_lead_time_days: string; occupancy_pct: string | null }[]; totals: Record<string, string> };

export default function AdminOverview() {
  const q = useQuery({ queryKey: ["admin-overview"], queryFn: () => api<Overview>("/admin/overview") });
  const a = useQuery({ queryKey: ["admin-analytics"], queryFn: () => api<Analytics>("/admin/analytics/destinations") });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const sum = (o: Record<string, number>) => Object.values(o).reduce((s, n) => s + n, 0);
  const attempts = d.payments.succeeded + d.payments.failed;
  return (
    <>
      <PageHeader title="Platform overview" sub="Activity across all properties and users" />
      <Panel>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Gross payments" value={inr(d.gross_payments)} sub={`${inr(d.refunds_completed)} refunded · ${inr(d.refunds_open)} open`} />
          <Stat label="Reservations" value={sum(d.reservationsByStatus)} sub={`${d.reservationsByStatus.confirmed || 0} confirmed upcoming`} />
          <Stat label="Payment success rate" value={attempts ? `${Math.round((d.payments.succeeded * 100) / attempts)}%` : "—"} sub={`${d.payments.failed} failed · ${d.payments.pending} pending`} />
          <Stat label="Users" value={sum(d.usersByRole)} sub={Object.entries(d.usersByRole).map(([k, v]) => `${v} ${humanize(k).toLowerCase()}`).join(", ")} />
        </div>
      </Panel>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <Panel title="New bookings, last 30 days">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={d.daily}>
                <CartesianGrid vertical={false} stroke="#e3eceb" />
                <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={11} interval={4} />
                <YAxis tickLine={false} axisLine={false} fontSize={11} allowDecimals={false} width={28} />
                <Tooltip />
                <Area type="linear" dataKey="bookings" stroke="#0e4a52" fill="#dcebe8" strokeWidth={2} name="Bookings" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Recent activity">
          <ul className="max-h-60 space-y-2 overflow-y-auto text-sm">
            {d.recentActivity.map((x, i) => <li key={i} className="flex justify-between gap-3"><span>{humanize(x.action.replace(".", " "))}{x.actor ? <span className="text-ink-soft"> · {x.actor}</span> : ""}</span><span className="shrink-0 text-xs text-ink-soft">{fmtDateTime(x.created_at)}</span></li>)}
          </ul>
        </Panel>
      </div>
      <Panel title="Destination analytics" className="mt-6" aside={<span className="text-xs text-ink-soft">Computed by the pricing & analytics service</span>}>
        {a.isLoading && <Skeleton className="h-40" />}
        {a.isError && <ErrorState error={a.error} onRetry={() => a.refetch()} />}
        {a.data && (
          <Table head={["Destination", "Bookings", "Revenue", "Room nights", "ADR", "Occupancy ±60d", "Cancel rate", "Lead time"]}>
            {a.data.destinations.map((r) => (
              <tr key={r.city}>
                <td className="px-4 py-2.5 font-medium">{r.city}</td>
                <td className="px-4 py-2.5">{r.bookings}</td>
                <td className="px-4 py-2.5">{inr(r.revenue)}</td>
                <td className="px-4 py-2.5">{r.room_nights}</td>
                <td className="px-4 py-2.5">{inr(r.adr)}</td>
                <td className="px-4 py-2.5">{r.occupancy_pct ? `${r.occupancy_pct}%` : "—"}</td>
                <td className="px-4 py-2.5">{r.cancellation_rate_pct}%</td>
                <td className="px-4 py-2.5">{r.avg_lead_time_days} days</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      <Panel title="Background jobs" className="mt-6">
        {d.recentJobs.length === 0 ? <p className="text-sm text-ink-soft">No job runs recorded yet. The worker logs hold expiry, payment reconciliation, e-mail delivery and provider syncs here.</p> : (
          <ul className="space-y-1 text-sm">{d.recentJobs.map((j, i) => <li key={i} className="flex justify-between"><span>{humanize(j.job_name)} — <span className={j.status === "failed" ? "text-chili" : "text-leaf"}>{j.status}</span></span><span className="text-xs text-ink-soft">{fmtDateTime(j.created_at)}</span></li>)}</ul>
        )}
      </Panel>
    </>
  );
}
