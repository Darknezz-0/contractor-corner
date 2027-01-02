// Menu-link guard (Rob, Dec 25, 2026: Platform Admin tap → 404).
// Every ☰ menu destination in components/shell.tsx must have a real
// App Router page, so a renamed/removed route fails tests instead
// of 404ing on Rob's phone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");

// Menu href -> page file that must exist (route groups don't add a
// URL segment, so /admin lives under app/(app)/admin).
const MENU_ROUTES: Record<string, string> = {
  "/jobs": "app/(app)/jobs/page.tsx",
  "/customers": "app/(app)/customers/page.tsx",
  "/money": "app/(app)/money/page.tsx",
  "/prices": "app/(app)/prices/page.tsx",
  "/setup": "app/(app)/setup/page.tsx",
  // Help & support goes to the in-app support page (ticket flow),
  // not the public /help page (Dec 26, 2026).
  "/setup/help": "app/(app)/setup/help/page.tsx",
  "/admin": "app/(app)/admin/page.tsx",
};

test("every hamburger menu link resolves to a real page", () => {
  const shell = readFileSync(join(root, "components/shell.tsx"), "utf8");
  for (const [href, page] of Object.entries(MENU_ROUTES)) {
    assert.ok(
      shell.includes(`"${href}"`) || shell.includes(`"${href}#`),
      `shell menu is missing ${href}`,
    );
    assert.ok(existsSync(join(root, page)), `${href} has no page at ${page}`);
  }
});

test("landing and pricing stay public in middleware (Dec 27 + Jan 2 regression)", () => {
  const mw = readFileSync(join(root, "middleware.ts"), "utf8");
  const list = mw.match(/const PUBLIC_PATHS = \[([^\]]+)\]/)?.[1] ?? "";
  for (const p of ['"/"', '"/pricing"', '"/approve"', '"/sign-in"', '"/help"']) {
    assert.ok(list.includes(p), `PUBLIC_PATHS is missing ${p} — logged-out visitors would bounce to /sign-in`);
  }
});
