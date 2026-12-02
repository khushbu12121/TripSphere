"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ExternalLink, Plus, RefreshCw, Trash2 } from "lucide-react";
import { PageHeader, Panel } from "@/components/PortalShell";
import PropertyForm, { toPayload, type PropertyInput } from "@/components/PropertyForm";
import { Button, ErrorState, Field, Input, Modal, Select, Skeleton, SmartImage, StatusBadge, Tabs, Textarea, cx, fieldErrors, useToast } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { addDaysIso, fmtDate, inr, isoToday } from "@/lib/format";

type Plan = { id: string; name: string; description: string; is_refundable: boolean; discount_pct: string; extra_per_night: string; breakfast_included: boolean; min_nights: number; is_active: boolean };
type Season = { id: string; name: string; start_date: string; end_date: string; multiplier: string };
type RT = { id: string; name: string; description: string; bed_type: string; size_sqm?: number; base_occupancy: number; max_guests: number; base_price: string; extra_guest_fee: string; total_units: number; amenities: string[]; image_url?: string; is_active: boolean; ratePlans: Plan[]; seasonalRates: Season[] };
type Prop = { id: string; name: string; slug: string; description: string; property_type: string; city: string; state?: string; country: string; address: string; latitude?: string; longitude?: string; star_rating: number; amenities: string[]; check_in_time: string; check_out_time: string; free_cancel_hours: number; late_cancel_fee_pct: string; status: string; images: { id: string; url: string; alt_text: string }[]; roomTypes: RT[] };

type Tab = "details" | "rooms" | "inventory";

