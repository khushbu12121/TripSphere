"use client";
import { Building2, CalendarRange, LayoutDashboard } from "lucide-react";
import PortalShell from "@/components/PortalShell";

export default function ManagerLayout({ children }: { children: React.ReactNode }) {
  return (
    <PortalShell title="Property manager" roles={["property_manager", "admin"]} nav={[
      { href: "/manager", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" />, exact: true },
      { href: "/manager/properties", label: "Properties", icon: <Building2 className="h-4 w-4" /> },
      { href: "/manager/reservations", label: "Reservations", icon: <CalendarRange className="h-4 w-4" /> },
    ]}>{children}</PortalShell>
  );
}
