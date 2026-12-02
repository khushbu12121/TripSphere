"use client";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/PortalShell";
import { ErrorState, Select, Skeleton, Table, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { inr } from "@/lib/format";

type P = { id: string; name: string; slug: string; city: string; country: string; property_type: string; status: string; guest_rating: string; manager_name: string; manager_email: string; manager_id: string; room_types: number; bookings: number; revenue: string };

export default function AdminProperties() {
  const q = useQuery({ queryKey: ["admin-props"], queryFn: () => api<P[]>("/admin/properties") });
  const managers = useQuery({ queryKey: ["admin-managers"], queryFn: () => api<{ id: string; fullName: string }[]>("/admin/users?role=property_manager&pageSize=100") });
  const qc = useQueryClient();
  const toast = useToast();
  const upd = useMutation({ mutationFn: ({ id, body }: { id: string; body: object }) => api(`/admin/properties/${id}`, { method: "PATCH", body }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-props"] }); toast.success("Property updated"); }, onError: (e) => toast.error(e) });
  return (
    <>
      <PageHeader title="Properties" sub="Every listing on the platform" />
      {q.isLoading ? <Skeleton className="h-80" /> : q.isError ? <ErrorState error={q.error} /> : (
        <Table head={["Property", "Manager", "Rooms", "Bookings", "Revenue", "Status"]}>
          {q.data!.map((p) => (
            <tr key={p.id}>
              <td className="px-4 py-3"><Link href={`/manager/properties/${p.id}`} className="font-medium hover:text-lagoon">{p.name}</Link><span className="block text-xs capitalize text-ink-soft">{p.property_type} · {p.city}, {p.country} · ★ {Number(p.guest_rating).toFixed(1)}</span></td>
              <td className="px-4 py-3">
                <Select aria-label={`Manager of ${p.name}`} className="h-8 w-44 text-sm" value={p.manager_id} onChange={(e) => upd.mutate({ id: p.id, body: { managerId: e.target.value } })}>
                  {(managers.data || [{ id: p.manager_id, fullName: p.manager_name }]).map((m) => <option key={m.id} value={m.id}>{m.fullName}</option>)}
                </Select>
              </td>
              <td className="px-4 py-3">{p.room_types} types</td>
              <td className="px-4 py-3">{p.bookings}</td>
              <td className="px-4 py-3 font-medium">{inr(p.revenue)}</td>
              <td className="px-4 py-3">
                <Select aria-label={`Status of ${p.name}`} className="h-8 w-36 text-sm" value={p.status} onChange={(e) => upd.mutate({ id: p.id, body: { status: e.target.value } })}>
                  <option value="active">Active</option><option value="inactive">Inactive</option><option value="pending_review">Pending review</option>
                </Select>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
