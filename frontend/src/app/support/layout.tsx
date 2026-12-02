"use client";
import { ClipboardList, Receipt, XCircle } from "lucide-react";
import PortalShell from "@/components/PortalShell";

export default function SupportLayout({ children }: { children: React.ReactNode }) {
  return (
    <PortalShell title="Booking support" roles={["support_agent", "admin"]} nav={[
      { href: "/support", label: "Reservations", icon: <ClipboardList className="h-4 w-4" />, exact: true },
      { href: "/support/cancellations", label: "Cancellation requests", icon: <XCircle className="h-4 w-4" /> },
      { href: "/support/refunds", label: "Refunds", icon: <Receipt className="h-4 w-4" /> },
    ]}>{children}</PortalShell>
  );
}
