"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, CreditCard, Lock, TimerOff } from "lucide-react";
import SiteHeader from "@/components/SiteHeader";
import Guard from "@/components/Guard";
import PriceBreakdown from "@/components/PriceBreakdown";
import { Button, EmptyState, ErrorState, Field, Input, SmartImage, Spinner, Textarea, cx, fieldErrors, useToast } from "@/components/ui";
import { ApiError, api, apiFull } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
import type { Quote, Reservation } from "@/lib/types";

type Hold = {
  id: string; status: string; checkIn: string; checkOut: string; units: number; guests: number; quote: Quote; expiresAt: string; secondsRemaining: number; reservationId?: string;
  property: { name: string; slug: string; city: string; country: string; coverImage?: string; checkInTime: string; checkOutTime: string; freeCancelHours: number };
  roomType: { name: string }; ratePlan: { name: string; isRefundable: boolean; breakfastIncluded: boolean };
};

const TEST_CARDS = [
  { n: "4242 4242 4242 4242", l: "Payment succeeds" },
  { n: "4000 0000 0000 0002", l: "Card declined" },
  { n: "4000 0000 0000 9995", l: "Insufficient funds" },
  { n: "4000 0000 0000 0119", l: "Bank timeout, confirmed shortly after" },
];

function useCountdown(expiresAt?: string) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  return left;
}

