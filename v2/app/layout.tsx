import type { Metadata, Viewport } from "next";
import "./globals.css";
import Script from "next/script";

export const metadata: Metadata = {
  metadataBase: new URL("https://fieldndesk.com"),
  title: "FieldNDesk",
  description:
    "Office and field in one app for contractors: jobs, estimates, invoices, payments, and profit per job.",
  icons: {
    icon: [
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/icon-192.png", sizes: "192x192" }],
  },
  openGraph: {
    title: "FieldNDesk",
    description:
      "Office and field in one app for contractors: jobs, estimates, invoices, payments, and profit per job.",
    url: "https://fieldndesk.com",
    siteName: "FieldNDesk",
    type: "website",
    images: [{ url: "/icon-512.png", width: 512, height: 512 }],
  },
};

export const viewport: Viewport = { themeColor: "#b85f00" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Script src="https://www.googletagmanager.com/gtag/js?id=G-YFDN00VLMK" strategy="afterInteractive" />
        <Script id="google-analytics" strategy="afterInteractive">
          {`window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-YFDN00VLMK');`}
        </Script>
        {children}
      </body>
    </html>
  );
}
