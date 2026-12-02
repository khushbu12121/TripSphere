"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Menu, X } from "lucide-react";
import { useState } from "react";
import type { Role } from "@/lib/auth";
import { useAuth } from "@/lib/auth";
import Guard from "./Guard";
import NotificationBell from "./NotificationBell";
import { Logo } from "./SiteHeader";
import { cx } from "./ui";

export type NavItem = { href: string; label: string; icon: React.ReactNode; exact?: boolean };

export default function PortalShell({ title, roles, nav, children }: { title: string; roles: Role[]; nav: NavItem[]; children: React.ReactNode }) {
  const path = usePathname();
  const { user, logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const isActive = (n: NavItem) => (n.exact ? path === n.href : path.startsWith(n.href));
  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="px-5 py-5"><Logo light /><p className="mt-1 pl-9 text-xs text-white/55">{title}</p></div>
      <nav className="flex-1 space-y-0.5 px-3" aria-label={title}>
        {nav.map((n) => (
          <Link key={n.href} href={n.href} onClick={() => setOpen(false)} aria-current={isActive(n) ? "page" : undefined}
            className={cx("flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium", isActive(n) ? "bg-white/12 text-white" : "text-white/70 hover:bg-white/6 hover:text-white")}>
            <span className={cx(isActive(n) ? "text-marigold" : "")}>{n.icon}</span>{n.label}
          </Link>
        ))}
      </nav>
      <div className="border-t border-white/10 px-5 py-4 text-sm text-white/70">
        <p className="font-semibold text-white">{user?.fullName}</p>
        <p className="truncate text-xs">{user?.email}</p>
        <div className="mt-3 flex gap-3 text-xs">
          <Link href="/" className="hover:text-white">Public site</Link>
          <button onClick={async () => { await logout(); router.push("/login"); }} className="flex items-center gap-1 hover:text-white"><LogOut className="h-3.5 w-3.5" />Sign out</button>
        </div>
      </div>
    </div>
  );
  return (
    <Guard roles={roles}>
      <div className="min-h-screen bg-mist lg:pl-64">
        <aside className="fixed inset-y-0 left-0 hidden w-64 bg-lagoon-deep lg:block">{sidebar}</aside>
        {open && <div className="fixed inset-0 z-40 bg-ink/40 lg:hidden" onClick={() => setOpen(false)}><aside className="h-full w-64 bg-lagoon-deep" onClick={(e) => e.stopPropagation()}>{sidebar}</aside></div>}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-white px-5">
          <button className="lg:hidden" onClick={() => setOpen(!open)} aria-label="Menu">{open ? <X /> : <Menu />}</button>
          <span className="text-sm text-ink-soft lg:block">{title}</span>
          <NotificationBell />
        </header>
        <main className="mx-auto max-w-7xl px-5 py-7">{children}</main>
      </div>
    </Guard>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><h1 className="text-3xl font-bold">{title}</h1>{sub && <p className="mt-1 text-ink-soft">{sub}</p>}</div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, children, className, aside }: { title?: string; children: React.ReactNode; className?: string; aside?: React.ReactNode }) {
  return (
    <section className={cx("rounded-2xl bg-white p-5", className)}>
      {title && <div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{title}</h2>{aside}</div>}
      {children}
    </section>
  );
}
