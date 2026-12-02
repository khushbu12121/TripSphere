"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Clock3, CreditCard } from "lucide-react";
import SiteHeader, { SiteFooter } from "@/components/SiteHeader";
import SearchTicket from "@/components/SearchTicket";
import { SmartImage, Skeleton } from "@/components/ui";
import { api, apiFull } from "@/lib/api";
import { inr } from "@/lib/format";
import type { SearchItem } from "@/lib/types";

type Destination = { city: string; country: string; properties: number; from_price: string; avg_rating: string; image: string };
const HERO = "https://images.unsplash.com/photo-1602216056096-3b40cc0c9944?auto=format&fit=crop&w=2200&q=80";

export default function Home() {
  const dest = useQuery({ queryKey: ["destinations"], queryFn: () => api<Destination[]>("/destinations"), staleTime: 300_000 });
  const featured = useQuery({ queryKey: ["featured"], queryFn: () => apiFull<SearchItem[]>("/search?sort=rating_desc&pageSize=4") });

  return (
    <>
      <section className="relative overflow-hidden bg-lagoon-deep">
        <SiteHeader overlay />
        <div className="absolute inset-0">
          <SmartImage src={HERO} alt="Houseboat on the Kerala backwaters at dusk" className="h-full w-full opacity-70" />
          <div className="absolute inset-0 bg-gradient-to-b from-lagoon-deep/70 via-lagoon-deep/30 to-lagoon-deep" />
        </div>
        <div className="relative mx-auto max-w-7xl px-5 pb-16 pt-36 md:pt-44">
          <h1 className="rise max-w-3xl text-[44px] font-bold leading-[1.02] text-white md:text-[68px]">
            Find the room. Hold it for ten minutes. Book it for sure.
          </h1>
          <p className="rise mt-5 max-w-xl text-lg text-white/85" style={{ animationDelay: "120ms" }}>
            Live availability from {dest.data ? dest.data.reduce((s, d) => s + d.properties, 0) : "our"} hand-picked hotels, resorts and villas. Your room is reserved while you check out — nobody else can take it.
          </p>
          <div className="rise mt-10" style={{ animationDelay: "220ms" }}><SearchTicket /></div>
        </div>
      </section>

      <main className="mx-auto max-w-7xl px-5">
        <section className="pt-20">
          <div className="flex items-end justify-between gap-4">
            <h2 className="text-3xl font-bold md:text-4xl">Where people are going</h2>
            <Link href="/search" className="text-sm font-semibold text-lagoon hover:underline">See all stays</Link>
          </div>
          <div className="mt-8 grid auto-rows-[220px] grid-cols-2 gap-4 md:grid-cols-4">
            {dest.isLoading && Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className={i === 0 ? "col-span-2 row-span-2" : ""} />)}
            {dest.data?.slice(0, 7).map((d, i) => (
              <Link key={d.city} href={`/search?destination=${encodeURIComponent(d.city)}`}
                className={`group relative overflow-hidden rounded-2xl ${i === 0 ? "col-span-2 row-span-2" : i >= 5 ? "col-span-2" : ""}`}>
                <SmartImage src={d.image} alt={`${d.city}, ${d.country}`} className="absolute inset-0 h-full w-full transition-transform duration-700 group-hover:scale-105" />
                <div className="absolute inset-0 bg-gradient-to-t from-ink/75 via-ink/10 to-transparent" />
                <div className="absolute bottom-0 p-5 text-white">
                  <p className={`font-display font-bold leading-none ${i === 0 ? "text-5xl" : "text-2xl"}`}>{d.city}</p>
                  <p className="mt-1.5 text-sm text-white/85">{d.properties} {d.properties > 1 ? "stays" : "stay"} · from {inr(d.from_price)}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        <section className="pt-20">
          <h2 className="text-3xl font-bold md:text-4xl">Highest rated right now</h2>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {featured.isLoading && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-80" />)}
            {featured.data?.data.map((h) => (
              <Link key={h.id} href={`/hotels/${h.slug}`} className="group">
                <div className="aspect-[4/5] overflow-hidden rounded-2xl"><SmartImage src={h.coverImage} alt={h.name} className="h-full w-full transition-transform duration-500 group-hover:scale-[1.03]" /></div>
                <div className="mt-3 flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold leading-snug group-hover:text-lagoon">{h.name}</p>
                    <p className="text-sm text-ink-soft">{h.city}, {h.country}</p>
                  </div>
                  <span className="shrink-0 rounded-md bg-lagoon px-1.5 py-0.5 text-sm font-bold text-white">{Number(h.guestRating).toFixed(1)}</span>
                </div>
                <p className="mt-1 text-sm"><span className="font-semibold">{inr(h.minNightlyPrice)}</span> <span className="text-ink-soft">per night</span></p>
              </Link>
            ))}
          </div>
        </section>

        <section className="mt-20 rounded-3xl bg-mist px-6 py-12 md:px-12">
          <h2 className="max-w-xl text-3xl font-bold">How booking works</h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3">
            {[
              { icon: <BadgeCheck className="h-6 w-6" />, t: "Pick a room and rate", d: "Prices include seasonal rates and taxes, broken down night by night before you commit." },
              { icon: <Clock3 className="h-6 w-6" />, t: "We hold it for 10 minutes", d: "The room is taken off sale for everyone else while you enter guest details and pay." },
              { icon: <CreditCard className="h-6 w-6" />, t: "Pay and get confirmation", d: "Your booking is confirmed only when payment succeeds. If it fails, you're never charged for a room you don't have." },
            ].map((s, i) => (
              <li key={s.t} className="flex gap-4">
                <span className="font-display text-5xl font-bold leading-none text-lagoon/25">{i + 1}</span>
                <div>
                  <div className="flex items-center gap-2 text-lagoon">{s.icon}<h3 className="text-lg font-semibold text-ink">{s.t}</h3></div>
                  <p className="mt-1.5 text-sm text-ink-soft">{s.d}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
