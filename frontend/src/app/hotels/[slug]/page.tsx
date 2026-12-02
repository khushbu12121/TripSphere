"use client";
import { Suspense, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BedDouble, Clock, Coffee, Maximize2, ShieldCheck, Star, Users } from "lucide-react";
import SiteHeader, { SiteFooter } from "@/components/SiteHeader";
import MapEmbed from "@/components/MapEmbed";
import { Button, ErrorState, Input, SmartImage, Skeleton, cx, useToast } from "@/components/ui";
import { validateSearch } from "@/components/SearchTicket";
import { ApiError, api, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { addDaysIso, humanize, inr, isoToday, nightsBetween } from "@/lib/format";
import type { Property } from "@/lib/types";

type Option = { ratePlanId: string; name: string; description?: string; isRefundable?: boolean; breakfastIncluded?: boolean; available: boolean; reason?: string; total?: string; averageNightlyRate?: string; discountTotal?: string; taxLabel?: string };
type Avail = { nights: number; roomTypes: { roomTypeId: string; name: string; availableUnits: number; bookable: boolean; reason: string | null; lowAvailability: boolean; options: Option[] }[] };

function HotelView() {
  const { slug } = useParams<{ slug: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [stay, setStay] = useState({
    checkIn: sp.get("checkIn") || addDaysIso(isoToday(), 7), checkOut: sp.get("checkOut") || addDaysIso(isoToday(), 9),
    guests: Number(sp.get("guests") || 2), rooms: Number(sp.get("rooms") || 1), promoCode: "",
  });
  const [applied, setApplied] = useState(stay);
  const [formError, setFormError] = useState<string | null>(null);

  const prop = useQuery({ queryKey: ["property", slug], queryFn: () => api<Property>(`/properties/${slug}`) });
  const avail = useQuery({
    queryKey: ["availability", prop.data?.id, applied],
    enabled: !!prop.data,
    queryFn: () => api<Avail>(`/properties/${prop.data!.id}/availability${qs({ checkIn: applied.checkIn, checkOut: applied.checkOut, guests: applied.guests, rooms: applied.rooms, promoCode: applied.promoCode })}`),
  });

  const reserve = useMutation({
    mutationFn: (o: { roomTypeId: string; ratePlanId: string }) => api<{ id: string }>("/holds", {
      method: "POST", body: { ...o, checkIn: applied.checkIn, checkOut: applied.checkOut, guests: applied.guests, units: applied.rooms, promoCode: applied.promoCode || undefined },
      headers: { "Idempotency-Key": `hold-${o.ratePlanId}-${applied.checkIn}-${applied.checkOut}-${Date.now()}` },
    }),
    onSuccess: (h) => router.push(`/checkout/${h.id}`),
    onError: (e) => {
      toast.error(e);
      if (e instanceof ApiError && e.code === "ROOM_UNAVAILABLE") qc.invalidateQueries({ queryKey: ["availability"] });
    },
  });

  const onReserve = (roomTypeId: string, ratePlanId: string) => {
    if (!user) return router.push(`/login${qs({ next: `/hotels/${slug}${qs({ checkIn: applied.checkIn, checkOut: applied.checkOut, guests: applied.guests, rooms: applied.rooms })}` })}`);
    if (user.role !== "traveler") return toast.error("Bookings are made from a traveler account. Sign in as a traveler to reserve.");
    reserve.mutate({ roomTypeId, ratePlanId });
  };

  if (prop.isLoading) return <div className="mx-auto max-w-7xl space-y-4 px-5 py-8"><Skeleton className="h-[420px]" /><Skeleton className="h-40" /></div>;
  if (prop.isError) return <div className="mx-auto max-w-3xl px-5 py-16"><ErrorState error={prop.error} /></div>;
  const p = prop.data!;
  const imgs = p.images;

  return (
    <main className="mx-auto max-w-7xl px-5 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm capitalize text-ink-soft">{p.propertyType} · {"★".repeat(p.starRating)} · {p.city}, {p.country}</p>
          <h1 className="mt-1 text-4xl font-bold md:text-5xl">{p.name}</h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 rounded-lg bg-lagoon px-2.5 py-1.5 text-lg font-bold text-white"><Star className="h-4 w-4 fill-marigold text-marigold" />{Number(p.guestRating).toFixed(1)}</span>
          <span className="text-sm text-ink-soft">{p.reviewCount.toLocaleString("en-IN")} verified reviews</span>
        </div>
      </div>

      <div className="mt-6 grid h-[300px] grid-cols-4 grid-rows-2 gap-2 overflow-hidden rounded-2xl md:h-[440px]">
        <SmartImage src={imgs[0]?.url} alt={imgs[0]?.alt || p.name} className="col-span-4 row-span-2 h-full w-full md:col-span-2" />
        {imgs.slice(1, 4).map((im, i) => <SmartImage key={im.id} src={im.url} alt={im.alt} className={cx("hidden h-full w-full md:block", i === 0 && "md:col-span-2")} />)}
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_360px]">
        <div className="space-y-10">
          <section>
            <p className="max-w-[68ch] text-[17px] leading-relaxed text-ink">{p.description}</p>
            <div className="mt-5 flex flex-wrap gap-2">{p.amenities.map((a) => <span key={a} className="rounded-full border border-line px-3 py-1 text-sm">{humanize(a)}</span>)}</div>
          </section>

          <section id="rooms" aria-label="Rooms and rates">
            <h2 className="text-2xl font-bold">Rooms for your dates</h2>
            <p className="mt-1 text-sm text-ink-soft">{avail.data ? `${avail.data.nights} night${avail.data.nights > 1 ? "s" : ""}, ${applied.guests} guest${applied.guests > 1 ? "s" : ""}${applied.rooms > 1 ? `, ${applied.rooms} rooms` : ""}. Prices are totals including taxes.` : "Checking live availability…"}</p>
            {avail.isError && <div className="mt-4"><ErrorState error={avail.error} onRetry={() => avail.refetch()} /></div>}
            <div className="mt-5 space-y-5">
              {p.roomTypes.map((rt) => {
                const a = avail.data?.roomTypes.find((x) => x.roomTypeId === rt.id);
                return (
                  <article key={rt.id} className="overflow-hidden rounded-2xl border border-line">
                    <div className="grid md:grid-cols-[240px_1fr]">
                      <SmartImage src={rt.imageUrl} alt={rt.name} className="h-48 w-full md:h-full" />
                      <div className="p-5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <h3 className="text-xl font-semibold">{rt.name}</h3>
                          {a?.lowAvailability && <span className="text-sm font-semibold text-chili">Only {a.availableUnits} left</span>}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-soft">
                          <span className="flex items-center gap-1.5"><BedDouble className="h-4 w-4" />{rt.bedType}</span>
                          <span className="flex items-center gap-1.5"><Users className="h-4 w-4" />Up to {rt.maxGuests} guests</span>
                          {rt.sizeSqm && <span className="flex items-center gap-1.5"><Maximize2 className="h-4 w-4" />{rt.sizeSqm} m²</span>}
                        </div>
                        <p className="mt-2 text-sm text-ink-soft">{rt.amenities.map(humanize).join(", ")}</p>
                        {!avail.data && avail.isLoading && <Skeleton className="mt-4 h-14" />}
                        {a && !a.bookable && <p className="mt-4 rounded-lg bg-mist px-3 py-2 text-sm font-medium text-ink-soft">{a.reason}</p>}
                        {a?.bookable && (
                          <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
                            {a.options.map((o) => (
                              <li key={o.ratePlanId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:flex-nowrap">
                                <div className="min-w-0 flex-1">
                                  <p className="font-semibold">{o.name}</p>
                                  {o.available ? (
                                    <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
                                      {o.isRefundable ? <span className="flex items-center gap-1 text-leaf"><ShieldCheck className="h-3.5 w-3.5" />Free cancellation up to {p.cancellationPolicy.freeCancelHours}h before check-in</span> : <span className="text-ink-soft">Non-refundable</span>}
                                      {o.breakfastIncluded && <span className="flex items-center gap-1 text-ink-soft"><Coffee className="h-3.5 w-3.5" />Breakfast included</span>}
                                    </p>
                                  ) : <p className="text-xs text-ink-soft">{o.reason}</p>}
                                </div>
                                {o.available && (
                                  <div className="flex shrink-0 items-center gap-4">
                                    <div className="text-right">
                                      <p className="font-display text-xl font-semibold">{inr(o.total)}</p>
                                      <p className="text-xs text-ink-soft">{inr(o.averageNightlyRate)}/night{Number(o.discountTotal) > 0 && <span className="text-leaf"> · saves {inr(o.discountTotal)}</span>}</p>
                                    </div>
                                    <Button variant="primary" loading={reserve.isPending && reserve.variables?.ratePlanId === o.ratePlanId} onClick={() => onReserve(rt.id, o.ratePlanId)}>Reserve</Button>
                                  </div>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section>
            <h2 className="text-2xl font-bold">Location</h2>
            <div className="mt-4"><MapEmbed lat={p.latitude} lng={p.longitude} address={p.address} title={p.name} /></div>
          </section>

          <section className="grid gap-6 sm:grid-cols-2">
            <div><h2 className="text-lg font-semibold">Check-in and check-out</h2><p className="mt-1 flex items-center gap-2 text-sm text-ink-soft"><Clock className="h-4 w-4" />Check-in from {p.checkInTime}, check-out by {p.checkOutTime} (local time)</p></div>
            <div><h2 className="text-lg font-semibold">Cancellation</h2><p className="mt-1 text-sm text-ink-soft">Flexible rates cancel free until {p.cancellationPolicy.freeCancelHours} hours before check-in. Later cancellations are charged {Number(p.cancellationPolicy.lateCancelFeePct)}% of the booking. Non-refundable rates can&apos;t be refunded.</p></div>
          </section>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <form className="rounded-2xl border border-line p-5" onSubmit={(e) => {
            e.preventDefault();
            const err = validateSearch({ destination: "", ...stay });
            setFormError(err);
            if (!err) { setApplied(stay); document.getElementById("rooms")?.scrollIntoView({ behavior: "smooth" }); }
          }}>
            <h2 className="text-lg font-semibold">Your stay</h2>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <label className="text-sm font-medium">Check-in<Input type="date" min={isoToday()} value={stay.checkIn} onChange={(e) => setStay({ ...stay, checkIn: e.target.value, checkOut: e.target.value >= stay.checkOut ? addDaysIso(e.target.value, 1) : stay.checkOut })} className="mt-1" /></label>
              <label className="text-sm font-medium">Check-out<Input type="date" min={addDaysIso(stay.checkIn, 1)} value={stay.checkOut} onChange={(e) => setStay({ ...stay, checkOut: e.target.value })} className="mt-1" /></label>
              <label className="text-sm font-medium">Guests<Input type="number" min={1} max={20} value={stay.guests} onChange={(e) => setStay({ ...stay, guests: Number(e.target.value) })} className="mt-1" /></label>
              <label className="text-sm font-medium">Rooms<Input type="number" min={1} max={5} value={stay.rooms} onChange={(e) => setStay({ ...stay, rooms: Number(e.target.value) })} className="mt-1" /></label>
              <label className="col-span-2 text-sm font-medium">Promo code<Input placeholder="e.g. WELCOME10" value={stay.promoCode} onChange={(e) => setStay({ ...stay, promoCode: e.target.value.toUpperCase() })} className="mt-1" /></label>
            </div>
            {formError && <p className="mt-2 text-sm text-chili" role="alert">{formError}</p>}
            <Button className="mt-4 w-full" type="submit">Check availability</Button>
            <p className="mt-3 text-center text-xs text-ink-soft">{stay.checkIn < stay.checkOut ? `${nightsBetween(stay.checkIn, stay.checkOut)} nights · ` : ""}You won&apos;t be charged yet</p>
          </form>
        </aside>
      </div>
    </main>
  );
}

export default function HotelPage() {
  return (<><SiteHeader /><Suspense fallback={<div className="mx-auto max-w-7xl px-5 py-8"><Skeleton className="h-[420px]" /></div>}><HotelView /></Suspense><SiteFooter /></>);
}
