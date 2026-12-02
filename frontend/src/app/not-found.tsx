import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-xl px-5 py-24 text-center">
        <p className="font-display text-7xl font-bold text-seaglass">404</p>
        <h1 className="mt-2 text-3xl font-bold">This page has checked out</h1>
        <p className="mt-2 text-ink-soft">The link may be old or mistyped.</p>
        <Link href="/search" className="mt-6 inline-block rounded-[10px] bg-marigold px-5 py-2.5 font-semibold text-ink">Find a stay</Link>
      </main>
    </>
  );
}
