"use client";
import { PageHeader } from "@/components/PortalShell";
import AllReservations from "@/components/AllReservations";

export default function SupportHome() {
  return (<><PageHeader title="Reservations" sub="Find any booking by reference, traveler email or name" /><AllReservations endpoint="/support/reservations" /></>);
}
