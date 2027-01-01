import type { Metadata, Viewport } from "next";
import "./globals.css";
import { StaleGuard } from "@/components/stale-guard";
import { CookieConsentBanner } from "@/components/cookie-consent";
import { OfflineBanner } from "@/components/offline-banner";
import { ThemeToggle } from "@/components/theme-toggle";
import { TinkerPublic } from "@/components/tinker-public";
import { LaunchSplash } from "@/components/launch-splash";
import { THEME_INIT_SCRIPT } from "@/lib/theme";

export const metadata: Metadata = {
  title: "FieldNDesk",
  description: "Quote-to-cash for solo contractors — estimates, invoices, payments, profit per job.",
};

export const viewport: Viewport = { themeColor: "#f7f3e8" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body>
        {/* Saved explicit choice applies before first paint; with no
            saved choice the light default stands (Rob, Dec 29). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Google Analytics loads inside CookieConsentBanner, only
            after the visitor accepts analytics cookies. */}
        <LaunchSplash />
        <StaleGuard />
        <OfflineBanner />
        {children}
        <ThemeToggle floating />
        <CookieConsentBanner />
        {/* Tinker bubble: public pages only, never signed-in app. */}
        <TinkerPublic />
      </body>
    </html>
  );
}