function PropertyManage() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const tab = (sp.get("tab") as Tab) || "details";
  const q = useQuery({ queryKey: ["mgr-prop", id], queryFn: () => api<Prop>(`/manager/properties/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} />;
  const p = q.data!;
  return (
    <>
      <Link href="/manager/properties" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-ink-soft hover:text-ink"><ChevronLeft className="h-4 w-4" />Properties</Link>
      <PageHeader title={p.name} sub={`${p.city}, ${p.country}`} actions={<><StatusBadge status={p.status} /><Link href={`/hotels/${p.slug}`} target="_blank" className="inline-flex items-center gap-1 text-sm font-medium text-lagoon hover:underline">View listing<ExternalLink className="h-3.5 w-3.5" /></Link></>} />
      <Tabs value={tab} onChange={(t) => router.replace(`/manager/properties/${id}?tab=${t}`)} items={[{ value: "details", label: "Details & photos" }, { value: "rooms", label: "Rooms & rates", count: p.roomTypes.length }, { value: "inventory", label: "Availability" }]} />
      <div className="mt-6">
        {tab === "details" && <DetailsTab p={p} />}
        {tab === "rooms" && <RoomsTab p={p} />}
        {tab === "inventory" && <InventoryTab p={p} />}
      </div>
    </>
  );
}

function DetailsTab({ p }: { p: Prop }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [img, setImg] = useState("");
  const save = useMutation({
    mutationFn: (f: PropertyInput) => api(`/manager/properties/${p.id}`, { method: "PATCH", body: toPayload(f) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["mgr-prop", p.id] }); qc.invalidateQueries({ queryKey: ["mgr-props"] }); toast.success("Property saved"); },
  });
  const status = useMutation({
    mutationFn: (s: string) => api(`/manager/properties/${p.id}`, { method: "PATCH", body: { status: s } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["mgr-prop", p.id] }); toast.success("Listing status updated"); }, onError: (e) => toast.error(e),
  });
  const addImg = useMutation({ mutationFn: () => api(`/manager/properties/${p.id}/images`, { method: "POST", body: { url: img, altText: p.name } }), onSuccess: () => { setImg(""); qc.invalidateQueries({ queryKey: ["mgr-prop", p.id] }); }, onError: (e) => toast.error(e) });
  const delImg = useMutation({ mutationFn: (imageId: string) => api(`/manager/properties/${p.id}/images/${imageId}`, { method: "DELETE" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["mgr-prop", p.id] }) });
  const initial: PropertyInput = { name: p.name, description: p.description, propertyType: p.property_type, city: p.city, state: p.state || "", country: p.country, address: p.address, starRating: p.star_rating, amenities: p.amenities.join(", "), checkInTime: p.check_in_time.slice(0, 5), checkOutTime: p.check_out_time.slice(0, 5), freeCancelHours: p.free_cancel_hours, lateCancelFeePct: Number(p.late_cancel_fee_pct), latitude: p.latitude || "", longitude: p.longitude || "" };
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <Panel title="Listing details"><PropertyForm initial={initial} onSubmit={(f) => save.mutate(f)} submitting={save.isPending} error={save.error} submitLabel="Save changes" /></Panel>
      <div className="space-y-6">
        <Panel title="Visibility">
          <p className="text-sm text-ink-soft">{p.status === "active" ? "Guests can find and book this property." : "Hidden from search. Existing bookings are unaffected."}</p>
          <Button className="mt-3" variant="outline" loading={status.isPending} onClick={() => status.mutate(p.status === "active" ? "inactive" : "active")}>{p.status === "active" ? "Hide from search" : "Publish listing"}</Button>
        </Panel>
        <Panel title="Photos">
          <div className="grid grid-cols-2 gap-2">
            {p.images.map((im) => (
              <div key={im.id} className="group relative">
                <SmartImage src={im.url} alt={im.alt_text} className="h-24 w-full rounded-lg" />
                <button aria-label="Remove photo" onClick={() => delImg.mutate(im.id)} className="absolute right-1 top-1 rounded-md bg-white/90 p-1 text-chili opacity-0 group-hover:opacity-100 focus:opacity-100"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (img) addImg.mutate(); }}>
            <Input placeholder="https://… image URL" value={img} onChange={(e) => setImg(e.target.value)} aria-label="Image URL" />
            <Button variant="outline" type="submit" loading={addImg.isPending}>Add</Button>
          </form>
        </Panel>
      </div>
    </div>
  );
}

const emptyRoom = { name: "", description: "", bedType: "King", sizeSqm: "", baseOccupancy: 2, maxGuests: 2, basePrice: "", extraGuestFee: "0", totalUnits: 5, amenities: "wifi, air-conditioning", imageUrl: "" };

function RoomsTab({ p }: { p: Prop }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [roomModal, setRoomModal] = useState<{ mode: "new" } | { mode: "edit"; rt: RT } | null>(null);
  const [r, setR] = useState(emptyRoom);
  const [planFor, setPlanFor] = useState<RT | null>(null);
  const [plan, setPlan] = useState({ name: "", description: "", isRefundable: true, discountPct: 0, extraPerNight: "0", breakfastIncluded: false, minNights: 1 });
  const [seasonFor, setSeasonFor] = useState<RT | null>(null);
  const [season, setSeason] = useState({ name: "", startDate: isoToday(), endDate: addDaysIso(isoToday(), 7), multiplier: "1.2" });
  const refresh = () => qc.invalidateQueries({ queryKey: ["mgr-prop", p.id] });

  const saveRoom = useMutation({
    mutationFn: () => {
      const body = { ...r, sizeSqm: r.sizeSqm ? Number(r.sizeSqm) : null, amenities: r.amenities.split(",").map((s) => s.trim()).filter(Boolean), imageUrl: r.imageUrl || null };
      return roomModal?.mode === "edit" ? api(`/manager/room-types/${roomModal.rt.id}`, { method: "PATCH", body }) : api(`/manager/properties/${p.id}/room-types`, { method: "POST", body });
    },
    onSuccess: () => { setRoomModal(null); refresh(); toast.success("Room type saved"); },
    onError: (e) => { if (fieldErrors(e) && Object.keys(fieldErrors(e)).length === 0) toast.error(e); },
  });
  const savePlan = useMutation({ mutationFn: () => api(`/manager/room-types/${planFor!.id}/rate-plans`, { method: "POST", body: plan }), onSuccess: () => { setPlanFor(null); refresh(); toast.success("Rate plan added"); } });
  const togglePlan = useMutation({ mutationFn: (pl: Plan) => api(`/manager/rate-plans/${pl.id}`, { method: "PATCH", body: { isActive: !pl.is_active } }), onSuccess: refresh, onError: (e) => toast.error(e) });
  const toggleRoom = useMutation({ mutationFn: (rt: RT) => api(`/manager/room-types/${rt.id}`, { method: "PATCH", body: { isActive: !rt.is_active } }), onSuccess: refresh, onError: (e) => toast.error(e) });
  const saveSeason = useMutation({ mutationFn: () => api(`/manager/room-types/${seasonFor!.id}/seasonal-rates`, { method: "POST", body: { ...season, multiplier: Number(season.multiplier) } }), onSuccess: () => { setSeasonFor(null); refresh(); toast.success("Seasonal rate added"); } });
  const delSeason = useMutation({ mutationFn: (sid: string) => api(`/manager/seasonal-rates/${sid}`, { method: "DELETE" }), onSuccess: refresh });
  const re = fieldErrors(saveRoom.error); const pe = fieldErrors(savePlan.error); const se = fieldErrors(saveSeason.error);

  return (
    <>
      <div className="mb-4 flex justify-end"><Button onClick={() => { setR(emptyRoom); setRoomModal({ mode: "new" }); }}><Plus className="h-4 w-4" />Add room type</Button></div>
      {p.roomTypes.length === 0 && <Panel><p className="py-8 text-center text-ink-soft">Add a room type so guests can book this property.</p></Panel>}
      <div className="space-y-5">
        {p.roomTypes.map((rt) => (
          <Panel key={rt.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex gap-4">
                <SmartImage src={rt.image_url} alt={rt.name} className="h-20 w-28 shrink-0 rounded-lg" />
                <div>
                  <h3 className="flex items-center gap-2 text-lg font-semibold">{rt.name}{!rt.is_active && <StatusBadge status="inactive" />}</h3>
                  <p className="text-sm text-ink-soft">{rt.bed_type} · up to {rt.max_guests} guests · {rt.total_units} rooms · base {inr(rt.base_price)}/night{Number(rt.extra_guest_fee) > 0 && ` · extra guest ${inr(rt.extra_guest_fee)}`}</p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => { setR({ name: rt.name, description: rt.description, bedType: rt.bed_type, sizeSqm: rt.size_sqm ? String(rt.size_sqm) : "", baseOccupancy: rt.base_occupancy, maxGuests: rt.max_guests, basePrice: rt.base_price, extraGuestFee: rt.extra_guest_fee, totalUnits: rt.total_units, amenities: rt.amenities.join(", "), imageUrl: rt.image_url || "" }); setRoomModal({ mode: "edit", rt }); }}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => toggleRoom.mutate(rt)}>{rt.is_active ? "Stop selling" : "Resume selling"}</Button>
              </div>
            </div>
            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between"><h4 className="text-sm font-semibold">Rate plans</h4><button className="text-sm font-medium text-lagoon hover:underline" onClick={() => { setPlan({ name: "", description: "", isRefundable: true, discountPct: 0, extraPerNight: "0", breakfastIncluded: false, minNights: 1 }); setPlanFor(rt); }}>Add rate plan</button></div>
                <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                  {rt.ratePlans.map((pl) => (
                    <li key={pl.id} className={cx("flex items-center justify-between gap-2 px-3 py-2", !pl.is_active && "opacity-50")}>
                      <span><span className="font-medium">{pl.name}</span> <span className="text-ink-soft">{[Number(pl.discount_pct) > 0 && `${Number(pl.discount_pct)}% off`, !pl.is_refundable && "non-refundable", pl.breakfast_included && `breakfast +${inr(pl.extra_per_night)}`, pl.min_nights > 1 && `min ${pl.min_nights} nights`].filter(Boolean).join(" · ")}</span></span>
                      <button className="text-xs font-medium text-lagoon hover:underline" onClick={() => togglePlan.mutate(pl)}>{pl.is_active ? "Disable" : "Enable"}</button>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between"><h4 className="text-sm font-semibold">Seasonal rates</h4><button className="text-sm font-medium text-lagoon hover:underline" onClick={() => setSeasonFor(rt)}>Add season</button></div>
                <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                  {rt.seasonalRates.length === 0 && <li className="px-3 py-2 text-ink-soft">Base price all year.</li>}
                  {rt.seasonalRates.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span><span className="font-medium">{s.name}</span> <span className="text-ink-soft">{fmtDate(s.start_date)} – {fmtDate(s.end_date)} · ×{Number(s.multiplier)} ({inr(Number(rt.base_price) * Number(s.multiplier))})</span></span>
                      <button aria-label={`Delete ${s.name}`} className="rounded p-1 text-ink-soft hover:text-chili" onClick={() => delSeason.mutate(s.id)}><Trash2 className="h-3.5 w-3.5" /></button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Panel>
        ))}
      </div>

      <Modal open={!!roomModal} onClose={() => setRoomModal(null)} title={roomModal?.mode === "edit" ? "Edit room type" : "Add room type"} wide>
        <form className="grid gap-4 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); saveRoom.mutate(); }} noValidate>
          <Field label="Name" error={re.name} className="sm:col-span-2"><Input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} /></Field>
          <Field label="Bed" error={re.bedType}><Input value={r.bedType} onChange={(e) => setR({ ...r, bedType: e.target.value })} /></Field>
          <Field label="Base price / night (₹)" error={re.basePrice}><Input inputMode="decimal" value={r.basePrice} onChange={(e) => setR({ ...r, basePrice: e.target.value })} /></Field>
          <Field label="Rooms of this type" error={re.totalUnits || (saveRoom.error as any)?.code === "CAPACITY_CONFLICT" ? (saveRoom.error as Error)?.message : undefined}><Input type="number" min={0} value={r.totalUnits} onChange={(e) => setR({ ...r, totalUnits: Number(e.target.value) })} /></Field>
          <Field label="Size (m²)" error={re.sizeSqm}><Input type="number" value={r.sizeSqm} onChange={(e) => setR({ ...r, sizeSqm: e.target.value })} /></Field>
          <Field label="Guests included" error={re.baseOccupancy}><Input type="number" min={1} value={r.baseOccupancy} onChange={(e) => setR({ ...r, baseOccupancy: Number(e.target.value) })} /></Field>
          <Field label="Max guests" error={re.maxGuests}><Input type="number" min={1} value={r.maxGuests} onChange={(e) => setR({ ...r, maxGuests: Number(e.target.value) })} /></Field>
          <Field label="Extra guest fee (₹/night)" error={re.extraGuestFee}><Input inputMode="decimal" value={r.extraGuestFee} onChange={(e) => setR({ ...r, extraGuestFee: e.target.value })} /></Field>
          <Field label="Amenities" hint="Comma separated" className="sm:col-span-3"><Input value={r.amenities} onChange={(e) => setR({ ...r, amenities: e.target.value })} /></Field>
          <Field label="Photo URL" error={re.imageUrl} className="sm:col-span-3"><Input value={r.imageUrl} onChange={(e) => setR({ ...r, imageUrl: e.target.value })} /></Field>
          <Field label="Description" className="sm:col-span-3"><Textarea value={r.description} onChange={(e) => setR({ ...r, description: e.target.value })} /></Field>
          {saveRoom.error && !Object.keys(re).length && <p className="text-sm text-chili sm:col-span-3" role="alert">{(saveRoom.error as Error).message}</p>}
          <div className="sm:col-span-3"><Button type="submit" loading={saveRoom.isPending}>Save room type</Button></div>
        </form>
      </Modal>

      <Modal open={!!planFor} onClose={() => setPlanFor(null)} title={`New rate plan · ${planFor?.name}`}>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); savePlan.mutate(); }}>
          <Field label="Name" error={pe.name} className="sm:col-span-2"><Input value={plan.name} onChange={(e) => setPlan({ ...plan, name: e.target.value })} placeholder="Early bird" /></Field>
          <Field label="Discount (%)" error={pe.discountPct}><Input type="number" min={0} max={90} value={plan.discountPct} onChange={(e) => setPlan({ ...plan, discountPct: Number(e.target.value) })} /></Field>
          <Field label="Minimum nights" error={pe.minNights}><Input type="number" min={1} value={plan.minNights} onChange={(e) => setPlan({ ...plan, minNights: Number(e.target.value) })} /></Field>
          <Field label="Add-on per night (₹)" hint="e.g. breakfast" error={pe.extraPerNight}><Input value={plan.extraPerNight} onChange={(e) => setPlan({ ...plan, extraPerNight: e.target.value })} /></Field>
          <div className="space-y-2 pt-6 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-lagoon" checked={plan.isRefundable} onChange={(e) => setPlan({ ...plan, isRefundable: e.target.checked })} />Refundable</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-lagoon" checked={plan.breakfastIncluded} onChange={(e) => setPlan({ ...plan, breakfastIncluded: e.target.checked })} />Breakfast included</label>
          </div>
          <Field label="Description" className="sm:col-span-2"><Input value={plan.description} onChange={(e) => setPlan({ ...plan, description: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Button type="submit" loading={savePlan.isPending}>Add rate plan</Button></div>
        </form>
      </Modal>

      <Modal open={!!seasonFor} onClose={() => setSeasonFor(null)} title={`Seasonal rate · ${seasonFor?.name}`}>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); saveSeason.mutate(); }}>
          <Field label="Season name" error={se.name} className="sm:col-span-2"><Input value={season.name} onChange={(e) => setSeason({ ...season, name: e.target.value })} placeholder="Diwali week" /></Field>
          <Field label="From" error={se.startDate}><Input type="date" value={season.startDate} onChange={(e) => setSeason({ ...season, startDate: e.target.value })} /></Field>
          <Field label="To (inclusive)" error={se.endDate}><Input type="date" value={season.endDate} onChange={(e) => setSeason({ ...season, endDate: e.target.value })} /></Field>
          <Field label="Price multiplier" hint={seasonFor ? `Nightly price becomes ${inr(Number(seasonFor.base_price) * Number(season.multiplier || 0))}` : ""} error={se.multiplier} className="sm:col-span-2"><Input inputMode="decimal" value={season.multiplier} onChange={(e) => setSeason({ ...season, multiplier: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Button type="submit" loading={saveSeason.isPending}>Add seasonal rate</Button></div>
        </form>
      </Modal>
    </>
  );
}

type Night = { stay_date: string; total_units: number; booked_units: number; held_units: number; stop_sell: boolean; price_override?: string; available: number; nightly_rate: string };

function InventoryTab({ p }: { p: Prop }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [rtId, setRtId] = useState(p.roomTypes[0]?.id || "");
  const [from, setFrom] = useState(isoToday());
  const [upd, setUpd] = useState({ from: isoToday(), to: addDaysIso(isoToday(), 2), totalUnits: "", stopSell: "", priceOverride: "" });
  const inv = useQuery({ queryKey: ["inv", rtId, from], enabled: !!rtId, queryFn: () => api<{ nights: Night[]; roomType: { name: string; totalUnits: number } }>(`/manager/room-types/${rtId}/inventory${qs({ from, days: 28 })}`) });
  const apply = useMutation({
    mutationFn: () => api<{ updatedNights: number }>(`/manager/room-types/${rtId}/inventory`, { method: "PUT", body: {
      from: upd.from, to: upd.to,
      ...(upd.totalUnits !== "" ? { totalUnits: Number(upd.totalUnits) } : {}),
      ...(upd.stopSell !== "" ? { stopSell: upd.stopSell === "true" } : {}),
      ...(upd.priceOverride === "clear" ? { priceOverride: null } : upd.priceOverride !== "" ? { priceOverride: upd.priceOverride } : {}),
    } }),
    onSuccess: (r) => { toast.success(`Updated ${r.updatedNights} night${r.updatedNights === 1 ? "" : "s"}`); qc.invalidateQueries({ queryKey: ["inv", rtId] }); },
    onError: (e) => toast.error(e),
  });
  const sync = useMutation({
    mutationFn: () => api<{ updatesReceived: number; nightsChanged: number; provider: string }>(`/manager/properties/${p.id}/sync-inventory`, { method: "POST" }),
    onSuccess: (r) => { toast.success(`Channel manager sync: ${r.updatesReceived} updates, ${r.nightsChanged} nights changed`); qc.invalidateQueries({ queryKey: ["inv"] }); },
    onError: (e) => toast.error(e),
  });
  if (!p.roomTypes.length) return <Panel><p className="py-6 text-center text-ink-soft">Add a room type first.</p></Panel>;
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
      <Panel title="Availability calendar" aside={
        <div className="flex items-center gap-2">
          <Select aria-label="Room type" value={rtId} onChange={(e) => setRtId(e.target.value)} className="h-9 w-52">{p.roomTypes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
          <Input aria-label="Start date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" />
        </div>}>
        {inv.isLoading && <Skeleton className="h-64" />}
        {inv.isError && <ErrorState error={inv.error} />}
        {inv.data && (
          <>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
              {inv.data.nights.map((n) => {
                const pct = n.total_units ? (n.booked_units + n.held_units) / n.total_units : 1;
                return (
                  <button key={n.stay_date} type="button" onClick={() => setUpd({ ...upd, from: n.stay_date, to: n.stay_date })}
                    className={cx("rounded-lg border p-2 text-left text-xs transition-colors hover:border-lagoon", n.stop_sell ? "border-chili/40 bg-[#fbe5e1]" : n.available === 0 ? "border-line bg-[#eceff0]" : pct >= 0.65 ? "border-marigold/50 bg-[#fff4dc]" : "border-line bg-white", upd.from <= n.stay_date && n.stay_date <= upd.to && "ring-2 ring-lagoon")}
                    title={`${n.booked_units} booked, ${n.held_units} on hold, ${n.available} free of ${n.total_units}`}>
                    <p className="font-semibold">{new Date(`${n.stay_date}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</p>
                    <p className="mt-1 text-ink-soft">{n.stop_sell ? "Closed" : `${n.available}/${n.total_units} free`}</p>
                    <p className={cx("font-medium", n.price_override && "text-lagoon")}>{inr(n.nightly_rate)}</p>
                    {n.held_units > 0 && <p className="text-[10px] text-[#8a5a00]">{n.held_units} on hold</p>}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-ink-soft">Click a day to select it. Amber = 65%+ committed, grey = sold out, red = closed to sale. Prices include seasonal rates and overrides (before taxes).</p>
          </>
        )}
      </Panel>
      <div className="space-y-6">
        <Panel title="Update a date range">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); apply.mutate(); }}>
            <div className="grid grid-cols-2 gap-2">
              <Field label="From"><Input type="date" value={upd.from} onChange={(e) => setUpd({ ...upd, from: e.target.value })} /></Field>
              <Field label="To (inclusive)"><Input type="date" value={upd.to} onChange={(e) => setUpd({ ...upd, to: e.target.value })} /></Field>
            </div>
            <Field label="Rooms available to sell" hint="Leave blank to keep. Can't go below rooms already booked or on hold."><Input type="number" min={0} value={upd.totalUnits} onChange={(e) => setUpd({ ...upd, totalUnits: e.target.value })} /></Field>
            <Field label="Sales"><Select value={upd.stopSell} onChange={(e) => setUpd({ ...upd, stopSell: e.target.value })}><option value="">No change</option><option value="true">Close to sale</option><option value="false">Open for sale</option></Select></Field>
            <Field label="Nightly price override (₹)" hint='Type "clear" to remove an override'><Input value={upd.priceOverride} onChange={(e) => setUpd({ ...upd, priceOverride: e.target.value })} /></Field>
            <Button type="submit" loading={apply.isPending} className="w-full">Apply to {upd.from === upd.to ? "1 night" : "range"}</Button>
          </form>
        </Panel>
        <Panel title="Channel manager">
          <p className="text-sm text-ink-soft">Pull closed dates from your channel manager (simulated provider). If it doesn&apos;t respond, your current availability stays unchanged.</p>
          <Button variant="outline" className="mt-3 w-full" loading={sync.isPending} onClick={() => sync.mutate()}><RefreshCw className="h-4 w-4" />Sync now</Button>
        </Panel>
      </div>
    </div>
  );
}

export default function Page() { return <Suspense><PropertyManage /></Suspense>; }
