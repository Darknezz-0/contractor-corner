// App shell (client): sticky header with the logo mark, business
// name, member · role · trade, and the "N to sync" badge; fixed bottom
// nav with the 5 tabs (no Research tab — dropped in the standalone).
// Every navigation starts the new page at the top.
"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { OutboxProvider, useOutbox } from "@/components/outbox-context";
import { CCMark } from "@/components/ui";
import { scrollPageToTop } from "@/lib/helpers";
import type { Role } from "@/lib/types";

const TABS: { href: string; label: string; match: (path: string) => boolean }[] = [
  { href: "/jobs", label: "Jobs", match: (p) => p === "/jobs" || p.startsWith("/jobs/") },
  { href: "/customers", label: "Customers", match: (p) => p === "/customers" },
  { href: "/money", label: "Money", match: (p) => p === "/money" },
  { href: "/prices", label: "Prices", match: (p) => p === "/prices" },
  { href: "/setup", label: "Setup", match: (p) => p === "/setup" },
];

function ShellInner({
  businessName,
  trade,
  accountName,
  role,
  children,
}: {
  businessName: string;
  trade: string;
  accountName: string;
  role: Role;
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
              {businessName?.trim() || "Contractor Corner"}
            </p>
            <p className="cc-header-sub">
              {accountName} · {role === "field" ? "Field" : "Office"}
              {trade?.trim() ? ` · ${trade}` : ""}
            </p>
          </div>
          {pendingCount > 0 && (
            <button
              type="button"
              onClick={() => {
                scrollPageToTop(rootRef.current);
                router.push("/setup");
              }}
              aria-label={`${pendingCount} captures waiting to sync — open sync status`}
              className="cc-sync-badge btn-metal-gold"
            >
              {pendingCount} to sync
            </button>
          )}
        </div>
      </header>

      <main className="cc-main">{children}</main>

      <nav aria-label="Main" className="cc-nav">
        <div className="cc-nav-inner">
          {TABS.map((t) => (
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
    </div>
  );
}

export function AppShell(props: {
  businessName: string;
  trade: string;
  accountName: string;
  role: Role;
  children: ReactNode;
}) {
  return (
    <OutboxProvider>
      <ShellInner {...props} />
    </OutboxProvider>
  );
}
