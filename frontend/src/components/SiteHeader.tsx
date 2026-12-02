"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Menu, User as UserIcon, X } from "lucide-react";
import { useState } from "react";
import { homeFor, useAuth } from "@/lib/auth";
import NotificationBell from "./NotificationBell";
import { cx } from "./ui";

export function Logo({ light }: { light?: boolean }) {
  return (
    <Link href="/" className={cx("flex items-center gap-2 font-display text-[22px] font-bold tracking-tight", light ? "text-white" : "text-lagoon")}>
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" strokeWidth="2.5" />
        <path d="M4 18c5-4 9-4 12 0s7 4 12 0" fill="none" stroke="#F4A71D" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="21" cy="10" r="2.6" fill="#F4A71D" />
      </svg>
      TripSphere
    </Link>
  );
}

export default function SiteHeader({ overlay }: { overlay?: boolean }) {
  const { user, ready, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const path = usePathname();
  const light = overlay;
  const links = [
    { href: "/search", label: "Find a stay" },
    ...(user?.role === "traveler" ? [{ href: "/account/bookings", label: "My trips" }] : []),
    ...(user && user.role !== "traveler" ? [{ href: homeFor(user.role), label: "Workspace" }] : []),
  ];
  return (
    <header className={cx("z-30 w-full", overlay ? "absolute top-0" : "sticky top-0 border-b border-line bg-white/95 backdrop-blur")}>
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5">
        <Logo light={light} />
        <nav className="hidden items-center gap-1 md:flex">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className={cx("rounded-lg px-3 py-2 text-[15px] font-medium", light ? "text-white/90 hover:bg-white/10" : path.startsWith(l.href) ? "text-lagoon" : "text-ink-soft hover:text-ink")}>{l.label}</Link>
          ))}
          {ready && user && <NotificationBell dark={light} />}
          {ready && !user && (
            <>
              <Link href="/login" className={cx("rounded-lg px-3 py-2 text-[15px] font-medium", light ? "text-white" : "text-ink")}>Sign in</Link>
              <Link href="/register" className="ml-1 rounded-[10px] bg-marigold px-4 py-2 text-[15px] font-semibold text-ink hover:bg-marigold-deep">Create account</Link>
            </>
          )}
          {ready && user && (
            <div className="ml-2 flex items-center gap-2">
              <Link href={user.role === "traveler" ? "/account/profile" : homeFor(user.role)} className={cx("flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm font-medium", light ? "bg-white/10 text-white" : "bg-mist text-ink")}>
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-lagoon text-xs font-bold text-white">{user.fullName.split(" ").map((s) => s[0]).slice(0, 2).join("")}</span>
                {user.fullName.split(" ")[0]}
              </Link>
              <button aria-label="Sign out" onClick={async () => { await logout(); router.push("/"); }} className={cx("rounded-full p-2", light ? "text-white/80 hover:bg-white/10" : "text-ink-soft hover:bg-mist")}><LogOut className="h-4 w-4" /></button>
            </div>
          )}
        </nav>
        <button className={cx("md:hidden", light ? "text-white" : "text-ink")} onClick={() => setOpen(!open)} aria-label="Menu">{open ? <X /> : <Menu />}</button>
      </div>
      {open && (
        <div className="border-t border-line bg-white px-5 py-3 md:hidden">
          {links.map((l) => <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="block py-2 font-medium">{l.label}</Link>)}
          {user ? (
            <button onClick={async () => { await logout(); setOpen(false); router.push("/"); }} className="flex items-center gap-2 py-2 font-medium text-chili"><LogOut className="h-4 w-4" /> Sign out</button>
          ) : (
            <Link href="/login" onClick={() => setOpen(false)} className="flex items-center gap-2 py-2 font-medium"><UserIcon className="h-4 w-4" /> Sign in</Link>
          )}
        </div>
      )}
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-24 bg-lagoon-deep text-white/75">
      <div className="mx-auto grid max-w-7xl gap-8 px-5 py-12 md:grid-cols-4">
        <div className="md:col-span-2">
          <Logo light />
          <p className="mt-3 max-w-sm text-sm">Hand-picked hotels, resorts and villas with live availability and instant confirmation.</p>
        </div>
        <div className="text-sm">
          <p className="mb-2 font-semibold text-white">Travel</p>
          <Link href="/search?destination=Goa" className="block py-1 hover:text-white">Goa</Link>
          <Link href="/search?destination=Jaipur" className="block py-1 hover:text-white">Jaipur</Link>
          <Link href="/search?destination=Bali" className="block py-1 hover:text-white">Bali</Link>
        </div>
        <div className="text-sm">
          <p className="mb-2 font-semibold text-white">Partners</p>
          <Link href="/login" className="block py-1 hover:text-white">Property manager sign in</Link>
          <Link href="/login" className="block py-1 hover:text-white">Support desk</Link>
        </div>
      </div>
      <div className="border-t border-white/10 py-4 text-center text-xs text-white/50">Demo project with synthetic data. Payments run in a sandbox — no real cards are charged.</div>
    </footer>
  );
}
