"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Map, Plus, Trash2 } from "lucide-react";
import { Button, EmptyState, ErrorState, Field, Input, Modal, Select, Skeleton, StatusBadge, cx, fieldErrors, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDate, fmtDateTime, humanize } from "@/lib/format";

type It = { id: string; title: string; start_date?: string; end_date?: string; notes?: string; item_count: number; booking_status?: string };
type Item = { id: string; item_type: string; title: string; starts_at: string; location?: string; notes?: string; reservation_id?: string; reference?: string };

export default function Trips() {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ["itineraries"], queryFn: () => api<It[]>("/itineraries") });
  const [selected, setSelected] = useState<string | null>(null);
  const active = selected || list.data?.[0]?.id || null;
  const detail = useQuery({ queryKey: ["itinerary", active], enabled: !!active, queryFn: () => api<It & { items: Item[] }>(`/itineraries/${active}`) });
  const [newOpen, setNewOpen] = useState(false);
  const [nt, setNt] = useState({ title: "", startDate: "", endDate: "" });
  const [item, setItem] = useState({ itemType: "activity", title: "", date: "", time: "10:00", location: "", notes: "" });

  const create = useMutation({
    mutationFn: () => api<It>("/itineraries", { method: "POST", body: { title: nt.title, startDate: nt.startDate || undefined, endDate: nt.endDate || undefined } }),
    onSuccess: (it) => { setNewOpen(false); setNt({ title: "", startDate: "", endDate: "" }); setSelected(it.id); qc.invalidateQueries({ queryKey: ["itineraries"] }); toast.success("Itinerary created"); },
  });
  const addItem = useMutation({
    mutationFn: () => api(`/itineraries/${active}/items`, { method: "POST", body: { itemType: item.itemType, title: item.title, location: item.location || undefined, notes: item.notes || undefined, startsAt: new Date(`${item.date}T${item.time}:00`).toISOString() } }),
    onSuccess: () => { setItem({ ...item, title: "", location: "", notes: "" }); qc.invalidateQueries({ queryKey: ["itinerary", active] }); qc.invalidateQueries({ queryKey: ["itineraries"] }); toast.success("Added to itinerary"); },
    onError: (e) => toast.error(e),
  });
  const removeItem = useMutation({
    mutationFn: (itemId: string) => api(`/itineraries/${active}/items/${itemId}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["itinerary", active] }); qc.invalidateQueries({ queryKey: ["itineraries"] }); },
    onError: (e) => toast.error(e),
  });
  const removeTrip = useMutation({
    mutationFn: () => api(`/itineraries/${active}`, { method: "DELETE" }),
    onSuccess: () => { setSelected(null); qc.invalidateQueries({ queryKey: ["itineraries"] }); toast.success("Itinerary deleted"); },
  });
  const ce = fieldErrors(create.error);

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold">Itineraries</h1>
        <Button onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" />New itinerary</Button>
      </div>
      {list.isLoading && <Skeleton className="mt-6 h-60" />}
      {list.isError && <ErrorState error={list.error} />}
      {list.data?.length === 0 && <div className="mt-6"><EmptyState icon={<Map className="h-6 w-6" />} title="No itineraries yet">Confirmed bookings create an itinerary automatically. You can also start one for any trip.</EmptyState></div>}
      {!!list.data?.length && (
        <div className="mt-6 grid gap-6 md:grid-cols-[280px_1fr]">
          <ul className="space-y-2">
            {list.data.map((it) => (
              <li key={it.id}>
                <button onClick={() => setSelected(it.id)} className={cx("w-full rounded-xl border px-4 py-3 text-left", active === it.id ? "border-lagoon bg-seaglass/50" : "border-line hover:border-lagoon/40")}>
                  <p className="font-semibold">{it.title}</p>
                  <p className="text-xs text-ink-soft">{it.start_date ? `${fmtDate(it.start_date)} – ${fmtDate(it.end_date)}` : "No dates"} · {it.item_count} plan{it.item_count === 1 ? "" : "s"}</p>
                  {it.booking_status && it.booking_status !== "confirmed" && <span className="mt-1 inline-block"><StatusBadge status={it.booking_status} /></span>}
                </button>
              </li>
            ))}
          </ul>
          <div className="rounded-2xl border border-line p-6">
            {detail.isLoading && <Skeleton className="h-40" />}
            {detail.data && (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div><h2 className="text-2xl font-bold">{detail.data.title}</h2>{detail.data.notes && <p className="text-sm text-ink-soft">{detail.data.notes}</p>}</div>
                  <Button variant="ghost" size="sm" onClick={() => confirm("Delete this itinerary?") && removeTrip.mutate()}><Trash2 className="h-4 w-4" />Delete</Button>
                </div>
                <ol className="relative mt-6 space-y-5 border-l-2 border-seaglass pl-6">
                  {detail.data.items.length === 0 && <li className="text-sm text-ink-soft">No plans yet — add your first below.</li>}
                  {detail.data.items.map((i) => (
                    <li key={i.id} className="group">
                      <span className={cx("absolute -left-[9px] mt-1 h-4 w-4 rounded-full border-2 border-white", i.reservation_id ? "bg-lagoon" : "bg-marigold")} aria-hidden />
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold">{i.title}</p>
                          <p className="text-sm text-ink-soft">{fmtDateTime(i.starts_at)} · {humanize(i.item_type)}{i.location ? ` · ${i.location}` : ""}{i.reference ? ` · ${i.reference}` : ""}</p>
                          {i.notes && <p className="text-sm">{i.notes}</p>}
                        </div>
                        {!i.reservation_id && <button aria-label={`Remove ${i.title}`} onClick={() => removeItem.mutate(i.id)} className="rounded p-1 text-ink-soft opacity-60 hover:bg-mist hover:text-chili group-hover:opacity-100"><Trash2 className="h-4 w-4" /></button>}
                      </div>
                    </li>
                  ))}
                </ol>
                <form className="mt-8 grid gap-3 rounded-xl bg-mist p-4 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); if (!item.title || !item.date) return toast.error("Add a title and date"); addItem.mutate(); }}>
                  <p className="font-semibold sm:col-span-6">Add a plan</p>
                  <Select aria-label="Type" className="sm:col-span-2" value={item.itemType} onChange={(e) => setItem({ ...item, itemType: e.target.value })}>
                    {["activity", "dining", "transport", "note"].map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
                  </Select>
                  <Input aria-label="Title" className="sm:col-span-4" placeholder="Spice plantation tour" value={item.title} onChange={(e) => setItem({ ...item, title: e.target.value })} />
                  <Input aria-label="Date" type="date" className="sm:col-span-2" value={item.date} onChange={(e) => setItem({ ...item, date: e.target.value })} />
                  <Input aria-label="Time" type="time" className="sm:col-span-1" value={item.time} onChange={(e) => setItem({ ...item, time: e.target.value })} />
                  <Input aria-label="Location" className="sm:col-span-3" placeholder="Location (optional)" value={item.location} onChange={(e) => setItem({ ...item, location: e.target.value })} />
                  <Button className="sm:col-span-6 sm:justify-self-start" type="submit" loading={addItem.isPending}>Add to itinerary</Button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
      <Modal open={newOpen} onClose={() => setNewOpen(false)} title="New itinerary">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <Field label="Title" error={ce.title}><Input value={nt.title} onChange={(e) => setNt({ ...nt, title: e.target.value })} placeholder="Weekend in Udaipur" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start date"><Input type="date" value={nt.startDate} onChange={(e) => setNt({ ...nt, startDate: e.target.value })} /></Field>
            <Field label="End date" error={ce.endDate}><Input type="date" value={nt.endDate} onChange={(e) => setNt({ ...nt, endDate: e.target.value })} /></Field>
          </div>
          <div className="flex justify-end"><Button type="submit" loading={create.isPending}>Create itinerary</Button></div>
        </form>
      </Modal>
    </div>
  );
}
