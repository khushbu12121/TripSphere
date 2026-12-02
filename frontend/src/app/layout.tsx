import type { Metadata } from "next";
import "./globals.css";
import Providers from "./providers";

export const metadata: Metadata = {
  title: { default: "TripSphere — Hotels across India and beyond", template: "%s · TripSphere" },
  description: "Search hotels, compare rooms, book with instant confirmation and manage your trips.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-ink">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
