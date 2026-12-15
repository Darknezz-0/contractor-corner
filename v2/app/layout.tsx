import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Field-N-Desk",
  description: "Quote-to-cash for solo contractors — estimates, invoices, payments, profit per job.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
