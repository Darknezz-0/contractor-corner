import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TRANSITIONS } from "../lib/db/helpers";

test("status can step back and cancel — mistakes aren't locked in", () => {
  assert.ok(TRANSITIONS.quoted.includes("lead"));
  assert.ok(TRANSITIONS.done.includes("in_progress"));
  assert.ok(TRANSITIONS.in_progress.includes("cancelled"));
  assert.ok(TRANSITIONS.done.includes("cancelled"));
  assert.ok(TRANSITIONS.cancelled.includes("lead"));
  // money stages stay guarded
  assert.ok(!TRANSITIONS.paid.includes("cancelled"));
  assert.ok(!TRANSITIONS.invoiced.includes("cancelled"));
});

test("jobs list is not estimate-gated", () => {
  const src = readFileSync(new URL("../components/jobs.tsx", import.meta.url), "utf8");
  assert.match(src, /Open job/);
  assert.match(src, /Edit details/);
  assert.match(src, /section=details/);
});

test("job detail exposes actions, duplicate and estimate reset", () => {
  const src = readFileSync(new URL("../components/job-detail.tsx", import.meta.url), "utf8");
  for (const label of ["Job actions", "Duplicate job", "Archive", "Delete…", "Changed your mind?", "Reset estimate", "Job status"]) {
    assert.ok(src.includes(label), label);
  }
  const jobs = readFileSync(new URL("../lib/actions/jobs.ts", import.meta.url), "utf8");
  assert.match(jobs, /export async function duplicateJob/);
  const items = readFileSync(new URL("../lib/actions/items.ts", import.meta.url), "utf8");
  assert.match(items, /export async function resetEstimate/);
  assert.match(items, /already has an invoice/);
});
