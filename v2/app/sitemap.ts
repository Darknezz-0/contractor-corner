import type { MetadataRoute } from "next";

// Public pages only (QA Dec 26, 2026 — sitemap URL was redirecting
// signed-out visitors to sign-in; middleware now lets crawlers in).
// Authed app routes never belong here. "/" and "/pricing" kept from
// the Dec 25 landing/pricing push.
const PUBLIC_PAGES: { path: string; priority: number }[] = [
  { path: "/", priority: 1 },
  { path: "/pricing", priority: 0.9 },
  { path: "/help", priority: 0.8 },
  { path: "/privacy", priority: 0.3 },
  { path: "/terms", priority: 0.3 },
  { path: "/disclaimer", priority: 0.3 },
  { path: "/cookies", priority: 0.3 },
  { path: "/acceptable-use", priority: 0.3 },
  { path: "/dpa", priority: 0.3 },
  { path: "/subprocessors", priority: 0.3 },
  { path: "/dmca", priority: 0.3 },
  { path: "/accessibility", priority: 0.3 },
  { path: "/delete-account", priority: 0.3 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.map(({ path, priority }) => ({
    url: `https://fieldndesk.com${path === "/" ? "/" : path}`,
    changeFrequency: "monthly" as const,
    priority,
  }));
}
