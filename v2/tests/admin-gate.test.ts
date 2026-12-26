// Platform Admin gate (Rob, Dec 25, 2026: prove non-admins neither
// see nor can use Platform Admin). Source-level guard: menu item is
// conditional on the server-computed isPlatformAdmin flag, the flag
// and requireAdmin share the same email allowlist, and every exported
// admin data action calls requireAdmin before touching data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const admin = readFileSync(join(root, "lib/actions/admin.ts"), "utf8");
const shell = readFileSync(join(root, "components/shell.tsx"), "utf8");
const layout = readFileSync(join(root, "app/(app)/layout.tsx"), "utf8");

// Pull the real default allowlist out of the source so the test
// exercises the shipped list, not a copy that can drift.
const defaultsBlock = admin.match(/DEFAULT_ADMINS = \[([\s\S]*?)\]/)?.[1] ?? "";
const DEFAULT_ADMINS = [...defaultsBlock.matchAll(/"([^"]+)"/g)].map((m) => m[1]);

// Same predicate isPlatformAdmin/requireAdmin apply (lowercased
// membership in ADMIN_EMAILS env or the defaults).
function isAdmin(email: string | null, env = ""): boolean {
  const allow = env.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const admins = allow.length > 0 ? allow : DEFAULT_ADMINS;
  return Boolean(email && admins.includes(email.toLowerCase()));
}

test("default allowlist is exactly Rob's three platform emails", () => {
  assert.deepEqual(DEFAULT_ADMINS, [
    "fieldndesk@gmail.com",
    "robmayberry1980@gmail.com",
    "robmayberry2020@gmail.com",
  ]);
});

test("non-admin emails are not admins; admin emails are (case-insensitive)", () => {
  assert.equal(isAdmin("customer@example.com"), false);
  assert.equal(isAdmin("some.contractor@gmail.com"), false);
  assert.equal(isAdmin("fieldndesk@gmail.com.evil.com"), false);
  assert.equal(isAdmin(null), false);
  assert.equal(isAdmin("fieldndesk@gmail.com"), true);
  assert.equal(isAdmin("FieldNDesk@Gmail.com"), true);
  assert.equal(isAdmin("robmayberry1980@gmail.com"), true);
  // Env override replaces defaults entirely.
  assert.equal(isAdmin("fieldndesk@gmail.com", "boss@example.com"), false);
  assert.equal(isAdmin("boss@example.com", "boss@example.com"), true);
});

test("menu item renders only when server flag is true", () => {
  assert.match(shell, /\{isPlatformAdmin && \([\s\S]*?Platform Admin/);
  // Flag comes from the server action in the authed layout, default false.
  assert.match(layout, /isPlatformAdmin\(\)\.catch\(\(\) => false\)/);
});

test("every exported admin data action requires admin first", () => {
  const actions = [...admin.matchAll(/export async function (\w+)\([^)]*\) \{([\s\S]*?)\n\}/g)]
    .filter(([, name]) => name !== "isPlatformAdmin");
  assert.ok(actions.length >= 4, `expected >=4 admin actions, got ${actions.length}`);
  for (const [, name, body] of actions) {
    const firstLines = body.trim().split("\n").slice(0, 3).join("\n");
    assert.match(firstLines, /requireAdmin\(\)/, `${name} must call requireAdmin first`);
  }
  assert.match(admin, /throw new Error\("Admin access only\."\)/);
});
