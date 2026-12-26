// System logs (Rob, Dec 26, 2026): sanitizer never lets secrets into
// system_events, key paths are wired, admin tab is gated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  sanitizeLogDetail,
  sanitizeLogMessage,
  SYSTEM_EVENT_TYPES,
} from "../lib/system-log-core";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("sanitizer redacts keys, tokens, passwords, JWTs", () => {
  const msg = sanitizeLogMessage(
    "fail sk_test_abc123XYZ Bearer abc.def password=hunter2 token: xyz " +
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart",
  );
  assert.ok(!msg.includes("abc123XYZ"));
  assert.ok(!msg.includes("hunter2"));
  assert.ok(!msg.includes("eyJhbGci"));
  assert.ok(msg.includes("[redacted]"));
});

test("detail drops secret-named keys and nested objects", () => {
  const d = sanitizeLogDetail({
    plan: "monthly", ticketId: 3, password: "x", apiKey: "y",
    nested: { a: 1 }, list: [1],
  });
  assert.deepEqual(d, { plan: "monthly", ticketId: 3 });
});

test("migration locks table with RLS and no client policies", () => {
  const sql = read("supabase/migrations/0015_system_events.sql");
  assert.match(sql, /create table if not exists public\.system_events/);
  assert.match(sql, /enable row level security/);
  assert.ok(!/create policy/i.test(sql));
});

test("key paths log events", () => {
  const cases: [string, string][] = [
    ["lib/actions/auth.ts", "signup"],
    ["lib/actions/auth.ts", "password_reset_requested"],
    ["lib/actions/session.ts", "business_created"],
    ["lib/actions/billing.ts", "trial_started"],
    ["lib/actions/billing.ts", "checkout_failed"],
    ["lib/actions/support.ts", "support_ticket"],
    ["lib/actions/admin.ts", "admin_action"],
    ["app/api/stripe/webhook/route.ts", "subscription_event"],
  ];
  for (const [file, type] of cases) {
    assert.ok(read(file).includes(`"${type}"`), `${file} logs ${type}`);
    assert.ok((SYSTEM_EVENT_TYPES as readonly string[]).includes(type));
  }
});

test("system logs admin action is gated and tab exists", () => {
  const admin = read("lib/actions/admin.ts");
  const fn = admin.slice(admin.indexOf("export async function getSystemLogs"));
  assert.match(fn, /await requireAdmin\(\)/);
  assert.ok(read("components/admin.tsx").includes('"System Logs"'));
});
