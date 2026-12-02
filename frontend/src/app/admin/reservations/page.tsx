"use client";
import { PageHeader } from "@/components/PortalShell";
import AllReservations from "@/components/AllReservations";

export default function AdminReservations() {
  return (<><PageHeader title="Reservations" sub="All bookings on the platform" /><AllReservations endpoint="/admin/reservations" /></>);
}
