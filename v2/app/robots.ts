import type { MetadataRoute } from "next";

// Public pages (help/legal/sign-in) are indexable; the app itself sits
// behind sign-in. Keep crawlers out of admin and API routes.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/api/"],
    },
    sitemap: "https://fieldndesk.com/sitemap.xml",
  };
}
