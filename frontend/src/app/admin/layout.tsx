"use client";
import { Building2, ClipboardList, CreditCard, LayoutDashboard, Users } from "lucide-react";
import PortalShell from "@/components/PortalShell";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <PortalShell title="Administration" roles={["admin"]} nav={[
      { href: "/admin", label: "Overview", icon: <LayoutDashboard className="h-4 w-4" />, exact: true },
      { href: "/admin/users", label: "Users & roles", icon: <Users className="h-4 w-4" /> },
      { href: "/admin/properties", label: "Properties", icon: <Building2 className="h-4 w-4" /> },
      { href: "/admin/reservations", label: "Reservations", icon: <ClipboardList className="h-4 w-4" /> },
      { href: "/admin/payments", label: "Payments & refunds", icon: <CreditCard className="h-4 w-4" /> },
    ]}>{children}</PortalShell>
  );
}
