// Solo preset dead end (Chris/Rob, Dec 26, 2026): chose Solo, but
// the Getting Started checklist said name business / add employee /
// add customer while Solo hides team invites — no way to add the
// employee. Checklist now adapts to the team feature, and solo can
// switch to a team in one tap from the checklist or Setup > Team.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { presetForSize, withTeamEnabled } from "../lib/features";
import { gettingStartedKeys } from "../lib/solo-flow";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("one checklist: five steps solo, invite added for team", () => {
  assert.deepEqual(gettingStartedKeys(false), [
    "business",
    "prices",
    "estimate",
    "send",
    "invoice",
  ]);
  assert.ok(!gettingStartedKeys(false).includes("teammate"));
  assert.deepEqual(gettingStartedKeys(true), [
    "business",
    "teammate",
    "prices",
    "estimate",
    "send",
    "invoice",
  ]);
});

test("one-tap team switch turns on team + approvals, keeps other toggles", () => {
  const solo = { ...presetForSize("solo"), scheduling: false, moneyView: false };
  const team = withTeamEnabled(solo);
  assert.equal(team.team, true);
  assert.equal(team.approvals, true);
  // Owner's other choices are not reset by the switch.
  assert.equal(team.scheduling, false);
  assert.equal(team.moneyView, false);
  assert.equal(team.priceBook, solo.priceBook);
});

test("checklist keys off the team feature and offers the one-tap switch", () => {
  const jobs = read("components/jobs.tsx");
  assert.ok(jobs.includes("gettingStartedKeys(teamEnabled)"));
  assert.ok(jobs.includes("state?.features.team"));
  assert.ok(jobs.includes("withTeamEnabled(state.features)"));
  assert.ok(jobs.includes('businessSize: "small_team"'));
  assert.ok(jobs.includes('onGoTab("/setup/team")'));
  // No dead-end copy: solo is told no teammate is needed, price unchanged.
  assert.ok(jobs.includes("no teammate is needed"));
  assert.ok(jobs.includes("change the price"));
});

test("Setup Team is always listed and solo gets the one-tap card", () => {
  const setup = read("components/setup.tsx");
  assert.ok(!setup.includes('if (sec.id === "team") return !!state?.features.team'));
  assert.ok(setup.includes('section === "team" && !state.features.team'));
  assert.ok(setup.includes("Add a teammate — turn on team invites"));
  assert.ok(setup.includes("withTeamEnabled(state.features)"));
});

test("onboarding next steps branch on Solo (no invite-crew step)", () => {
  const onb = read("components/onboarding.tsx");
  assert.ok(onb.includes('const solo = businessSize === "solo"'));
  assert.ok(onb.includes("1. Start your first estimate"));
  assert.ok(onb.includes("Setup → Team &amp; invite code turns team invites on"));
});
