"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { PageHeader } from "@/components/PortalShell";
import { Button, EmptyState, ErrorState, Modal, Skeleton, StatusBadge, Tabs, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDate, fmtDateTime, inr } from "@/lib/format";

type C = { id: string; reservation_id: string; reference: string; status: string; reason: string; fee_amount: string; refund_amount: string; total_amount: string; check_in: string; property_name: string; requested_by_name: string; processed_by_name?: string; resolution_note?: string; created_at: string };

export default function Cancellations() {
  const [status, setStatus] = useState<"requested" | "approved" | "rejected">("requested");
  const q = useQuery({ queryKey: ["cancellations", status], queryFn: () => api<C[]>(`/support/cancellations?status=${status}`) });
  const qc = useQueryClient();
  const toast = useToast();
  const [act, setAct] = useState<{ c: C; kind: "approve" | "reject" } | null>(null);
  const [note, setNote] = useState("");
  const [waive, setWaive] = useState(false);
  const run = useMutation({
    mutationFn: () => act!.kind === "approve" ? api(`/support/cancellations/${act!.c.id}/approve`, { method: "POST", body: { waiveFee: waive, note: note || undefined } }) : api(`/support/cancellations/${act!.c.id}/reject`, { method: "POST", body: { note } }),
    onSuccess: () => { toast.success(act!.kind === "approve" ? "Cancellation approved, refund started" : "Request declined, traveler notified"); setAct(null); setNote(""); setWaive(false); qc.invalidateQueries({ queryKey: ["cancellations"] }); },
    onError: (e) => toast.error(e),
  });
  return (
    <>
      <PageHeader title="Cancellation requests" sub="Late and non-refundable cancellations need a decision" />
      <Tabs value={status} onChange={setStatus} items={[{ value: "requested", label: "Waiting" }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Declined" }]} />
      <div className="mt-5 space-y-3">
        {q.isLoading && <Skeleton className="h-40" />}
        {q.isError && <ErrorState error={q.error} />}
        {q.data?.length === 0 && <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title={status === "requested" ? "No requests waiting" : "Nothing here"}>{status === "requested" ? "New requests appear here when travelers cancel inside the fee window." : ""}</EmptyState>}
        {q.data?.map((c) => (
          <article key={c.id} className="rounded-2xl bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-semibold"><span className="font-mono text-sm">{c.reference}</span> · {c.property_name}</p>
                <p className="text-sm text-ink-soft">Requested by {c.requested_by_name} {fmtDateTime(c.created_at)} · arrival {fmtDate(c.check_in)}</p>
                <p className="mt-2 text-sm">“{c.reason || "No reason given"}”</p>
                {c.resolution_note && <p className="mt-1 text-sm text-ink-soft">Resolution: {c.resolution_note}{c.processed_by_name ? ` — ${c.processed_by_name}` : ""}</p>}
              </div>
              <div className="text-right text-sm">
                <StatusBadge status={c.status} />
                <p className="mt-2">Paid {inr(c.total_amount, true)}</p>
                <p className="text-ink-soft">Policy fee {inr(c.fee_amount, true)} · refund {inr(c.refund_amount, true)}</p>
              </div>
            </div>
            {c.status === "requested" && (
              <div className="mt-4 flex gap-2">
                <Button size="sm" onClick={() => { setAct({ c, kind: "approve" }); setWaive(false); }}>Approve</Button>
                <Button size="sm" variant="outline" onClick={() => setAct({ c, kind: "reject" })}>Decline</Button>
              </div>
            )}
          </article>
        ))}
      </div>
      <Modal open={!!act} onClose={() => setAct(null)} title={act?.kind === "approve" ? `Approve cancellation ${act.c.reference}` : `Decline request ${act?.c.reference}`}>
        {act && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate(); }}>
            {act.kind === "approve" && (
              <div className="rounded-xl bg-mist p-4 text-sm">
                <label className="flex items-center gap-2 font-medium"><input type="checkbox" className="accent-lagoon" checked={waive} onChange={(e) => setWaive(e.target.checked)} />Waive the fee</label>
                <p className="mt-2">Refund to traveler: <strong>{inr(waive ? act.c.total_amount : act.c.refund_amount, true)}</strong></p>
              </div>
            )}
            <label className="block text-sm font-medium">{act.kind === "approve" ? "Note (optional)" : "Reason shared with the traveler"}<Textarea className="mt-1" value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <div className="flex justify-end gap-2"><Button variant="ghost" type="button" onClick={() => setAct(null)}>Back</Button><Button type="submit" variant={act.kind === "approve" ? "dark" : "danger"} disabled={act.kind === "reject" && note.trim().length < 3} loading={run.isPending}>{act.kind === "approve" ? "Approve and refund" : "Decline request"}</Button></div>
          </form>
        )}
      </Modal>
    </>
  );
}
