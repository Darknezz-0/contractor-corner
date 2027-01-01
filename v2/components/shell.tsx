// App shell (client): sticky header with the logo mark, business
// name, member · role · trade, the "N to sync" badge, and a hamburger
// menu holding every destination (Rob, Dec 20, 2026: bottom nav moved
// into the menu; Billing was too hard to find buried in Setup).
// Solo unified flow (Rob, Dec 31, 2026): "Just me" gets its own
// layout — bottom nav Today / Jobs / Money / More (Customers, Setup,
// Help live in More), no Office/Field labels. Team layout unchanged.
// Field accounts get Jobs / Customers / Setup only: Money, Prices and
// Billing are office-only. Platform Admin shows for platform admins
// only. Inside /admin the business menu is hidden (admin has its own
// shell and exit). Every navigation starts the new page at the top.
"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { OutboxProvider, useOutbox } from "@/components/outbox-context";
import { CCMark } from "@/components/ui";
import { ThemeToggle } from "@/components/theme-toggle";
import { scrollPageToTop } from "@/lib/helpers";
import { signOut } from "@/lib/actions/auth";
import type { Role } from "@/lib/types";
import type { WorkspaceFeatures } from "@/lib/features";
import { trialNote, type TrialNoteInput } from "@/lib/trial-note";
import {
  trialBannerDismissed,
  TRIAL_BANNER_DISMISSED_KEY,
} from "@/lib/trial-choice";

const TABS: {
  href: string;
  label: string;
  officeOnly?: boolean;
  feature?: "moneyView" | "priceBook";
  match: (path: string) => boolean;
}[] = [
  { href: "/jobs", label: "Jobs", match: (p) => p === "/jobs" || p.startsWith("/jobs/") },
  { href: "/estimates", label: "Quick estimates", match: (p) => p === "/estimates" || p.startsWith("/estimates/") },
  { href: "/customers", label: "Customers", match: (p) => p === "/customers" },
  { href: "/money", label: "Money", officeOnly: true, feature: "moneyView", match: (p) => p === "/money" },
  { href: "/prices", label: "Prices", officeOnly: true, feature: "priceBook", match: (p) => p === "/prices" },
  { href: "/setup", label: "Setup", match: (p) => p === "/setup" || (p.startsWith("/setup/") && p !== "/setup/help") },
];

