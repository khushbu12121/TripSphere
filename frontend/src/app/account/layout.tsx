"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import SiteHeader, { SiteFooter } from "@/components/SiteHeader";
import Guard from "@/components/Guard";
import { cx } from "@/components/ui";

const NAV = [{ href: "/account/bookings", label: "Bookings" }, { href: "/account/trips", label: "Itineraries" }, { href: "/account/profile", label: "Profile" }];

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <>
      <SiteHeader />
      <Guard roles={["traveler"]}>
        <div className="mx-auto max-w-6xl px-5 py-8">
          <nav className="mb-8 flex gap-6 border-b border-line" aria-label="Account">
            {NAV.map((n) => <Link key={n.href} href={n.href} className={cx("-mb-px border-b-2 pb-3 text-[15px] font-semibold", path.startsWith(n.href) ? "border-lagoon text-lagoon" : "border-transparent text-ink-soft hover:text-ink")}>{n.label}</Link>)}
          </nav>
          {children}
        </div>
      </Guard>
      <SiteFooter />
    </>
  );
}
