// Setup as its own pages (Rob, Dec 26, 2026): landing is a menu
// list only, each section is a real route with a back link, no
// scroll chips, billing deep link points at the billing page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const SECTIONS = ["account", "features", "team", "advisor", "billing", "data", "help"];

test("every Setup section has its own page", () => {
  for (const sec of SECTIONS) {
    const page = join(root, `app/(app)/setup/${sec}/page.tsx`);
    assert.ok(existsSync(page), `/setup/${sec} page missing`);
    assert.ok(
      readFileSync(page, "utf8").includes(`section="${sec}"`),
      `/setup/${sec} does not render its section`,
    );
  }
});

test("Setup landing is menu-only with back links on sections", () => {
  const setup = readFileSync(join(root, "components/setup.tsx"), "utf8");
  assert.ok(!setup.includes("setup-jump"), "scroll chips still present");
  assert.ok(setup.includes('aria-label="Setup sections"'), "menu list missing");
  assert.ok(setup.includes('href="/setup"'), "back link to Setup menu missing");
  for (const sec of SECTIONS) {
    assert.ok(setup.includes(`section === "${sec}"`), `${sec} content not gated to its page`);
  }
});

test("billing and sync deep links use section pages", () => {
  const shell = readFileSync(join(root, "components/shell.tsx"), "utf8");
  assert.ok(shell.includes('"/setup/billing"'), "menu billing link not updated");
  assert.ok(!shell.includes("/setup#billing"), "old billing hash link remains");
  const stripe = readFileSync(join(root, "lib/stripe/subscriptions.ts"), "utf8");
  assert.ok(stripe.includes("/setup/billing?billing=success"));
  assert.ok(stripe.includes("return_url: `${appUrl()}/setup/billing`"));
});
