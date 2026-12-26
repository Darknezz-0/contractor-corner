// Abuse/rate limits + photo EXIF + deletion cascade + export
// completeness (Dec 26, 2026 launch workstream B).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RATE_BUCKETS,
  advisorGlobalCeiling,
  globalCeilingState,
  isRateLimited,
} from "../lib/rate-limit-core";
import { sanitizePhoto, sniffPhotoMime } from "../lib/photo-sanitize";
import { chunkKeys, shouldCleanStripeCustomer } from "../lib/deletion-core";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// --- Rate limit policy -------------------------------------------------

test("buckets cover signup, reset, invite, support, advisor burst", () => {
  for (const name of [
    "signup_ip", "signup_email", "reset_email", "reset_ip",
    "invite_fail", "support_workspace", "advisor_burst",
  ] as const) {
    assert.ok(RATE_BUCKETS[name].limit > 0, name);
    assert.ok(RATE_BUCKETS[name].windowSeconds > 0, name);
    assert.ok(RATE_BUCKETS[name].message.length > 10, name);
  }
  assert.equal(isRateLimited("invite_fail", 9), false);
  assert.equal(isRateLimited("invite_fail", 10), true);
});

test("global Advisor ceiling: default, env override, 80%/100% states", () => {
  assert.equal(advisorGlobalCeiling({} as unknown as NodeJS.ProcessEnv), 5000);
  assert.equal(
    advisorGlobalCeiling({ ADVISOR_GLOBAL_MONTHLY_CEILING: "100" } as unknown as NodeJS.ProcessEnv),
    100,
  );
  assert.equal(globalCeilingState(79, 100), "ok");
  assert.equal(globalCeilingState(80, 100), "alert");
  assert.equal(globalCeilingState(100, 100), "blocked");
});

test("rate limits are wired into auth, invite, support, advisor", () => {
  const auth = read("lib/actions/auth.ts");
  assert.ok(auth.includes('takeRateLimit("signup_ip"'));
  assert.ok(auth.includes('takeRateLimit("reset_email"'));
  assert.ok(read("lib/actions/session.ts").includes('rateLimitBlocked("invite_fail"'));
  assert.ok(read("lib/actions/support.ts").includes('takeRateLimit("support_workspace"'));
  const usage = read("lib/advisor/usage.ts");
  assert.ok(usage.includes("checkBurstAndGlobalCeiling"));
  assert.ok(usage.includes("advisor_global_ceiling"));
  // Blocked attempts log to system_events.
  assert.ok(read("lib/rate-limit.ts").includes('"rate_limited"'));
  assert.ok(read("supabase/migrations/0016_rate_limits.sql").includes("rate_limit_hits"));
});

// --- Photo EXIF stripping ----------------------------------------------

function jpegWithGpsExif(): Uint8Array {
  // SOI, APP0 JFIF, APP1 EXIF carrying a GPS payload marker, DQT-ish
  // segment kept, SOS + scan data + EOI.
  const gps = new TextEncoder().encode("Exif\0\0GPSLatitude 39.0997 GPSLongitude -94.5786");
  const app1 = [0xff, 0xe1, 0, gps.length + 2, ...gps];
  const app0 = [0xff, 0xe0, 0, 16, ...new TextEncoder().encode("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const dqt = [0xff, 0xdb, 0, 5, 0, 16, 16];
  const sos = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x7f, 0x11, 0x22, 0xff, 0xd9];
  return new Uint8Array([0xff, 0xd8, ...app0, ...app1, ...dqt, ...sos]);
}

test("JPEG: EXIF/GPS segment stripped, image segments kept", () => {
  const input = jpegWithGpsExif();
  assert.equal(sniffPhotoMime(input), "image/jpeg");
  const { bytes, mimeType } = sanitizePhoto(input, "image/jpeg");
  assert.equal(mimeType, "image/jpeg");
  const text = new TextDecoder("latin1").decode(bytes);
  assert.ok(!text.includes("GPSLatitude"), "GPS must be gone");
  assert.ok(!text.includes("Exif"), "EXIF must be gone");
  assert.ok(text.includes("JFIF"), "JFIF header kept");
  assert.ok(bytes.length < input.length);
  assert.deepEqual([...bytes.slice(-2)], [0xff, 0xd9], "EOI kept");
});

test("PNG: eXIf and text chunks stripped", () => {
  const chunk = (type: string, data: number[]) => {
    const len = data.length;
    return [
      (len >> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255,
      ...new TextEncoder().encode(type), ...data, 0, 0, 0, 0, // CRC (not checked)
    ];
  };
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", new Array(13).fill(0)),
    ...chunk("eXIf", [...new TextEncoder().encode("GPSDATA")]),
    ...chunk("tEXt", [...new TextEncoder().encode("Comment\0secret place")]),
    ...chunk("IDAT", [1, 2, 3]),
    ...chunk("IEND", []),
  ]);
  const { bytes } = sanitizePhoto(png, "image/png");
  const text = new TextDecoder("latin1").decode(bytes);
  assert.ok(!text.includes("GPSDATA"));
  assert.ok(!text.includes("secret place"));
  assert.ok(text.includes("IHDR") && text.includes("IDAT") && text.includes("IEND"));
});

