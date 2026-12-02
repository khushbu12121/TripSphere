"use client";
import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/PortalShell";
import { Button, ErrorState, Field, Input, Modal, Select, Skeleton, StatusBadge, Table, fieldErrors, useToast } from "@/components/ui";
import { apiFull, api, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate } from "@/lib/format";

type U = { id: string; email: string; fullName: string; role: string; isActive: boolean; reservations: number; properties: number; createdAt: string };
const ROLES = [["traveler", "Traveler"], ["property_manager", "Property manager"], ["support_agent", "Support agent"], ["admin", "Administrator"]];

export default function Users() {
  const { user: me } = useAuth();
  const [f, setF] = useState({ q: "", role: "", page: 1 });
  const q = useQuery({ queryKey: ["admin-users", f], queryFn: () => apiFull<U[]>(`/admin/users${qs({ ...f, pageSize: 25 })}`), placeholderData: keepPreviousData });
  const qc = useQueryClient();
  const toast = useToast();
  const upd = useMutation({ mutationFn: ({ id, body }: { id: string; body: object }) => api(`/admin/users/${id}`, { method: "PATCH", body }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-users"] }); toast.success("User updated"); }, onError: (e) => toast.error(e) });
  const [open, setOpen] = useState(false);
  const [n, setN] = useState({ fullName: "", email: "", password: "", role: "support_agent" });
  const create = useMutation({ mutationFn: () => api("/admin/users", { method: "POST", body: n }), onSuccess: () => { setOpen(false); setN({ fullName: "", email: "", password: "", role: "support_agent" }); qc.invalidateQueries({ queryKey: ["admin-users"] }); toast.success("Account created"); } });
  const ce = fieldErrors(create.error);
  return (
    <>
      <PageHeader title="Users & roles" sub="Grant staff access and deactivate accounts" actions={<Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add user</Button>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input aria-label="Search users" placeholder="Name or email" className="w-64" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} />
        <Select aria-label="Role" className="w-52" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, page: 1 })}><option value="">All roles</option>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
      </div>
      {q.isLoading ? <Skeleton className="h-80" /> : q.isError ? <ErrorState error={q.error} /> : (
        <Table head={["User", "Role", "Activity", "Joined", "Status", ""]} empty={q.data!.data.length === 0}>
          {q.data!.data.map((u) => (
            <tr key={u.id}>
              <td className="px-4 py-3"><span className="font-medium">{u.fullName}</span><span className="block text-xs text-ink-soft">{u.email}</span></td>
              <td className="px-4 py-3">
                <Select aria-label={`Role for ${u.fullName}`} className="h-8 w-44 text-sm" value={u.role} disabled={u.id === me?.id} onChange={(e) => upd.mutate({ id: u.id, body: { role: e.target.value } })}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
              </td>
              <td className="px-4 py-3 text-sm text-ink-soft">{u.reservations} bookings{u.properties ? ` · ${u.properties} properties` : ""}</td>
              <td className="px-4 py-3 text-sm">{fmtDate(u.createdAt)}</td>
              <td className="px-4 py-3"><StatusBadge status={u.isActive ? "active" : "inactive"} /></td>
              <td className="px-4 py-3 text-right">{u.id !== me?.id && <Button size="sm" variant="ghost" onClick={() => upd.mutate({ id: u.id, body: { isActive: !u.isActive } })}>{u.isActive ? "Deactivate" : "Reactivate"}</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {q.data?.meta && q.data.meta.totalPages > 1 && (
        <div className="mt-4 flex justify-end gap-2 text-sm"><Button size="sm" variant="outline" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button><Button size="sm" variant="outline" disabled={f.page >= q.data.meta.totalPages} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button></div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Add user">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <Field label="Full name" error={ce.fullName}><Input value={n.fullName} onChange={(e) => setN({ ...n, fullName: e.target.value })} /></Field>
          <Field label="Email" error={ce.email || (create.error as Error | null)?.message?.includes("exists") ? (create.error as Error)?.message : undefined}><Input type="email" value={n.email} onChange={(e) => setN({ ...n, email: e.target.value })} /></Field>
          <Field label="Temporary password" error={ce.password} hint="At least 8 characters with a letter and a number"><Input value={n.password} onChange={(e) => setN({ ...n, password: e.target.value })} /></Field>
          <Field label="Role"><Select value={n.role} onChange={(e) => setN({ ...n, role: e.target.value })}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Button type="submit" loading={create.isPending}>Create account</Button>
        </form>
      </Modal>
    </>
  );
}
