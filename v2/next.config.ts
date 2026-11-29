import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Supabase-first, fetch-style server code. No server SQLite, no Node-only
  // libraries in request paths.
  experimental: {
    serverActions: {
      // Photos travel as resized base64 in the v2 action path; allow a
      // generous body so a batch of captures does not get rejected.
      bodySizeLimit: "12mb",
    },
  },
};

export default nextConfig;
