// App shell (client): sticky header with the logo mark, business
// name, member · role · trade, and the "N to sync" badge; fixed bottom
// nav with the tabs (no Research tab — dropped in the standalone).
// Field accounts get Jobs / Customers / Setup only: Money and Prices
// are office-only, and their pages redirect field logins to Jobs.
// Every navigation starts the new page at the top.
"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { OutboxProvider, useOutbox } from "@/components/outbox-context";
import { CCMark } from "@/components/ui";
import { scrollPageToTop } from "@/lib/helpers";
import type { Role } from "@/lib/types";
import type { WorkspaceFeatures } from "@/lib/features";

const TABS: {
  href: string;
  label: string;
  officeOnly?: boolean;
  feature?: "moneyView" | "priceBook";
  match: (path: string) => boolean;
}[] = [
  { href: "/jobs", label: "Jobs", match: (p) => p === "/jobs" || p.startsWith("/jobs/") },
  { href: "/customers", label: "Customers", match: (p) => p === "/customers" },
  { href: "/money", label: "Money", officeOnly: true, feature: "moneyView", match: (p) => p === "/money" },
  { href: "/prices", label: "Prices", officeOnly: true, feature: "priceBook", match: (p) => p === "/prices" },
  { href: "/setup", label: "Setup", match: (p) => p === "/setup" },
];

function ShellInner({
  businessName,
  trade,
  accountName,
  role,
  features,
  children,
}: {
  businessName: string;
  trade: string;
  accountName: string;
  role: Role;
  features?: WorkspaceFeatures;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { pendingCount } = useOutbox();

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

  return (
    <div ref={rootRef} id="cc-app-root" className="cc-root">
      <header className="cc-header">
        <div className="cc-header-inner">
          <CCMark size={38} />
          <div className="cc-header-spacer">
            <p className="cc-header-title text-metal-silver">
              {businessName?.trim() || "FieldNDesk"}
            </p>
            <p className="cc-header-sub">
              {accountName} · {role === "field" ? "Field" : "Office"}
              {trade?.trim() ? ` · ${trade}` : ""}
            </p>
          </div>
          {pendingCount > 0 && features?.offlineIndicator !== false && (
            <button
              type="button"
              onClick={() => {
                scrollPageToTop(rootRef.current);
                router.push("/setup");
              }}
              aria-label={`${pendingCount} captures waiting to sync — open sync status`}
              className="cc-sync-badge btn-metal-accent"
            >
              {pendingCount} to sync
            </button>
          )}
        </div>
      </header>

      <main className="cc-main">{children}</main>

      {pathname !== "/admin" && (
      <nav aria-label="Main" className="cc-nav">
        <div className="cc-nav-inner">
          {TABS.filter((t) => (role === "office" || !t.officeOnly) && (!t.feature || features?.[t.feature] !== false)).map((t) => (
            <Link
              key={t.href}
              href={t.href}
              aria-current={t.match(pathname) ? "page" : undefined}
              className="cc-nav-btn"
              onClick={() => scrollPageToTop(rootRef.current)}
            >
              {t.label}
            </Link>
          ))}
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
  children: ReactNode;
}) {
  return (
    <OutboxProvider>
      <ShellInner {...props} />
    </OutboxProvider>
  );
}