function Checkout() {
  const { holdId } = useParams<{ holdId: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const toast = useToast();
  const hold = useQuery({ queryKey: ["hold", holdId], queryFn: () => api<Hold>(`/holds/${holdId}`), refetchOnWindowFocus: true });
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [step, setStep] = useState<"guests" | "payment">("guests");
  const left = useCountdown(hold.data?.expiresAt);

  const [g, setG] = useState(() => {
    const [f, ...l] = (user?.fullName || "").split(" ");
    return { firstName: f || "", lastName: l.join(" "), email: user?.email || "", phone: user?.phone || "", extra: "", requests: "" };
  });
  const [card, setCard] = useState({ number: "", name: "", exp: "", cvc: "" });
  const [cardError, setCardError] = useState<string | null>(null);
  const [paying, setPaying] = useState<"idle" | "processing">("idle");
  const idemKey = useRef<string>(crypto.randomUUID());


  // resume an in-progress checkout
  useEffect(() => {
    const h = hold.data;
    if (!h) return;
    if (h.status === "converted" && h.reservationId) router.replace(`/account/bookings/${h.reservationId}`);
    else if (h.reservationId && !reservation) api<Reservation>(`/reservations/${h.reservationId}`).then((r) => { setReservation(r); setStep("payment"); }).catch(() => {});
  }, [hold.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveGuests = useMutation({
    mutationFn: () => api<Reservation>("/reservations", { method: "POST", body: {
      holdId, specialRequests: g.requests || undefined,
      guests: [{ firstName: g.firstName, lastName: g.lastName, email: g.email, phone: g.phone || undefined },
        ...g.extra.split("\n").map((s) => s.trim()).filter(Boolean).map((n) => { const [f, ...l] = n.split(" "); return { firstName: f, lastName: l.join(" ") || "-" }; })],
    } }),
    onSuccess: (r) => { setReservation(r); setStep("payment"); },
    onError: (e) => { if (!(e instanceof ApiError && e.status === 422)) toast.error(e); if (e instanceof ApiError && e.status === 410) hold.refetch(); },
  });
  const gErr = fieldErrors(saveGuests.error);

  const pollPayment = async (paymentId: string) => {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const s = await api<{ status: string; reservationStatus: string; reservationId: string; failureMessage?: string }>(`/payments/${paymentId}/status`);
      if (s.status === "succeeded" && s.reservationStatus === "confirmed") return router.push(`/account/bookings/${s.reservationId}?confirmed=1`);
      if (s.status !== "initiated") { setPaying("idle"); setCardError(s.status === "failed" ? s.failureMessage || "Payment failed" : "We received your payment but couldn't secure the room. A full refund has been started."); return; }
    }
    setPaying("idle");
    setCardError("Your bank is taking longer than usual. Check My trips in a minute — you won't be charged twice.");
  };

  const pay = useMutation({
    mutationFn: async () => {
      const [mm, yy] = card.exp.split("/").map((s) => s.trim());
      return apiFull<{ status: string; paymentId: string; reservationId: string; reservationStatus: string }>("/payments", {
        method: "POST", headers: { "Idempotency-Key": idemKey.current },
        body: { reservationId: reservation!.id, card: { number: card.number.replace(/\s/g, ""), name: card.name, cvc: card.cvc, expMonth: Number(mm), expYear: 2000 + Number(yy) } },
      });
    },
    onSuccess: (res) => {
      if (res.status === 202) { setPaying("processing"); pollPayment(res.data.paymentId); return; }
      router.push(`/account/bookings/${res.data.reservationId}?confirmed=1`);
    },
    onError: (e) => {
      idemKey.current = crypto.randomUUID(); // a new attempt gets a new key
      if (e instanceof ApiError && e.status === 410) { hold.refetch(); return; }
      if (e instanceof ApiError && e.status === 422) { setCardError(Object.values(fieldErrors(e))[0] || e.message); return; }
      setCardError(e instanceof ApiError ? e.message : "Payment could not be completed.");
    },
  });

  const submitCard = (e: React.FormEvent) => {
    e.preventDefault();
    setCardError(null);
    if (!/^\d{12,19}$/.test(card.number.replace(/\s/g, ""))) return setCardError("Enter the full card number.");
    if (!/^\d{2}\s*\/\s*\d{2}$/.test(card.exp)) return setCardError("Enter the expiry as MM/YY.");
    if (!/^\d{3,4}$/.test(card.cvc)) return setCardError("Enter the 3 or 4 digit security code.");
    if (card.name.trim().length < 2) return setCardError("Enter the name on the card.");
    pay.mutate();
  };

  if (hold.isLoading) return <Spinner label="Loading your booking" />;
  if (hold.isError) return <div className="mx-auto max-w-xl px-5 py-16"><ErrorState error={hold.error} /></div>;
  const h = hold.data!;
  const expired = h.status === "expired" || h.status === "released" || left === 0;

  if (expired) {
    return (
      <div className="mx-auto max-w-xl px-5 py-20">
        <EmptyState icon={<TimerOff className="h-6 w-6" />} title="Your room hold has ended" action={<Link href={`/hotels/${h.property.slug}?checkIn=${h.checkIn}&checkOut=${h.checkOut}&guests=${h.guests}`}><Button>Check availability again</Button></Link>}>
          We kept {h.roomType.name} at {h.property.name} for 10 minutes. It&apos;s back on sale now, and you have not been charged.
        </EmptyState>
      </div>
    );
  }

  const mins = Math.floor((left ?? 0) / 60); const secs = String((left ?? 0) % 60).padStart(2, "0");
  return (
    <main className="mx-auto grid max-w-6xl gap-10 px-5 py-8 lg:grid-cols-[1fr_380px]">
      <div>
        <div className={cx("mb-6 flex items-center justify-between rounded-xl px-4 py-3 text-sm font-medium", (left ?? 600) < 120 ? "bg-[#fbe5e1] text-chili" : "bg-seaglass text-lagoon")} role="timer" aria-live="off">
          <span>Room held for you — complete booking within <strong className="font-display text-base tabular-nums">{mins}:{secs}</strong></span>
          <button className="underline underline-offset-2" onClick={async () => { await api(`/holds/${holdId}`, { method: "DELETE" }); router.push(`/hotels/${h.property.slug}`); }}>Release room</button>
        </div>

        <ol className="mb-6 flex items-center gap-3 text-sm font-semibold" aria-label="Checkout steps">
          <li className={cx("flex items-center gap-2", step === "guests" ? "text-lagoon" : "text-leaf")}><span className={cx("flex h-6 w-6 items-center justify-center rounded-full text-xs", step === "guests" ? "bg-lagoon text-white" : "bg-leaf text-white")}>{step === "guests" ? "1" : <Check className="h-3.5 w-3.5" />}</span>Guest details</li>
          <li className="h-px w-8 bg-line" aria-hidden />
          <li className={cx("flex items-center gap-2", step === "payment" ? "text-lagoon" : "text-ink-soft")}><span className={cx("flex h-6 w-6 items-center justify-center rounded-full text-xs", step === "payment" ? "bg-lagoon text-white" : "bg-mist")}>2</span>Payment</li>
        </ol>

        {step === "guests" && (
          <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); saveGuests.mutate(); }} noValidate>
            <h1 className="text-2xl font-bold">Who&apos;s staying?</h1>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="First name" error={gErr["guests.0.firstName"]}><Input required value={g.firstName} onChange={(e) => setG({ ...g, firstName: e.target.value })} autoComplete="given-name" /></Field>
              <Field label="Last name" error={gErr["guests.0.lastName"]}><Input required value={g.lastName} onChange={(e) => setG({ ...g, lastName: e.target.value })} autoComplete="family-name" /></Field>
              <Field label="Email for confirmation" error={gErr["guests.0.email"] || gErr["guests"]}><Input type="email" required value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} autoComplete="email" /></Field>
              <Field label="Mobile number" error={gErr["guests.0.phone"]} hint="The hotel may call about arrival"><Input type="tel" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} autoComplete="tel" placeholder="+91 98765 43210" /></Field>
            </div>
            {h.guests > 1 && <Field label="Other guests (optional)" hint="One full name per line"><Textarea value={g.extra} onChange={(e) => setG({ ...g, extra: e.target.value })} placeholder={"Rahul Iyer"} /></Field>}
            <Field label="Special requests (optional)" hint="Not guaranteed — the property will try to accommodate" error={gErr["specialRequests"]}><Textarea maxLength={500} value={g.requests} onChange={(e) => setG({ ...g, requests: e.target.value })} placeholder="Late arrival, high floor, airport pickup…" /></Field>
            <Button size="lg" type="submit" loading={saveGuests.isPending}>Continue to payment</Button>
          </form>
        )}

        {step === "payment" && reservation && (
          <form onSubmit={submitCard} className="space-y-5" noValidate>
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-bold">Pay securely</h1>
              <button type="button" className="text-sm font-medium text-lagoon hover:underline" onClick={() => setStep("guests")}>Edit guest details</button>
            </div>
            <div className="rounded-xl border border-dashed border-marigold bg-[#fff8ea] p-4 text-sm">
              <p className="font-semibold">Sandbox payments — no real money moves</p>
              <p className="mt-1 text-ink-soft">Use any future expiry and any CVC. Choose a test card:</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {TEST_CARDS.map((c) => <button type="button" key={c.n} onClick={() => setCard({ ...card, number: c.n, exp: card.exp || "12/30", cvc: card.cvc || "123", name: card.name || `${g.firstName} ${g.lastName}`.trim() })} className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-left text-xs hover:border-lagoon"><span className="block font-mono">{c.n}</span><span className="text-ink-soft">{c.l}</span></button>)}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <Field label="Card number" className="sm:col-span-4"><div className="relative"><CreditCard className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-soft" /><Input className="pl-9 tabular-nums" inputMode="numeric" autoComplete="cc-number" value={card.number} onChange={(e) => setCard({ ...card, number: e.target.value.replace(/[^\d ]/g, "").slice(0, 23) })} placeholder="1234 5678 9012 3456" /></div></Field>
              <Field label="Name on card" className="sm:col-span-2"><Input autoComplete="cc-name" value={card.name} onChange={(e) => setCard({ ...card, name: e.target.value })} /></Field>
              <Field label="Expiry (MM/YY)"><Input autoComplete="cc-exp" placeholder="12/30" value={card.exp} onChange={(e) => setCard({ ...card, exp: e.target.value.slice(0, 7) })} /></Field>
              <Field label="CVC"><Input autoComplete="cc-csc" inputMode="numeric" value={card.cvc} onChange={(e) => setCard({ ...card, cvc: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></Field>
            </div>
            {cardError && <p className="rounded-lg bg-[#fbe5e1] px-4 py-3 text-sm font-medium text-chili" role="alert">{cardError} Your room is still held — you can try another card.</p>}
            {paying === "processing" && <p className="rounded-lg bg-seaglass px-4 py-3 text-sm font-medium text-lagoon" role="status">Confirming your payment with the bank… this page will update automatically.</p>}
            <Button size="lg" variant="primary" type="submit" loading={pay.isPending || paying === "processing"} className="w-full sm:w-auto"><Lock className="h-4 w-4" />Pay {reservation && `₹${Number(reservation.totalAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`}</Button>
            <p className="text-xs text-ink-soft">Your booking is confirmed only after the payment succeeds. Reference {reservation.reference}.</p>
          </form>
        )}
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div className="overflow-hidden rounded-2xl border border-line">
          <SmartImage src={h.property.coverImage} alt={h.property.name} className="h-40 w-full" />
          <div className="p-5">
            <p className="text-lg font-semibold">{h.property.name}</p>
            <p className="text-sm text-ink-soft">{h.property.city}, {h.property.country}</p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-ink-soft">Check-in</dt><dd className="font-semibold">{fmtDate(h.checkIn)}</dd><dd className="text-xs text-ink-soft">from {h.property.checkInTime.slice(0, 5)}</dd></div>
              <div><dt className="text-ink-soft">Check-out</dt><dd className="font-semibold">{fmtDate(h.checkOut)}</dd><dd className="text-xs text-ink-soft">by {h.property.checkOutTime.slice(0, 5)}</dd></div>
              <div className="col-span-2"><dt className="text-ink-soft">Room</dt><dd className="font-semibold">{h.units > 1 ? `${h.units} × ` : ""}{h.roomType.name} · {h.ratePlan.name}</dd><dd className="text-xs text-ink-soft">{h.guests} guest{h.guests > 1 ? "s" : ""}{h.ratePlan.breakfastIncluded ? " · breakfast included" : ""}</dd></div>
            </dl>
            <p className={cx("mt-3 text-xs font-medium", h.ratePlan.isRefundable ? "text-leaf" : "text-ink-soft")}>{h.ratePlan.isRefundable ? `Free cancellation until ${h.property.freeCancelHours}h before check-in` : "Non-refundable rate"}</p>
            <div className="mt-4 border-t border-line pt-4"><PriceBreakdown q={h.quote} /></div>
          </div>
        </div>
      </aside>
    </main>
  );
}

export default function CheckoutPage() {
  return (<><SiteHeader /><Guard roles={["traveler"]}><Checkout /></Guard></>);
}
