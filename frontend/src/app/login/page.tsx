"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import AuthShell from "@/components/AuthShell";
import { Button, Field, Input } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { homeFor, useAuth } from "@/lib/auth";

const DEMO = [
  { role: "Traveler", email: "traveler@tripsphere.dev" },
  { role: "Property manager", email: "manager@tripsphere.dev" },
  { role: "Support agent", email: "support@tripsphere.dev" },
  { role: "Administrator", email: "admin@tripsphere.dev" },
];

function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email || !password) return setError("Enter your email and password.");
    setLoading(true);
    try {
      const u = await login(email, password);
      router.push(next && next.startsWith("/") && !next.startsWith("//") ? next : homeFor(u.role));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign-in failed. Try again.");
    } finally { setLoading(false); }
  };

  return (
    <>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email"><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {error && <p className="text-sm font-medium text-chili" role="alert">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={loading}>Sign in</Button>
      </form>
      <p className="mt-5 text-sm text-ink-soft">New to TripSphere? <Link href="/register" className="font-semibold text-lagoon hover:underline">Create an account</Link></p>
      <div className="mt-10 rounded-2xl bg-mist p-4">
        <p className="text-sm font-semibold">Demo accounts</p>
        <p className="text-xs text-ink-soft">Password for all: Password@123</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {DEMO.map((d) => (
            <button key={d.email} type="button" onClick={() => { setEmail(d.email); setPassword("Password@123"); }} className="rounded-lg border border-line bg-white px-3 py-2 text-left text-sm hover:border-lagoon">
              <span className="block font-semibold">{d.role}</span><span className="block truncate text-xs text-ink-soft">{d.email}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

export default function LoginPage() {
  return <AuthShell title="Welcome back" subtitle="Sign in to book stays or open your workspace."><Suspense><LoginForm /></Suspense></AuthShell>;
}