test("WebP: EXIF chunk dropped, RIFF size fixed, VP8X flags cleared", () => {
  const chunk = (type: string, data: number[]) => {
    const pad = data.length % 2 ? [0] : [];
    return [
      ...new TextEncoder().encode(type),
      data.length & 255, (data.length >> 8) & 255, 0, 0,
      ...data, ...pad,
    ];
  };
  const vp8x = chunk("VP8X", [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // EXIF+XMP flags
  const exif = chunk("EXIF", [...new TextEncoder().encode("GPSHERE!")]);
  const vp8 = chunk("VP8 ", [1, 2, 3, 4]);
  const body = [...new TextEncoder().encode("WEBP"), ...vp8x, ...exif, ...vp8];
  const riffSize = body.length;
  const webp = new Uint8Array([
    ...new TextEncoder().encode("RIFF"),
    riffSize & 255, (riffSize >> 8) & 255, 0, 0,
    ...body,
  ]);
  const { bytes } = sanitizePhoto(webp, "image/webp");
  const text = new TextDecoder("latin1").decode(bytes);
  assert.ok(!text.includes("GPSHERE"));
  assert.ok(text.includes("VP8 "));
  const declared = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24);
  assert.equal(declared, bytes.length - 8);
  // VP8X flags byte (offset 12 header + 8 chunk header) cleared.
  assert.equal(bytes[20] & 0x0c, 0);
});

test("photo type spoofing is rejected", () => {
  const notImage = new TextEncoder().encode("<?php echo 1; ?>");
  assert.equal(sniffPhotoMime(notImage), null);
  assert.throws(() => sanitizePhoto(notImage, "image/jpeg"), /doesn't look like/);
  assert.throws(() => sanitizePhoto(jpegWithGpsExif(), "image/png"), /doesn't match/);
});

test("both upload paths sanitize server-side", () => {
  assert.ok(read("app/api/photos/upload/route.ts").includes("sanitizePhoto"));
  assert.ok(read("lib/db/helpers.ts").includes("sanitizePhoto"));
});

// --- Deletion cascade ---------------------------------------------------

test("Stripe cleanup only ever runs with a test key + customer", () => {
  assert.equal(shouldCleanStripeCustomer("sk_test_123", "cus_1"), true);
  assert.equal(shouldCleanStripeCustomer("sk_live_123", "cus_1"), false);
  assert.equal(shouldCleanStripeCustomer(undefined, "cus_1"), false);
  assert.equal(shouldCleanStripeCustomer("sk_test_123", null), false);
  assert.deepEqual(chunkKeys(["a", "b", "c"], 2), [["a", "b"], ["c"]]);
});

test("deletion cascade removes storage, tickets, scrubs events", () => {
  const account = read("lib/actions/account.ts");
  assert.ok(account.includes("removeMany"));
  assert.ok(account.includes('from("support_tickets").delete()'));
  assert.ok(account.includes("actor_email: null"));
  assert.ok(account.includes("shouldCleanStripeCustomer"));
  assert.ok(account.includes("deleteUser"));
});

// --- Export completeness ------------------------------------------------

test("full export covers every business table + photo files", () => {
  const src = read("lib/export-tables.ts") + read("lib/actions/export-full.ts");
  for (const table of [
    "customers", "jobs", "line_items", "costs", "invoices", "payments",
    "ledger_entries", "photos", "documents", "price_books",
    "price_book_items", "job_events", "voice_notes", "client_updates",
    "advisor_alerts", "support_tickets",
  ]) {
    assert.ok(src.includes(`"${table}"`), table);
  }
  assert.ok(src.includes("photoFiles"));
  assert.ok(src.includes("delete business.invite_code"));
  assert.ok(read("app/api/export/route.ts").includes('"full"'));
});
