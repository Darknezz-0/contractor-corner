import type { Metadata, Viewport } from "next";
import "./globals.css";
import { StaleGuard } from "@/components/stale-guard";
import { CookieConsentBanner } from "@/components/cookie-consent";
import { OfflineBanner } from "@/components/offline-banner";

export const metadata: Metadata = {
  title: "FieldNDesk",
  description: "Quote-to-cash for solo contractors — estimates, invoices, payments, profit per job.",
};

export const viewport: Viewport = { themeColor: "#050505" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {/* Google Analytics loads inside CookieConsentBanner, only
            after the visitor accepts analytics cookies. */}
        <StaleGuard />
        <OfflineBanner />
        {children}
        <CookieConsentBanner />
      </body>
    </html>
  );
}
