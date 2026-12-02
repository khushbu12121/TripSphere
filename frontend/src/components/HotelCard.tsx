import Link from "next/link";
import { MapPin, Star } from "lucide-react";
import type { SearchItem } from "@/lib/types";
import { humanize, inr } from "@/lib/format";
import { SmartImage } from "./ui";

export default function HotelCard({ h, query }: { h: SearchItem; query?: string }) {
  return (
    <Link href={`/hotels/${h.slug}${query || ""}`} className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-white transition-colors hover:border-lagoon/40 sm:flex-row">
      <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden sm:aspect-auto sm:w-72">
        <SmartImage src={h.coverImage} alt={h.name} className="h-full w-full transition-transform duration-500 group-hover:scale-[1.03]" />
        <span className="absolute left-3 top-3 rounded-full bg-white/95 px-2.5 py-1 text-xs font-semibold capitalize text-lagoon">{h.propertyType}</span>
      </div>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-xl font-semibold leading-snug group-hover:text-lagoon">{h.name}</h3>
            <p className="mt-0.5 flex items-center gap-1 text-sm text-ink-soft"><MapPin className="h-3.5 w-3.5" /> {h.city}, {h.country}</p>
          </div>
          <div className="shrink-0 text-right">
            <span className="inline-flex items-center gap-1 rounded-lg bg-lagoon px-2 py-1 text-sm font-bold text-white"><Star className="h-3.5 w-3.5 fill-marigold text-marigold" />{Number(h.guestRating).toFixed(1)}</span>
            <p className="mt-1 text-xs text-ink-soft">{h.reviewCount.toLocaleString("en-IN")} reviews</p>
          </div>
        </div>
        <p className="mt-3 line-clamp-2 text-sm text-ink-soft">{h.summary}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {h.amenities.slice(0, 4).map((a) => <span key={a} className="rounded-md bg-mist px-2 py-0.5 text-xs text-ink-soft">{humanize(a)}</span>)}
        </div>
        <div className="mt-auto flex items-end justify-between pt-4">
          <p className="text-sm">{h.availableUnits <= 3 ? <span className="font-semibold text-chili">Only {h.availableUnits} room{h.availableUnits > 1 ? "s" : ""} left</span> : <span className="text-leaf">Available for your dates</span>}</p>
          <div className="text-right">
            <p className="text-xs text-ink-soft">from</p>
            <p className="font-display text-2xl font-semibold">{inr(h.minNightlyPrice)}<span className="text-sm font-normal text-ink-soft"> /night</span></p>
          </div>
        </div>
      </div>
    </Link>
  );
}
