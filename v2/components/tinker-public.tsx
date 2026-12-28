"use client";

// Tinker chat bubble — PUBLIC pages only (Rob, Dec 28, 2026).
// Never on signed-in app screens: no customer jobs, money, or
// account data anywhere near a third-party chat widget.
// Allowlist, not blocklist: a new app route gets no bubble by default.
import { useEffect } from "react";
import { usePathname } from "next/navigation";

export const TINKER_PUBLIC_PATHS = new Set([
  "/",
  "/pricing",
  "/help",
  // Legal pages
  "/privacy",
  "/terms",
  "/disclaimer",
  "/cookies",
  "/acceptable-use",
  "/dpa",
  "/subprocessors",
  "/dmca",
  "/accessibility",
]);

export function isTinkerPublicPath(pathname: string | null): boolean {
  return pathname !== null && TINKER_PUBLIC_PATHS.has(pathname);
}

export function TinkerPublic() {
  const pathname = usePathname();
  const allowed = isTinkerPublicPath(pathname);

  // If the visitor navigates from a public page into the app
  // (sign-in, jobs, money…), tear the widget down so the bubble
  // never follows them onto signed-in screens.
  useEffect(() => {
    if (allowed) return;
    try {
      (window as unknown as { botpress?: { close?: () => void } }).botpress?.close?.();
    } catch {
      /* widget may not be loaded — removal below still runs */
    }
    document
      .querySelectorAll(
        '#bp-web-widget-container, .bp-widget-web, iframe[src*="botpress"], iframe[src*="bpcontent"]',
      )
      .forEach((el) => el.remove());
  }, [allowed]);

  if (!allowed) return null;
  return (
    <>
      <script defer src="https://cdn.botpress.cloud/webchat/v3.6/inject.js" />
      <script
        defer
        src="https://files.bpcontent.cloud/2026/12/28/08/20261228082929-F7XQ8DPP.js"
      />
    </>
  );
}
