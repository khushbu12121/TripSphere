"use client";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, Field, Input, fieldErrors, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { type User, useAuth } from "@/lib/auth";

export default function Profile() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [p, setP] = useState({ fullName: user?.fullName || "", phone: user?.phone || "" });
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const save = useMutation({ mutationFn: () => api<User>("/users/me", { method: "PATCH", body: { fullName: p.fullName, phone: p.phone || null } }), onSuccess: (u) => { setUser(u); toast.success("Profile saved"); } });
  const change = useMutation({ mutationFn: () => api("/users/me/password", { method: "POST", body: pw }), onSuccess: () => { setPw({ currentPassword: "", newPassword: "" }); toast.success("Password changed. Other devices have been signed out."); }, onError: (e) => toast.error(e) });
  const se = fieldErrors(save.error); const pe = fieldErrors(change.error);
  return (
    <div className="grid max-w-3xl gap-10">
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-4">
        <h1 className="text-3xl font-bold">Profile</h1>
        <Field label="Email" hint="Contact support to change your sign-in email"><Input value={user?.email} disabled /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" error={se.fullName}><Input value={p.fullName} onChange={(e) => setP({ ...p, fullName: e.target.value })} /></Field>
          <Field label="Mobile" error={se.phone}><Input value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} /></Field>
        </div>
        <Button type="submit" loading={save.isPending}>Save profile</Button>
      </form>
      <form onSubmit={(e) => { e.preventDefault(); change.mutate(); }} className="space-y-4 border-t border-line pt-8">
        <h2 className="text-xl font-semibold">Change password</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
          <Field label="New password" error={pe.newPassword} hint="At least 8 characters with a letter and a number"><Input type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
        </div>
        <Button type="submit" variant="outline" loading={change.isPending}>Change password</Button>
      </form>
    </div>
  );
}
