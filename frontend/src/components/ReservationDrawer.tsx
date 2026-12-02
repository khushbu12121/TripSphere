"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GuestList, PaymentsList, PriceBreakdown, RefundsList, StayFacts } from "./ReservationParts";
import { Button, Drawer, ErrorState, Select, Skeleton, StatusBadge, Textarea, useToast } from "./ui";
import { api } from "@/lib/api";
import { fmtDateTime, humanize, inr } from "@/lib/format";
import type { Reservation } from "@/lib/types";

const TRANSITION_LABEL: Record<string, string> = { checked_in: "Mark checked in", completed: "Mark checked out", no_show: "Mark no-show" };

export default function ReservationDrawer({ id, mode, onClose }: { id: string | null; mode: "manager" | "support"; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const base = mode === "manager" ? "/manager/reservations" : "/support/reservations";
  const q = useQuery({ queryKey: ["staff-res", id], enabled: !!id, queryFn: () => api<Reservation>(`${base}/${id}`) });
  const [reason, setReason] = useState("");
  const [waive, setWaive] = useState(false);
  const [refundStatus, setRefundStatus] = useState<Record<string, string>>({});
  const refresh = () => { qc.invalidateQueries({ queryKey: ["staff-res", id] }); qc.invalidateQueries({ queryKey: ["staff-list"] }); qc.invalidateQueries({ queryKey: ["mgr-dash"] }); };

  const transition = useMutation({ mutationFn: (status: string) => api(`/manager/reservations/${id}/status`, { method: "PATCH", body: { status } }), onSuccess: () => { refresh(); toast.success("Reservation updated"); }, onError: (e) => toast.error(e) });
  const cancel = useMutation({ mutationFn: () => api(`/support/reservations/${id}/cancel`, { method: "POST", body: { reason, waiveFee: waive } }), onSuccess: () => { setReason(""); refresh(); toast.success("Booking cancelled and refund started"); }, onError: (e) => toast.error(e) });
  const reconcile = useMutation({ mutationFn: (pid: string) => api<{ status: string }>(`/support/payments/${pid}/reconcile`, { method: "POST" }), onSuccess: (r) => { refresh(); toast.success(`Payment is ${r.status}`); }, onError: (e) => toast.error(e) });
  const refund = useMutation({ mutationFn: ({ rid, status }: { rid: string; status: string }) => api(`/support/refunds/${rid}`, { method: "PATCH", body: { status } }), onSuccess: () => { refresh(); toast.success("Refund status updated"); }, onError: (e) => toast.error(e) });
  const retry = useMutation({ mutationFn: (rid: string) => api(`/support/refunds/${rid}/retry`, { method: "POST" }), onSuccess: () => { refresh(); toast.success("Refund sent to the provider again"); }, onError: (e) => toast.error(e) });

  const r = q.data;
  return (
    <Drawer open={!!id} onClose={onClose} title={r ? `Booking ${r.reference}` : "Booking"}>
      {q.isLoading && <Skeleton className="h-80" />}
      {q.isError && <ErrorState error={q.error} />}
      {r && (
        <div className="space-y-6 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-lg font-semibold">{r.property.name}</p>
              <p className="text-ink-soft">Booked {fmtDateTime(r.createdAt)}{r.traveler ? ` by ${r.traveler.name} (${r.traveler.email})` : ""}</p>
            </div>
            <StatusBadge status={r.status} />
          </div>
          <StayFacts r={r} />

          {mode === "manager" && (r.allowedTransitions?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-2 rounded-xl bg-mist p-3">
              {r.allowedTransitions!.map((t) => <Button key={t} size="sm" variant={t === "no_show" ? "outline" : "dark"} loading={transition.isPending && transition.variables === t} onClick={() => transition.mutate(t)}>{TRANSITION_LABEL[t] || humanize(t)}</Button>)}
            </div>
          )}

          <section><h3 className="mb-1 font-semibold">Guests</h3><GuestList r={r} /></section>
          <section>
            <h3 className="mb-1 font-semibold">Payments</h3>
            <PaymentsList r={r} staff />
            {mode === "support" && r.payments.filter((p) => p.status === "initiated").map((p) => <Button key={p.id} size="sm" variant="outline" className="mt-2" loading={reconcile.isPending} onClick={() => reconcile.mutate(p.id)}>Check payment with provider</Button>)}
          </section>

          {r.cancellation && (
            <section className="rounded-xl border border-line p-3">
              <div className="flex items-center justify-between"><h3 className="font-semibold">Cancellation</h3><StatusBadge status={r.cancellation.status} /></div>
              <p className="mt-1">Reason: {r.cancellation.reason || "—"} · fee {inr(r.cancellation.fee, true)} · refund {inr(r.cancellation.refundAmount, true)}</p>
              {r.cancellation.resolutionNote && <p className="text-ink-soft">{r.cancellation.resolutionNote}</p>}
            </section>
          )}

          {r.refunds.length > 0 && (
            <section>
              <h3 className="mb-1 font-semibold">Refunds</h3>
              <RefundsList r={r} />
              {mode === "support" && r.refunds.filter((f) => f.status !== "completed").map((f) => (
                <div key={f.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-mist p-3">
                  <span className="text-xs text-ink-soft">Refund {inr(f.amount)}:</span>
                  <Select aria-label="New refund status" className="h-8 w-40" value={refundStatus[f.id] || ""} onChange={(e) => setRefundStatus({ ...refundStatus, [f.id]: e.target.value })}>
                    <option value="">Set status…</option>
                    {{ pending: ["processing", "failed"], processing: ["completed", "failed"], failed: ["processing", "pending"] }[f.status as "pending"]?.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                  </Select>
                  <Button size="sm" disabled={!refundStatus[f.id]} loading={refund.isPending} onClick={() => refund.mutate({ rid: f.id, status: refundStatus[f.id] })}>Update</Button>
                  {["failed", "pending"].includes(f.status) && <Button size="sm" variant="outline" loading={retry.isPending} onClick={() => retry.mutate(f.id)}>Retry with provider</Button>}
                </div>
              ))}
            </section>
          )}

          <section><h3 className="mb-1 font-semibold">Price</h3><PriceBreakdown q={r.priceBreakdown} showNightly={false} /></section>

          {mode === "support" && r.status === "confirmed" && (
            <section className="rounded-xl border border-[#f1c9c1] p-4">
              <h3 className="font-semibold">Cancel on the traveler&apos;s behalf</h3>
              <p className="text-ink-soft">Releases the room immediately and refunds per policy.</p>
              <Textarea className="mt-2" placeholder="Reason (shared with the traveler)" value={reason} onChange={(e) => setReason(e.target.value)} />
              <label className="mt-2 flex items-center gap-2"><input type="checkbox" className="accent-lagoon" checked={waive} onChange={(e) => setWaive(e.target.checked)} />Waive cancellation fee (full refund)</label>
              <Button variant="danger" size="sm" className="mt-3" disabled={reason.trim().length < 3} loading={cancel.isPending} onClick={() => cancel.mutate()}>Cancel booking</Button>
            </section>
          )}

          {r.history && (
            <section>
              <h3 className="mb-2 font-semibold">History</h3>
              <ol className="space-y-2 border-l-2 border-seaglass pl-4">
                {r.history.map((h) => (
                  <li key={h.id}><p className="font-medium">{humanize(h.action.replace(".", " "))}</p><p className="text-xs text-ink-soft">{fmtDateTime(h.created_at)}{h.actor_name ? ` · ${h.actor_name}` : " · system"}</p></li>
                ))}
              </ol>
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}
