"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CheckCircle2, ChevronLeft, MapPinned } from "lucide-react";
import MapEmbed from "@/components/MapEmbed";
import { GuestList, PaymentsList, PriceBreakdown, RefundsList, Section, StayFacts } from "@/components/ReservationParts";
import { Button, ErrorState, Modal, Skeleton, SmartImage, StatusBadge, Textarea, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDateTime, inr } from "@/lib/format";
import type { Reservation } from "@/lib/types";

type CancelQuote = { eligible: boolean; policy_applied: string; fee: string; refund_amount: string; explanation: string; hours_before_check_in?: string };

function BookingDetail() {
  const { id } = useParams<{ id: string }>();
  const justConfirmed = useSearchParams().get("confirmed") === "1";
  const qc = useQueryClient();
  const toast = useToast();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const q = useQuery({ queryKey: ["reservation", id], queryFn: () => api<Reservation>(`/reservations/${id}`) });
  const quote = useQuery({ queryKey: ["cancel-quote", id], enabled: cancelOpen, queryFn: () => api<CancelQuote>(`/reservations/${id}/cancellation-quote`) });
  const cancel = useMutation({
    mutationFn: () => api<{ status: string }>(`/reservations/${id}/cancel`, { method: "POST", body: { reason } }),
    onSuccess: (r) => {
      setCancelOpen(false);
      toast.success(r.status === "requested" ? "Cancellation request sent to our support team" : "Booking cancelled");
      qc.invalidateQueries({ queryKey: ["reservation", id] });
      qc.invalidateQueries({ queryKey: ["my-bookings"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (e) => toast.error(e),
  });

  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  const pendingRequest = r.cancellation?.status === "requested";
  const canCancel = ["confirmed", "pending_payment", "payment_failed"].includes(r.status) && !pendingRequest;

  return (
    <div className="space-y-6">
      <Link href="/account/bookings" className="inline-flex items-center gap-1 text-sm font-medium text-ink-soft hover:text-ink"><ChevronLeft className="h-4 w-4" />All bookings</Link>
      {justConfirmed && r.status === "confirmed" && (
        <div className="rise flex items-start gap-3 rounded-2xl bg-lagoon p-5 text-white">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-marigold" />
          <div><p className="text-lg font-semibold">You&apos;re booked. See you in {r.property.city}!</p><p className="text-sm text-white/80">Confirmation {r.reference} has been sent to {r.guests[0]?.email}. Your itinerary is below.</p></div>
        </div>
      )}
      <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
        <div className="flex gap-5">
          <SmartImage src={r.property.coverImage} alt={r.property.name} className="hidden h-24 w-32 shrink-0 rounded-xl sm:block" />
          <div>
            <div className="flex flex-wrap items-center gap-3"><h1 className="text-3xl font-bold">{r.property.name}</h1><StatusBadge status={r.status} /></div>
            <p className="text-ink-soft">{r.property.city}, {r.property.country} · Booking reference <span className="font-semibold text-ink">{r.reference}</span></p>
          </div>
        </div>
        {canCancel && <Button variant="outline" onClick={() => setCancelOpen(true)}>Cancel booking</Button>}
      </div>

      <Section title="Your stay"><StayFacts r={r} /></Section>

      {r.cancellation && (
        <Section title="Cancellation" aside={<StatusBadge status={r.cancellation.status} />}>
          <p className="text-sm">{r.cancellation.status === "requested" ? "Your request is with our support team. We'll notify you when it's reviewed." : r.cancellation.status === "rejected" ? `Request declined: ${r.cancellation.resolutionNote}` : `Cancelled ${fmtDateTime(r.cancellation.processedAt)}. Fee ${inr(r.cancellation.fee, true)}, refund ${inr(r.cancellation.refundAmount, true)}.`}</p>
          {r.cancellation.resolutionNote && r.cancellation.status === "approved" && <p className="mt-1 text-sm text-ink-soft">{r.cancellation.resolutionNote}</p>}
          {r.refunds.length > 0 && <div className="mt-3"><RefundsList r={r} /></div>}
        </Section>
      )}
      {!r.cancellation && r.refunds.length > 0 && <Section title="Refunds"><RefundsList r={r} /></Section>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Itinerary" aside={r.itinerary[0] && <Link className="text-sm font-medium text-lagoon hover:underline" href="/account/trips">Add plans</Link>}>
          {r.itinerary.length === 0 ? <p className="text-sm text-ink-soft">{r.status === "cancelled" || r.status === "expired" ? "No itinerary — this booking is no longer active." : "Your itinerary appears here once the booking is confirmed."}</p> : (
            <ol className="relative space-y-4 border-l-2 border-seaglass pl-5">
              {r.itinerary.map((i) => (
                <li key={i.id}>
                  <span className="absolute -left-[9px] mt-1 h-4 w-4 rounded-full border-2 border-white bg-lagoon" aria-hidden />
                  <p className="text-sm font-semibold"><CalendarCheck className="mr-1 inline h-4 w-4 text-lagoon" />{i.title}</p>
                  <p className="text-sm text-ink-soft">{fmtDateTime(i.startsAt)}{i.location ? ` · ${i.location}` : ""}</p>
                </li>
              ))}
            </ol>
          )}
        </Section>
        <Section title="Price details"><PriceBreakdown q={r.priceBreakdown} showNightly={false} /></Section>
        <Section title="Guests"><GuestList r={r} /></Section>
        <Section title="Payment"><PaymentsList r={r} />
          {["pending_payment", "payment_failed"].includes(r.status) && r.holdId && <Link href={`/checkout/${r.holdId}`}><Button className="mt-3" variant="primary">Complete payment</Button></Link>}
        </Section>
      </div>
      <Section title="Getting there" aside={<MapPinned className="h-4 w-4 text-ink-soft" />}><MapEmbed lat={r.property.latitude} lng={r.property.longitude} address={r.property.address} title={r.property.name} /></Section>

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel this booking?">
        {quote.isLoading && <Skeleton className="h-24" />}
        {quote.isError && <ErrorState error={quote.error} />}
        {quote.data && (
          <div className="space-y-4">
            <div className="rounded-xl bg-mist p-4 text-sm">
              <p className="font-medium">{quote.data.explanation}</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div><p className="text-ink-soft">Cancellation fee</p><p className="font-display text-xl font-semibold">{inr(quote.data.fee, true)}</p></div>
                <div><p className="text-ink-soft">Refund to your card</p><p className="font-display text-xl font-semibold text-leaf">{inr(quote.data.refund_amount, true)}</p></div>
              </div>
            </div>
            {["late_cancellation", "non_refundable", "after_check_in"].includes(quote.data.policy_applied) && <p className="text-sm text-ink-soft">Because a fee applies, this goes to our support team as a request. They can review exceptions such as cancelled flights.</p>}
            <label className="block text-sm font-medium">Reason (optional)<Textarea className="mt-1" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></label>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setCancelOpen(false)}>Keep booking</Button>
              <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>{quote.data.policy_applied === "free_cancellation" || quote.data.policy_applied === "unpaid" ? "Cancel booking" : "Request cancellation"}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default function Page() { return <Suspense><BookingDetail /></Suspense>; }
