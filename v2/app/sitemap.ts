import type { MetadataRoute } from "next";

// Only the public pages belong in the sitemap; everything else in the
// app requires sign-in.
export default function sitemap(): MetadataRoute.Sitemap {
  const base = "https://fieldndesk.com";
  return [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/pricing`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${base}/help`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${base}/privacy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/disclaimer`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/cookies`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/acceptable-use`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/delete-account`, changeFrequency: "yearly", priority: 0.3 },
  ];
}