function ShellInner({
  businessName,
  trade,
  accountName,
  role,
  features,
  isSolo,
  isPlatformAdmin,
  trial,
  children,
}: {
  businessName: string;
  trade: string;
  accountName: string;
  role: Role;
  features?: WorkspaceFeatures;
  isSolo?: boolean;
  isPlatformAdmin?: boolean;
  trial?: TrialNoteInput;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { pendingCount } = useOutbox();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [pathname]);
  // Perf (Dec 27, 2026): menu links only exist while the menu is
  // open, so Next never prefetched the other screens. Warm every
  // tab's route + JS once the shell mounts so the first tap is fast.
  useEffect(() => {
    for (const t of TABS) router.prefetch(t.href);
    router.prefetch("/setup/billing");
    router.prefetch("/setup/help");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);
  // Trial banner dismissal, remembered per state (not-started /
  // running / ended) so it never nags: undefined = not read yet
  // (render nothing rather than flash a dismissed banner).
  const [bannerDismissedKind, setBannerDismissedKind] = useState<
    string | null | undefined
  >(undefined);
  useEffect(() => {
    try {
      setBannerDismissedKind(
        window.localStorage.getItem(TRIAL_BANNER_DISMISSED_KEY),
      );
    } catch {
      setBannerDismissedKind(null);
    }
  }, []);
  const note = trial ? trialNote(trial) : null;
  const showTrialBanner =
    role === "office" &&
    pathname !== "/admin" &&
    pathname !== "/setup/billing" &&
    note != null &&
    bannerDismissedKind !== undefined &&
    !trialBannerDismissed(note.kind, bannerDismissedKind);
  const dismissTrialBanner = () => {
    if (!note) return;
    setBannerDismissedKind(note.kind);
    try {
      window.localStorage.setItem(TRIAL_BANNER_DISMISSED_KEY, note.kind);
    } catch {
      // Storage unavailable: dismissal still holds for this visit.
    }
  };

  // Every navigation — switching tabs, opening a job, going back —
  // starts the new page at the top: scroll on the change, again after
  // paint, and again shortly after, once the new page's data has
  // loaded and laid out (a late layout can otherwise restore the old
  // offset).
  useEffect(() => {
    const go = () => scrollPageToTop(rootRef.current);
    go();
    const raf = requestAnimationFrame(go);
    const t1 = window.setTimeout(go, 150);
    const t2 = window.setTimeout(go, 500);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [pathname]);

  const menu = menuOpen && pathname !== "/admin" ? (
      
        <nav id="cc-main-menu" aria-label="Main menu" className={isSolo ? "cc-menu cc-menu-solo" : "cc-menu"}>
          {TABS.filter((t) => (role === "office" || !t.officeOnly) && (!t.feature || features?.[t.feature] !== false)).map((t) => (
            <Link
              key={t.href}
              href={t.href}
              aria-current={t.match(pathname) ? "page" : undefined}
              className="cc-menu-item"
              onClick={() => { setMenuOpen(false); scrollPageToTop(rootRef.current); }}
            >
              {t.label}
            </Link>
          ))}
          {role === "office" && (
            <Link href="/setup/billing" className="cc-menu-item" onClick={() => setMenuOpen(false)}>
              Subscription &amp; Billing
            </Link>
          )}
          <Link href="/setup/help" className="cc-menu-item" aria-current={pathname === "/setup/help" ? "page" : undefined} onClick={() => setMenuOpen(false)}>
            Help &amp; support
          </Link>
          {isPlatformAdmin && (
            <Link href="/admin" className="cc-menu-item" onClick={() => setMenuOpen(false)}>
              Platform Admin
            </Link>
          )}
          <button
            type="button"
            className="cc-menu-item"
            onClick={() => { setMenuOpen(false); void signOut(); }}
          >
            Sign out
          </button>
        </nav>
        ) : null;

  return (
    <div ref={rootRef} id="cc-app-root" className="cc-root">
      <a href="#cc-main" className="skip-link">Skip to main content</a>
      <header className="cc-header">
        <div className="cc-header-inner">
          <CCMark size={38} />
          <div className="cc-header-spacer">
            <p className="cc-header-title text-metal-silver">
              {businessName?.trim() || "FieldNDesk"}
            </p>
            <p className="cc-header-sub">
              {accountName}
              {!isSolo ? ` · ${role === "field" ? "Field" : "Office"}` : ""}
              {trade?.trim() ? ` · ${trade}` : ""}
            </p>
          </div>
          {pendingCount > 0 && features?.offlineIndicator !== false && (
            <button
              type="button"
              onClick={() => {
                scrollPageToTop(rootRef.current);
                router.push("/setup/data");
              }}
              aria-label={`${pendingCount} captures waiting to sync — open sync status`}
              className="cc-sync-badge btn-metal-accent"
            >
              {pendingCount} to sync
            </button>
          )}
          <ThemeToggle />
          {pathname !== "/admin" && !isSolo && (
            <button
              type="button"
              className="cc-menu-btn"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              aria-controls="cc-main-menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <span aria-hidden="true">{menuOpen ? "✕" : "☰"}</span>
            </button>
          )}
        </div>
        {!isSolo && menu}
      </header>
      {isSolo && menu}

      {showTrialBanner && note && (
        <div className="trial-banner" role="note">
          <span className="trial-banner-text">
            {note.text}{" "}
            <Link href="/setup/billing" className="trial-banner-cta">
              {note.cta} ›
            </Link>
          </span>
          <button
            type="button"
            className="trial-banner-dismiss"
            aria-label="Dismiss this trial note"
            onClick={dismissTrialBanner}
          >
            ✕
          </button>
        </div>
      )}

      <main
        id="cc-main"
        className="cc-main"
        tabIndex={-1}
        style={isSolo && pathname !== "/admin" ? { paddingBottom: "6rem" } : undefined}
      >
        {children}
      </main>

      {isSolo && pathname !== "/admin" && (
        <nav aria-label="Main" className="cc-nav">
          <div className="cc-nav-inner" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
            <Link
              href="/jobs"
              aria-current={pathname === "/jobs" ? "page" : undefined}
              className="cc-nav-btn"
              onClick={() => { setMenuOpen(false); scrollPageToTop(rootRef.current); }}
            >
              Today
            </Link>
            <Link
              href="/jobs?view=jobs"
              className="cc-nav-btn"
              onClick={() => setMenuOpen(false)}
            >
              Jobs
            </Link>
            <Link
              href="/money"
              aria-current={pathname === "/money" ? "page" : undefined}
              className="cc-nav-btn"
              onClick={() => { setMenuOpen(false); scrollPageToTop(rootRef.current); }}
            >
              Money
            </Link>
            <button
              type="button"
              aria-label={menuOpen ? "Close more menu" : "Open more menu — customers, setup, help"}
              aria-expanded={menuOpen}
              aria-controls="cc-main-menu"
              className="cc-nav-btn"
              onClick={() => setMenuOpen((o) => !o)}
            >
              More
            </button>
          </div>
        </nav>
      )}

    </div>
  );
}

export function AppShell(props: {
  businessName: string;
  trade: string;
  accountName: string;
  role: Role;
  features?: WorkspaceFeatures;
  isSolo?: boolean;
  isPlatformAdmin?: boolean;
  trial?: TrialNoteInput;
  children: ReactNode;
}) {
  return (
    <OutboxProvider>
      <ShellInner {...props} />
    </OutboxProvider>
  );
}
