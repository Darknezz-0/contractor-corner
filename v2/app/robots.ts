import type { MetadataRoute } from "next";

// Restored in QA Dec 26, 2026: /robots.txt was redirecting signed-out
// visitors (and crawlers) to /sign-in. Public pages are indexable;
// the authed app and API are not.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/help",
          "/privacy",
          "/terms",
          "/disclaimer",
          "/cookies",
          "/acceptable-use",
          "/dpa",
          "/subprocessors",
          "/dmca",
          "/accessibility",
          "/delete-account",
        ],
        disallow: ["/api/", "/jobs", "/customers", "/money", "/prices", "/setup", "/admin", "/onboarding"],
      },
    ],
    sitemap: "https://fieldndesk.com/sitemap.xml",
  };
}
