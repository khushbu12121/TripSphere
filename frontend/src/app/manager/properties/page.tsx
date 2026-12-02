"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus } from "lucide-react";
import { PageHeader } from "@/components/PortalShell";
import PropertyForm, { emptyProperty, toPayload } from "@/components/PropertyForm";
import { Button, EmptyState, ErrorState, Modal, Skeleton, SmartImage, StatusBadge, useToast } from "@/components/ui";
import { api } from "@/lib/api";

type P = { id: string; name: string; city: string; country: string; property_type: string; status: string; cover_image?: string; room_type_count: number; total_units: number; upcoming: number; guest_rating: string };

export default function ManagerProperties() {
  const q = useQuery({ queryKey: ["mgr-props"], queryFn: () => api<P[]>("/manager/properties") });
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const create = useMutation({
    mutationFn: (f: typeof emptyProperty) => api<{ id: string }>("/manager/properties", { method: "POST", body: toPayload(f) }),
    onSuccess: (p) => { qc.invalidateQueries({ queryKey: ["mgr-props"] }); toast.success("Property created — now add room types"); router.push(`/manager/properties/${p.id}?tab=rooms`); },
  });
  return (
    <>
      <PageHeader title="Properties" sub="Your listings, rooms and availability" actions={<Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add property</Button>} />
      {q.isLoading && <Skeleton className="h-64" />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data?.length === 0 && <EmptyState icon={<Building2 className="h-6 w-6" />} title="No properties yet" action={<Button onClick={() => setOpen(true)}>Add your first property</Button>}>List a property to start receiving bookings.</EmptyState>}
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {q.data?.map((p) => (
          <Link key={p.id} href={`/manager/properties/${p.id}`} className="group overflow-hidden rounded-2xl bg-white">
            <SmartImage src={p.cover_image} alt={p.name} className="h-40 w-full" />
            <div className="p-4">
              <div className="flex items-start justify-between gap-2"><h2 className="font-semibold group-hover:text-lagoon">{p.name}</h2><StatusBadge status={p.status} /></div>
              <p className="text-sm text-ink-soft">{p.city}, {p.country} · <span className="capitalize">{p.property_type}</span></p>
              <dl className="mt-3 grid grid-cols-3 text-sm">
                <div><dt className="text-xs text-ink-soft">Room types</dt><dd className="font-semibold">{p.room_type_count}</dd></div>
                <div><dt className="text-xs text-ink-soft">Rooms</dt><dd className="font-semibold">{p.total_units}</dd></div>
                <div><dt className="text-xs text-ink-soft">Upcoming</dt><dd className="font-semibold">{p.upcoming}</dd></div>
              </dl>
            </div>
          </Link>
        ))}
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Add property" wide>
        <PropertyForm initial={emptyProperty} onSubmit={(f) => create.mutate(f)} submitting={create.isPending} error={create.error} submitLabel="Create property" />
      </Modal>
    </>
  );
}
