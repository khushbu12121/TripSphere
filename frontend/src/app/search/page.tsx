"use client";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { SlidersHorizontal, SearchX } from "lucide-react";
import SiteHeader, { SiteFooter } from "@/components/SiteHeader";
import SearchTicket from "@/components/SearchTicket";
import HotelCard from "@/components/HotelCard";
import { Button, EmptyState, ErrorState, Input, Select, Skeleton, cx } from "@/components/ui";
import { apiFull, qs } from "@/lib/api";
import { fmtShort, humanize } from "@/lib/format";
import type { SearchItem } from "@/lib/types";

const AMENITIES = ["pool", "spa", "wifi", "breakfast", "beachfront", "restaurant", "gym", "parking", "airport-shuttle", "pet-friendly"];
const TYPES = ["hotel", "resort", "boutique", "villa", "heritage", "lodge", "apartment"];

function SearchView() {
  const sp = useSearchParams();
  const router = useRouter();
  const [showFilters, setShowFilters] = useState(false);
  const params = useMemo(() => ({
    destination: sp.get("destination") || "",
    checkIn: sp.get("checkIn") || undefined,
    checkOut: sp.get("checkOut") || undefined,
    guests: Number(sp.get("guests") || 2),
    rooms: Number(sp.get("rooms") || 1),
    minPrice: sp.get("minPrice") || undefined,
    maxPrice: sp.get("maxPrice") || undefined,
    minRating: sp.get("minRating") || undefined,
    amenities: sp.get("amenities")?.split(",").filter(Boolean) || [],
    propertyTypes: sp.get("propertyTypes")?.split(",").filter(Boolean) || [],
    sort: sp.get("sort") || "recommended",
    page: Number(sp.get("page") || 1),
  }), [sp]);
  const [price, setPrice] = useState({ min: params.minPrice || "", max: params.maxPrice || "" });

  const q = useQuery({
    queryKey: ["search", params],
    queryFn: () => apiFull<SearchItem[]>(`/search${qs({ ...params, pageSize: 10 })}`),
    placeholderData: keepPreviousData,
  });
  const set = (patch: Record<string, unknown>) => router.push(`/search${qs({ ...params, page: 1, ...patch })}`, { scroll: false });
  const toggle = (key: "amenities" | "propertyTypes", value: string) => {
    const cur = params[key];
    set({ [key]: cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value] });
  };
  const meta = q.data?.meta;
  const stayQuery = meta ? qs({ checkIn: meta.checkIn, checkOut: meta.checkOut, guests: meta.guests, rooms: meta.rooms }) : "";
  const activeFilters = params.amenities.length + params.propertyTypes.length + (params.minRating ? 1 : 0) + (params.minPrice || params.maxPrice ? 1 : 0);

  return (
    <>
      <div className="border-b border-line bg-mist">
        <div className="mx-auto max-w-7xl px-5 py-5">
          <SearchTicket compact initial={{ destination: params.destination, checkIn: params.checkIn, checkOut: params.checkOut, guests: params.guests, rooms: params.rooms }}
            onSearch={(v) => router.push(`/search${qs({ ...params, ...v, page: 1 })}`)} key={sp.toString()} />
        </div>
      </div>
      <main className="mx-auto grid max-w-7xl gap-8 px-5 py-8 lg:grid-cols-[260px_1fr]">
        <aside className={cx("space-y-7 lg:block", showFilters ? "block" : "hidden")} aria-label="Filters">
          <div>
            <h2 className="mb-3 font-semibold">Price per night</h2>
            <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); set({ minPrice: price.min, maxPrice: price.max }); }}>
              <Input aria-label="Minimum price" inputMode="numeric" placeholder="Min ₹" value={price.min} onChange={(e) => setPrice({ ...price, min: e.target.value.replace(/\D/g, "") })} />
              <Input aria-label="Maximum price" inputMode="numeric" placeholder="Max ₹" value={price.max} onChange={(e) => setPrice({ ...price, max: e.target.value.replace(/\D/g, "") })} />
              <Button size="sm" variant="outline" type="submit" className="h-10">Go</Button>
            </form>
            {meta?.priceRange && <p className="mt-1.5 text-xs text-ink-soft">Results range ₹{Math.round(meta.priceRange.min).toLocaleString("en-IN")} – ₹{Math.round(meta.priceRange.max).toLocaleString("en-IN")}</p>}
          </div>
          <div>
            <h2 className="mb-3 font-semibold">Guest rating</h2>
            <div className="flex flex-wrap gap-2">
              {[["", "Any"], ["4", "4.0+"], ["4.5", "4.5+"], ["4.7", "4.7+"]].map(([v, l]) => (
                <button key={l} onClick={() => set({ minRating: v })} className={cx("rounded-full border px-3 py-1 text-sm font-medium", (params.minRating || "") === v ? "border-lagoon bg-lagoon text-white" : "border-line hover:border-lagoon")}>{l}</button>
              ))}
            </div>
          </div>
          <fieldset>
            <legend className="mb-3 font-semibold">Amenities</legend>
            {AMENITIES.map((a) => (
              <label key={a} className="flex cursor-pointer items-center gap-2.5 py-1 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-lagoon" checked={params.amenities.includes(a)} onChange={() => toggle("amenities", a)} /> {humanize(a)}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend className="mb-3 font-semibold">Property type</legend>
            {TYPES.map((t) => (
              <label key={t} className="flex cursor-pointer items-center gap-2.5 py-1 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-lagoon" checked={params.propertyTypes.includes(t)} onChange={() => toggle("propertyTypes", t)} /> {humanize(t)}
              </label>
            ))}
          </fieldset>
          {activeFilters > 0 && <Button variant="ghost" size="sm" onClick={() => { setPrice({ min: "", max: "" }); set({ amenities: [], propertyTypes: [], minRating: "", minPrice: "", maxPrice: "" }); }}>Clear all filters</Button>}
        </aside>

        <section>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold">{params.destination ? `Stays in ${params.destination}` : "All stays"}</h1>
              {meta && <p className="text-sm text-ink-soft">{meta.total} available · {fmtShort(meta.checkIn)} – {fmtShort(meta.checkOut)} · {meta.guests} guest{meta.guests > 1 ? "s" : ""}{meta.rooms > 1 ? `, ${meta.rooms} rooms` : ""}</p>}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="lg:hidden" onClick={() => setShowFilters((s) => !s)}><SlidersHorizontal className="h-4 w-4" /> Filters{activeFilters ? ` (${activeFilters})` : ""}</Button>
              <label className="flex items-center gap-2 text-sm text-ink-soft">Sort
                <Select value={params.sort} onChange={(e) => set({ sort: e.target.value })} className="h-9 w-48">
                  <option value="recommended">Recommended</option>
                  <option value="price_asc">Price: low to high</option>
                  <option value="price_desc">Price: high to low</option>
                  <option value="rating_desc">Guest rating</option>
                </Select>
              </label>
            </div>
          </div>

          {q.isLoading && <div className="space-y-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-56" />)}</div>}
          {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {q.data && q.data.data.length === 0 && (
            <EmptyState icon={<SearchX className="h-6 w-6" />} title="No stays match these dates and filters"
              action={<Button variant="outline" onClick={() => router.push(`/search${qs({ checkIn: params.checkIn, checkOut: params.checkOut, guests: params.guests })}`)}>Search all destinations</Button>}>
              Try different dates, fewer filters or another destination.
            </EmptyState>
          )}
          <div className={cx("space-y-4 transition-opacity", q.isFetching && !q.isLoading && "opacity-60")}>
            {q.data?.data.map((h) => <HotelCard key={h.id} h={h} query={stayQuery} />)}
          </div>
          {meta && meta.totalPages > 1 && (
            <nav className="mt-8 flex items-center justify-center gap-2" aria-label="Pagination">
              <Button variant="outline" size="sm" disabled={params.page <= 1} onClick={() => set({ page: params.page - 1 })}>Previous</Button>
              <span className="px-3 text-sm text-ink-soft">Page {params.page} of {meta.totalPages}</span>
              <Button variant="outline" size="sm" disabled={params.page >= meta.totalPages} onClick={() => set({ page: params.page + 1 })}>Next</Button>
            </nav>
          )}
          {params.sort === "recommended" && meta?.rankingAssumptions && (
            <details className="mt-8 text-xs text-ink-soft"><summary className="cursor-pointer">How “Recommended” is ranked</summary><ul className="mt-2 list-disc pl-5">{meta.rankingAssumptions.map((a: string) => <li key={a}>{a}</li>)}</ul></details>
          )}
        </section>
      </main>
    </>
  );
}

export default function SearchPage() {
  return (
    <>
      <SiteHeader />
      <Suspense fallback={<div className="mx-auto max-w-7xl px-5 py-10"><Skeleton className="h-20" /></div>}><SearchView /></Suspense>
      <SiteFooter />
    </>
  );
}
