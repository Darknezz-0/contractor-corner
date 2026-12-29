// Ops workstream A (Dec 26, 2026): backups, cron auth fail-closed,
// health env presence, error-alert rate limit, Resend webhook signature.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BACKUP_TABLES,
  backupPath,
  backupsToPrune,
  cronAuthDecision,
  envPresence,
  parseBackupExport,
  shouldSendErrorAlert,
  verifyResendSignature,
} from "../lib/ops-core";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("cron auth: secret set means only exact Bearer passes", () => {
  assert.equal(cronAuthDecision({ secret: "s3", authorization: "Bearer s3", isAdmin: false }).ok, true);
  assert.equal(cronAuthDecision({ secret: "s3", authorization: "Bearer nope", isAdmin: true }).ok, false);
  assert.equal(cronAuthDecision({ secret: "s3", authorization: null, isAdmin: true }).ok, false);
});

test("cron auth: no secret means admin-only, never public", () => {
  assert.equal(cronAuthDecision({ secret: undefined, authorization: null, isAdmin: true }).ok, true);
  const denied = cronAuthDecision({ secret: undefined, authorization: "Bearer anything", isAdmin: false });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, "cron_secret_not_set");
});

test("both cron routes use the fail-closed decision", () => {
  for (const p of ["app/api/cron/backup/route.ts", "app/api/cron/trial-reminders/route.ts"]) {
    assert.ok(read(p).includes("cronAuthDecision"), p);
  }
  const vercel = JSON.parse(read("vercel.json"));
  assert.deepEqual(
    vercel.crons.map((c: { path: string }) => c.path).sort(),
    ["/api/cron/backup", "/api/cron/trial-reminders"],
  );
});

test("backup tables cover the live public schema list", () => {
  assert.equal(BACKUP_TABLES.length, 29);
  assert.ok(BACKUP_TABLES.includes("workspaces"));
  assert.ok(BACKUP_TABLES.includes("system_events"));
});

test("backup path and retention keep newest 14 daily files", () => {
  assert.equal(backupPath(new Date("2026-12-26T08:00:00Z")), "daily/2026-12-26.json");
  const names = Array.from({ length: 20 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}.json`);
  names.push("notes.txt");
  const prune = backupsToPrune(names);
  assert.equal(prune.length, 6);
  assert.ok(prune.includes("daily/2026-12-01.json"));
  assert.ok(!prune.includes("daily/2026-12-20.json"));
});

test("backup export parses and count mismatch is caught", () => {
  const good = JSON.stringify({
    version: 1, created_at: "2026-12-26T08:00:00Z", source: "test",
    counts: { jobs: 2 }, tables: { jobs: [{ id: 1 }, { id: 2 }] },
  });
  assert.equal(parseBackupExport(good).counts.jobs, 2);
  const bad = JSON.stringify({
    version: 1, created_at: "2026-12-26T08:00:00Z", source: "test",
    counts: { jobs: 5 }, tables: { jobs: [{ id: 1 }] },
  });
  assert.throws(() => parseBackupExport(bad), /count mismatch/);
  assert.throws(() => parseBackupExport("not json"), /not valid JSON/);
});

test("health env presence reports booleans only", () => {
  const env = envPresence({ CRON_SECRET: "x", RESEND_API_KEY: "" });
  assert.equal(env.CRON_SECRET, true);
  assert.equal(env.RESEND_API_KEY, false);
  assert.ok(Object.values(env).every((v) => typeof v === "boolean"));
});

test("error alert rate limit: one per hour", () => {
  const now = 1_000_000_000;
  assert.equal(shouldSendErrorAlert({ lastAlertAt: null, now }), true);
  assert.equal(shouldSendErrorAlert({ lastAlertAt: now - 1000, now }), false);
  assert.equal(shouldSendErrorAlert({ lastAlertAt: now - 61 * 60 * 1000, now }), true);
});

test("resend webhook signature verifies and rejects tampering", () => {
  const secret = "whsec_" + Buffer.from("test-signing-key").toString("base64");
  const body = JSON.stringify({ type: "email.bounced", data: { to: ["a@b.com"] } });
  const ts = "1798270000";
  const sig = createHmac("sha256", Buffer.from("test-signing-key"))
    .update(`msg_1.${ts}.${body}`).digest("base64");
  const base = { secret, svixId: "msg_1", svixTimestamp: ts, body, nowSeconds: Number(ts) };
  assert.equal(verifyResendSignature({ ...base, svixSignature: `v1,${sig}` }), true);
  assert.equal(verifyResendSignature({ ...base, svixSignature: "v1,AAAA" }), false);
  assert.equal(verifyResendSignature({ ...base, svixSignature: null }), false);
  assert.equal(
    verifyResendSignature({ ...base, svixSignature: `v1,${sig}`, nowSeconds: Number(ts) + 3600 }),
    false,
  );
});

test("resend webhook: unconfigured answers 200 validation-only, configured enforces signature", () => {
  const route = read("app/api/webhooks/resend/route.ts");
  // No 503 chicken-and-egg: Resend must get 2xx to create the webhook
  // that issues the secret in the first place.
  assert.ok(!route.includes("webhook_not_configured"));
  assert.ok(!route.includes("503"));
  const unconfigured = route.slice(route.indexOf("if (!secret)"), route.indexOf("const body"));
  assert.ok(unconfigured.includes("configured: false"));
  // Validation only: body unread, nothing processed or logged pre-secret.
  assert.ok(!unconfigured.includes("req.text"));
  assert.ok(!unconfigured.includes("logSystemEvent"));
  assert.ok(!unconfigured.includes("JSON.parse"));
  // Once the secret exists, signature verification still gates logging.
  assert.ok(route.indexOf("verifyResendSignature") < route.indexOf("logSystemEvent({"));
  assert.ok(route.includes('{ error: "bad_signature" }, { status: 401 }'));
});
