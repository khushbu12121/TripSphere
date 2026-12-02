"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/PortalShell";
import { ErrorState, Skeleton, StatusBadge, Table, Tabs } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDateTime, humanize, inr } from "@/lib/format";

type Pay = { id: string; amount: string; status: string; provider: string; provider_ref?: string; card_brand?: string; card_last4?: string; failure_code?: string; created_at: string; reference: string; traveler_name: string };
type Ref = { id: string; reference: string; traveler_name: string; amount: string; status: string; reason: string; provider_ref?: string; updated_at: string };

export default function Payments() {
  const [tab, setTab] = useState<"payments" | "refunds">("payments");
  const [status, setStatus] = useState("");
  const pays = useQuery({ queryKey: ["admin-pay", status], enabled: tab === "payments", queryFn: () => api<Pay[]>(`/admin/payments${status ? `?status=${status}` : ""}`) });
  const refs = useQuery({ queryKey: ["refunds", ""], enabled: tab === "refunds", queryFn: () => api<Ref[]>("/support/refunds") });
  return (
    <>
      <PageHeader title="Payments & refunds" sub="MockPay sandbox transactions" />
      <Tabs value={tab} onChange={setTab} items={[{ value: "payments", label: "Payments" }, { value: "refunds", label: "Refunds" }]} />
      <div className="mt-4">
        {tab === "payments" && (
          <>
            <div className="mb-3 flex gap-2">{["", "succeeded", "failed", "initiated", "refunded"].map((s) => <button key={s} onClick={() => setStatus(s)} className={`rounded-full border px-3 py-1 text-sm ${status === s ? "border-lagoon bg-lagoon text-white" : "border-line bg-white"}`}>{s ? humanize(s) : "All"}</button>)}</div>
            {pays.isLoading ? <Skeleton className="h-80" /> : pays.isError ? <ErrorState error={pays.error} /> : (
              <Table head={["Booking", "Traveler", "Amount", "Card", "Provider reference", "When", "Status"]} empty={pays.data!.length === 0}>
                {pays.data!.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold">{p.reference}</td>
                    <td className="px-4 py-3">{p.traveler_name}</td>
                    <td className="px-4 py-3 font-medium">{inr(p.amount, true)}</td>
                    <td className="px-4 py-3">{p.card_brand ? `${humanize(p.card_brand)} •••• ${p.card_last4}` : "—"}{p.failure_code && <span className="block text-xs text-chili">{humanize(p.failure_code)}</span>}</td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-soft">{p.provider_ref || "—"}</td>
                    <td className="px-4 py-3 text-xs">{fmtDateTime(p.created_at)}</td>
                    <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                  </tr>
                ))}
              </Table>
            )}
          </>
        )}
        {tab === "refunds" && (refs.isLoading ? <Skeleton className="h-80" /> : refs.isError ? <ErrorState error={refs.error} /> : (
          <Table head={["Booking", "Traveler", "Amount", "Reason", "Provider reference", "Updated", "Status"]} empty={refs.data!.length === 0}>
            {refs.data!.map((f) => (
              <tr key={f.id}>
                <td className="px-4 py-3 font-mono text-xs font-semibold">{f.reference}</td>
                <td className="px-4 py-3">{f.traveler_name}</td>
                <td className="px-4 py-3 font-medium">{inr(f.amount, true)}</td>
                <td className="px-4 py-3">{humanize(f.reason)}</td>
                <td className="px-4 py-3 font-mono text-xs text-ink-soft">{f.provider_ref || "—"}</td>
                <td className="px-4 py-3 text-xs">{fmtDateTime(f.updated_at)}</td>
                <td className="px-4 py-3"><StatusBadge status={f.status} /></td>
              </tr>
            ))}
          </Table>
        ))}
      </div>
    </>
  );
}
