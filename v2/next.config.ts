import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Baseline security headers. Camera/microphone stay allowed for this
  // origin only — field photo capture and tap-and-talk need them.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=()",
          },
        ],
      },
    ];
  },
  // Supabase-first, fetch-style server code. No server SQLite, no Node-only
  // libraries in request paths.
  experimental: {
    // Perf (Dec 27, 2026): reuse client router cache 30s for dynamic
    // pages so returning to a just-visited tab is instant; screens
    // still revalidate data behind it (useLoad SWR).
    staleTimes: { dynamic: 30, static: 180 },
    serverActions: {
      // Photos travel as resized base64 in the v2 action path; allow a
      // generous body so a batch of captures does not get rejected.
      bodySizeLimit: "12mb",
    },
  },
};

export default nextConfig;
