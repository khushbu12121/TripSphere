"use client";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, MapPin, Search, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, qs } from "@/lib/api";
import { addDaysIso, isoToday, nightsBetween } from "@/lib/format";
import { cx } from "./ui";

export type SearchValues = { destination: string; checkIn: string; checkOut: string; guests: number; rooms: number };

export function validateSearch(v: SearchValues): string | null {
  if (!v.checkIn || !v.checkOut) return "Choose your check-in and check-out dates.";
  if (v.checkIn < isoToday()) return "Check-in can't be in the past.";
  if (v.checkOut <= v.checkIn) return "Check-out must be after check-in.";
  if (nightsBetween(v.checkIn, v.checkOut) > 30) return "Stays can be up to 30 nights.";
  if (v.guests < 1 || v.guests > 20) return "Guests must be between 1 and 20.";
  return null;
}

// The boarding-pass search bar: "where" stub | perforation | "when / who".
export default function SearchTicket({ initial, compact, onSearch }: { initial?: Partial<SearchValues>; compact?: boolean; onSearch?: (v: SearchValues) => void }) {
  const router = useRouter();
  const [v, setV] = useState<SearchValues>({
    destination: initial?.destination ?? "",
    checkIn: initial?.checkIn ?? addDaysIso(isoToday(), 7),
    checkOut: initial?.checkOut ?? addDaysIso(isoToday(), 9),
    guests: initial?.guests ?? 2,
    rooms: initial?.rooms ?? 1,
  });
  const [error, setError] = useState<string | null>(null);
  const dest = useQuery({ queryKey: ["destinations"], queryFn: () => api<{ city: string; country: string }[]>("/destinations"), staleTime: 300_000 });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateSearch(v);
    setError(err);
    if (err) return;
    if (onSearch) onSearch(v);
    else router.push(`/search${qs({ ...v })}`);
  };
  const nights = v.checkIn && v.checkOut && v.checkOut > v.checkIn ? nightsBetween(v.checkIn, v.checkOut) : 0;
  const label = "block text-[13px] font-semibold text-ink-soft";
  const input = "mt-0.5 w-full bg-transparent text-[16px] font-semibold text-ink focus:outline-none";

  return (
    <form onSubmit={submit} noValidate aria-label="Search hotels" className={cx("w-full", compact ? "" : "drop-shadow-[0_18px_40px_rgba(8,52,58,0.35)]")}>
      <div className={cx("flex flex-col overflow-visible rounded-[18px] bg-white md:flex-row", compact && "border border-line")}>
        <label className="flex min-w-0 flex-1 items-center gap-3 px-5 py-4">
          <MapPin className="h-5 w-5 shrink-0 text-lagoon" />
          <span className="min-w-0 flex-1">
            <span className={label}>Where to</span>
            <input list="ts-destinations" className={input} placeholder="City, region or hotel" value={v.destination} onChange={(e) => setV({ ...v, destination: e.target.value })} />
            <datalist id="ts-destinations">{(dest.data || []).map((d) => <option key={d.city} value={d.city}>{d.country}</option>)}</datalist>
          </span>
        </label>
        <div className="ticket-notch relative hidden md:block" style={{ ["--notch-bg" as string]: compact ? "#fff" : "#08343a" }}><div className="perforation h-full" /></div>
        <div className="h-px bg-line md:hidden" />
        <div className="flex flex-[2.4] flex-wrap items-center lg:flex-nowrap">
          <label className="flex flex-1 items-center gap-3 px-5 py-4">
            <CalendarDays className="h-5 w-5 shrink-0 text-lagoon" />
            <span className="flex-1"><span className={label}>Check-in</span><input type="date" className={input} min={isoToday()} value={v.checkIn} onChange={(e) => setV({ ...v, checkIn: e.target.value, checkOut: e.target.value >= v.checkOut ? addDaysIso(e.target.value, 1) : v.checkOut })} /></span>
          </label>
          <label className="flex flex-1 items-center gap-3 border-l border-line px-5 py-4">
            <span className="flex-1"><span className={label}>Check-out {nights > 0 && <span className="font-normal">· {nights} night{nights > 1 ? "s" : ""}</span>}</span><input type="date" className={input} min={addDaysIso(v.checkIn || isoToday(), 1)} value={v.checkOut} onChange={(e) => setV({ ...v, checkOut: e.target.value })} /></span>
          </label>
          <div className="flex flex-1 items-center gap-3 border-l border-line px-5 py-4">
            <Users className="h-5 w-5 shrink-0 text-lagoon" />
            <label className="w-16"><span className={label}>Guests</span><input type="number" min={1} max={20} className={input} value={v.guests} onChange={(e) => setV({ ...v, guests: Number(e.target.value) })} /></label>
            <label className="w-16"><span className={label}>Rooms</span><input type="number" min={1} max={5} className={input} value={v.rooms} onChange={(e) => setV({ ...v, rooms: Number(e.target.value) })} /></label>
          </div>
          <div className="w-full shrink-0 p-3 lg:w-auto">
            <button type="submit" className="flex h-14 w-full items-center justify-center gap-2 rounded-[12px] bg-marigold px-6 font-semibold text-ink transition-colors hover:bg-marigold-deep md:w-auto">
              <Search className="h-5 w-5" /> Search
            </button>
          </div>
        </div>
      </div>
      {error && <p role="alert" className={cx("mt-2 text-sm font-medium", compact ? "text-chili" : "rounded-lg bg-white/95 px-3 py-1.5 text-chili")}>{error}</p>}
    </form>
  );
}
