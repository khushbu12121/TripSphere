"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/PortalShell";
import { Button, ErrorState, Skeleton, StatusBadge, Table, Tabs, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDateTime, humanize, inr } from "@/lib/format";

type F = { id: string; reference: string; property_name: string; traveler_name: string; amount: string; status: string; reason: string; provider_ref?: string; failure_message?: string; processed_by_name?: string; updated_at: string };
const NEXT: Record<string, { to: string; label: string }[]> = {
  pending: [{ to: "processing", label: "Mark processing" }],
  processing: [{ to: "completed", label: "Mark completed" }, { to: "failed", label: "Mark failed" }],
  failed: [],
  completed: [],
};

export default function Refunds() {
  const [status, setStatus] = useState<"" | "pending" | "processing" | "failed" | "completed">("processing");
  const q = useQuery({ queryKey: ["refunds", status], queryFn: () => api<F[]>(`/support/refunds${status ? `?status=${status}` : ""}`) });
  const qc = useQueryClient();
  const toast = useToast();
  const upd = useMutation({ mutationFn: ({ id, to }: { id: string; to: string }) => api(`/support/refunds/${id}`, { method: "PATCH", body: { status: to } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["refunds"] }); toast.success("Refund updated"); }, onError: (e) => toast.error(e) });
  const retry = useMutation({ mutationFn: (id: string) => api(`/support/refunds/${id}/retry`, { method: "POST" }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["refunds"] }); toast.success("Refund resubmitted"); }, onError: (e) => toast.error(e) });
  return (
    <>
      <PageHeader title="Refunds" sub="Track money going back to travelers" />
      <Tabs value={status} onChange={setStatus} items={[{ value: "processing", label: "Processing" }, { value: "pending", label: "Pending" }, { value: "failed", label: "Failed" }, { value: "completed", label: "Completed" }, { value: "", label: "All" }]} />
      <div className="mt-5">
        {q.isLoading ? <Skeleton className="h-60" /> : q.isError ? <ErrorState error={q.error} /> : (
          <Table head={["Booking", "Traveler", "Amount", "Reason", "Status", "Updated", ""]} empty={q.data!.length === 0}>
            {q.data!.map((f) => (
              <tr key={f.id}>
                <td className="px-4 py-3"><span className="font-mono text-xs font-semibold">{f.reference}</span><span className="block text-xs text-ink-soft">{f.property_name}</span></td>
                <td className="px-4 py-3">{f.traveler_name}</td>
                <td className="px-4 py-3 font-medium">{inr(f.amount, true)}</td>
                <td className="px-4 py-3">{humanize(f.reason)}{f.failure_message && <span className="block text-xs text-chili">{f.failure_message}</span>}</td>
                <td className="px-4 py-3"><StatusBadge status={f.status} /></td>
                <td className="px-4 py-3 text-xs text-ink-soft">{fmtDateTime(f.updated_at)}{f.processed_by_name && <span className="block">{f.processed_by_name}</span>}</td>
                <td className="px-4 py-3 text-right">
                  <div className="flex justify-end gap-1.5">
                    {NEXT[f.status].map((n) => <Button key={n.to} size="sm" variant={n.to === "failed" ? "ghost" : "outline"} loading={upd.isPending && upd.variables?.id === f.id && upd.variables?.to === n.to} onClick={() => upd.mutate({ id: f.id, to: n.to })}>{n.label}</Button>)}
                    {["failed", "pending"].includes(f.status) && <Button size="sm" loading={retry.isPending && retry.variables === f.id} onClick={() => retry.mutate(f.id)}>Retry with provider</Button>}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </>
  );
}
