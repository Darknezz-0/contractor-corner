import type { MetadataRoute } from "next";

// PWA manifest — makes fieldndesk.com installable and is the base for
// the Google Play Trusted Web Activity package (Dec 16, 2026).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FieldNDesk",
    short_name: "FieldNDesk",
    description:
      "Office and field in one app for contractors: jobs, estimates, invoices, payments, and profit per job.",
    start_url: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#b85f00",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
