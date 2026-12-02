"use client";
import { useState } from "react";
import { Button, Field, Input, Select, Textarea, fieldErrors } from "./ui";

export type PropertyInput = {
  name: string; description: string; propertyType: string; city: string; state: string; country: string; address: string;
  starRating: number; amenities: string; checkInTime: string; checkOutTime: string; freeCancelHours: number; lateCancelFeePct: number; latitude: string; longitude: string;
};
export const emptyProperty: PropertyInput = { name: "", description: "", propertyType: "hotel", city: "", state: "", country: "India", address: "", starRating: 4, amenities: "wifi, restaurant", checkInTime: "14:00", checkOutTime: "11:00", freeCancelHours: 48, lateCancelFeePct: 50, latitude: "", longitude: "" };

export const toPayload = (f: PropertyInput) => ({
  ...f, state: f.state || null, amenities: f.amenities.split(",").map((s) => s.trim().toLowerCase().replace(/\s+/g, "-")).filter(Boolean),
  latitude: f.latitude === "" ? null : Number(f.latitude), longitude: f.longitude === "" ? null : Number(f.longitude),
});

export default function PropertyForm({ initial, onSubmit, submitting, error, submitLabel }: { initial: PropertyInput; onSubmit: (f: PropertyInput) => void; submitting?: boolean; error?: unknown; submitLabel: string }) {
  const [f, setF] = useState(initial);
  const e = fieldErrors(error);
  const set = (k: keyof PropertyInput) => (ev: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: ev.target.value });
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(ev) => { ev.preventDefault(); onSubmit(f); }} noValidate>
      <Field label="Property name" error={e.name} className="sm:col-span-2"><Input value={f.name} onChange={set("name")} /></Field>
      <Field label="Type" error={e.propertyType}><Select value={f.propertyType} onChange={set("propertyType")}>{["hotel", "resort", "boutique", "villa", "apartment", "lodge", "heritage"].map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}</Select></Field>
      <Field label="Star rating" error={e.starRating}><Select value={f.starRating} onChange={(ev) => setF({ ...f, starRating: Number(ev.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} star</option>)}</Select></Field>
      <Field label="City" error={e.city}><Input value={f.city} onChange={set("city")} /></Field>
      <Field label="State / region" error={e.state}><Input value={f.state} onChange={set("state")} /></Field>
      <Field label="Country" error={e.country}><Input value={f.country} onChange={set("country")} /></Field>
      <Field label="Street address" error={e.address}><Input value={f.address} onChange={set("address")} /></Field>
      <Field label="Latitude" hint="Leave blank to look up from the city" error={e.latitude}><Input value={f.latitude} onChange={set("latitude")} /></Field>
      <Field label="Longitude" error={e.longitude}><Input value={f.longitude} onChange={set("longitude")} /></Field>
      <Field label="Description" error={e.description} className="sm:col-span-2"><Textarea rows={4} value={f.description} onChange={set("description")} /></Field>
      <Field label="Amenities" hint="Comma separated, e.g. pool, spa, wifi" error={e.amenities} className="sm:col-span-2"><Input value={f.amenities} onChange={set("amenities")} /></Field>
      <Field label="Check-in from" error={e.checkInTime}><Input type="time" value={f.checkInTime} onChange={set("checkInTime")} /></Field>
      <Field label="Check-out by" error={e.checkOutTime}><Input type="time" value={f.checkOutTime} onChange={set("checkOutTime")} /></Field>
      <Field label="Free cancellation window (hours)" error={e.freeCancelHours}><Input type="number" min={0} value={f.freeCancelHours} onChange={(ev) => setF({ ...f, freeCancelHours: Number(ev.target.value) })} /></Field>
      <Field label="Late cancellation fee (%)" error={e.lateCancelFeePct}><Input type="number" min={0} max={100} value={f.lateCancelFeePct} onChange={(ev) => setF({ ...f, lateCancelFeePct: Number(ev.target.value) })} /></Field>
      <div className="sm:col-span-2"><Button type="submit" loading={submitting}>{submitLabel}</Button></div>
    </form>
  );
}
