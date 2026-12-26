import type { Metadata, Viewport } from "next";
import "./globals.css";
import Script from "next/script";
import { StaleGuard } from "@/components/stale-guard";

export const metadata: Metadata = {
  title: "FieldNDesk",
  description: "Quote-to-cash for solo contractors — estimates, invoices, payments, profit per job.",
};

export const viewport: Viewport = { themeColor: "#050505" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Script src="https://www.googletagmanager.com/gtag/js?id=G-YFDN00VLMK" strategy="afterInteractive" />
        <Script id="google-analytics" strategy="afterInteractive">
          {`window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-YFDN00VLMK');`}
        </Script>
        <StaleGuard />
        {children}
      </body>
    </html>
  );
}
