"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AuthShell from "@/components/AuthShell";
import { Button, Field, Input, fieldErrors } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const [f, setF] = useState({ fullName: "", email: "", phone: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (f.fullName.trim().length < 2) local.fullName = "Enter your full name.";
    if (!/^\S+@\S+\.\S+$/.test(f.email)) local.email = "Enter a valid email address.";
    if (f.password.length < 8 || !/\d/.test(f.password) || !/[A-Za-z]/.test(f.password)) local.password = "Use at least 8 characters with a letter and a number.";
    setErrors(local); setFormError(null);
    if (Object.keys(local).length) return;
    setLoading(true);
    try {
      await register({ ...f, phone: f.phone || undefined });
      router.push("/search");
    } catch (err) {
      setErrors(fieldErrors(err));
      setFormError(err instanceof ApiError && err.status !== 422 ? err.message : null);
    } finally { setLoading(false); }
  };

  return (
    <AuthShell title="Create your account" subtitle="Book stays, keep every trip in one place, and get instant confirmations.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" error={errors.fullName}><Input autoComplete="name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label="Email" error={errors.email}><Input type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Mobile (optional)" error={errors.phone}><Input type="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Password" error={errors.password} hint="At least 8 characters with a letter and a number"><Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        {formError && <p className="text-sm font-medium text-chili" role="alert">{formError}</p>}
        <Button type="submit" size="lg" className="w-full" loading={loading}>Create account</Button>
      </form>
      <p className="mt-5 text-sm text-ink-soft">Already have an account? <Link href="/login" className="font-semibold text-lagoon hover:underline">Sign in</Link></p>
    </AuthShell>
  );
}
