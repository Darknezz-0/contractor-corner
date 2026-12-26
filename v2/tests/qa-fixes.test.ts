// QA pass Dec 26, 2026 regression tests:
// - claimBusiness is platform-admin only (isAdminEmail gate)
// - robots.txt/sitemap exist and keep authed routes out
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isAdminEmail } from "../lib/platform-admin";
import robotsModule from "../app/robots";
import sitemapModule from "../app/sitemap";

// tests/ is CommonJS: default exports arrive wrapped.
const robots = (robotsModule as { default?: typeof robotsModule }).default ?? robotsModule;
const sitemap = (sitemapModule as { default?: typeof sitemapModule }).default ?? sitemapModule;

const root = join(import.meta.dirname, "..");

test("isAdminEmail: defaults, env override, case/space tolerant", () => {
  assert.equal(isAdminEmail("fieldndesk@gmail.com", {}), true);
  assert.equal(isAdminEmail(" RobMayberry1980@Gmail.com ", {}), true);
  assert.equal(isAdminEmail("stranger@example.com", {}), false);
  assert.equal(isAdminEmail(null, {}), false);
  assert.equal(isAdminEmail(undefined, {}), false);
  assert.equal(
    isAdminEmail("fieldndesk@gmail.com", { ADMIN_EMAILS: "a@b.com" }),
    false,
  );
  assert.equal(isAdminEmail("a@b.com", { ADMIN_EMAILS: "a@b.com, c@d.com" }), true);
});

test("claimBusiness and claimable offer are admin-gated in source", () => {
  const session = readFileSync(join(root, "lib/actions/session.ts"), "utf8");
  assert.match(session, /isAdminEmail\(user\.email\)/);
  assert.match(session, /if \(!isAdminEmail\(userEmail\)\)/);
});

test("robots allows public pages, disallows app/api, links sitemap", () => {
  const r = robots();
  const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
  assert.ok(rule);
  const disallow = [rule.disallow ?? []].flat();
  assert.ok(disallow.includes("/api/"));
  assert.ok(disallow.includes("/admin"));
  assert.equal(r.sitemap, "https://fieldndesk.com/sitemap.xml");
});

test("sitemap lists only public pages", () => {
  const urls = sitemap().map((e) => e.url);
  assert.ok(urls.includes("https://fieldndesk.com/help"));
  assert.ok(urls.includes("https://fieldndesk.com/privacy"));
  assert.ok(!urls.some((u) => u.includes("/jobs") || u.includes("/admin")));
});

test("middleware lets crawlers reach robots.txt and sitemap.xml", () => {
  const mw = readFileSync(join(root, "middleware.ts"), "utf8");
  assert.match(mw, /"\/robots\.txt"/);
  assert.match(mw, /"\/sitemap\.xml"/);
});
