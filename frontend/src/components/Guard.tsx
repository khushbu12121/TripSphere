"use client";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { homeFor, type Role, useAuth } from "@/lib/auth";
import { Spinner } from "./ui";

// Client-side route guard for UX. Authorization is always enforced again by the API.
export default function Guard({ roles, children }: { roles?: Role[]; children: React.ReactNode }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (ready && !user) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [ready, user, router, path]);
  if (!ready || !user) return <Spinner label="Checking your session" />;
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="mx-auto max-w-md px-5 py-24 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-chili" />
        <h1 className="mt-4 text-2xl font-bold">This area isn&apos;t available for your account</h1>
        <p className="mt-2 text-ink-soft">You&apos;re signed in as {user.fullName} ({user.role.replace("_", " ")}).</p>
        <Link href={homeFor(user.role)} className="mt-6 inline-block font-semibold text-lagoon hover:underline">Go to your workspace</Link>
      </div>
    );
  }
  return <>{children}</>;
}
