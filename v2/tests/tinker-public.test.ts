// Guard: Tinker bubble loads on public pages only — never on
// signed-in app screens with customer jobs or money (Dec 28, 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync("components/tinker-public.tsx", "utf8");

test("allowlist covers home, pricing, help, legal", () => {
  for (const p of ["/", "/pricing", "/help", "/privacy", "/terms"]) {
    assert.ok(source.includes(`"${p}"`), `missing ${p}`);
  }
});

test("allowlist excludes app, auth, and money routes", () => {
  for (const p of [
    "/jobs",
    "/customers",
    "/money",
    "/estimates",
    "/setup",
    "/admin",
    "/sign-in",
    "/sign-up",
    "/onboarding",
  ]) {
    assert.ok(!source.includes(`"${p}"`), `must not allow ${p}`);
  }
});

test("both embed scripts are defer-loaded", () => {
  assert.ok(source.includes("https://cdn.botpress.cloud/webchat/v3.6/inject.js"));
  assert.ok(
    source.includes(
      "https://files.bpcontent.cloud/2026/12/28/08/20261228082929-F7XQ8DPP.js",
    ),
  );
  assert.equal((source.match(/<script\s+defer/g) ?? []).length, 2);
});

test("animated avatar: states, brand ring, reduced motion", () => {
  for (const needle of [
    "fnd-bot-bob",
    "fnd-bot-talk",
    "fnd-bot-open",
    "fnd-bot-typing",
    "fnd-bot-talking",
    "webchat:opened",
    "webchat:closed",
    "prefers-reduced-motion",
    ".bpHeaderContentAvatarImage",
    ".bpFabWrapper .bpFab",
  ]) {
    assert.ok(source.includes(needle), `missing ${needle}`);
  }
});

test("Punch List Pete name, avatar, description wired", () => {
  for (const needle of [
    "Punch List Pete",
    "https://fieldndesk.com/pete-avatar.svg",
    "botName: PETE_NAME",
    "fabImage: PETE_AVATAR_URL",
  ]) {
    assert.ok(source.includes(needle), `missing ${needle}`);
  }
});
