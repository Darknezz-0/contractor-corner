import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { customerDeleteBlockedMessage } from "../lib/customer-delete";

test("blocked delete message names the job count and next step", () => {
  assert.equal(
    customerDeleteBlockedMessage(2),
    "Can't delete this customer — they have 2 jobs on file. Delete or archive those jobs first, then delete the customer.",
  );
  assert.match(customerDeleteBlockedMessage(1), /1 job on file/);
});

test("deleteCustomer returns refusal instead of throwing (Next redacts thrown errors in prod)", () => {
  const src = readFileSync(new URL("../lib/actions/customers.ts", import.meta.url), "utf8");
  assert.match(src, /return \{ ok: false as const, error: customerDeleteBlockedMessage/);
  assert.doesNotMatch(src, /throw new Error\("This customer has jobs/);
  assert.match(src, /console\.error\("deleteCustomer:/);
});

test("customers UI surfaces the returned refusal", () => {
  const src = readFileSync(new URL("../components/customers.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(!result\.ok\) \{\s+setError\(result\.error\)/);
});

test("opening edit/new customer clears stale error banner", () => {
  const src = readFileSync(new URL("../components/customers.tsx", import.meta.url), "utf8");
  assert.match(src, /onClick=\{\(\) => \{ setError\(null\); setNotice\(null\); setShowForm\(false\); setEditing\(c\); \}\}/);
});

test("customer detail lists jobs with tap-through and new-job button", () => {
  const src = readFileSync(new URL("../components/customers.tsx", import.meta.url), "utf8");
  assert.match(src, /Their jobs/);
  assert.match(src, /router\.push\(`\/jobs\/\$\{j\.id\}`\)/);
  assert.match(src, /\+ New job for this customer/);
  const jobs = readFileSync(new URL("../components/jobs.tsx", import.meta.url), "utf8");
  assert.match(jobs, /presetCustomerId/);
});

test("saveCustomer returns friendly errors instead of throwing", () => {
  const src = readFileSync(new URL("../lib/actions/customers.ts", import.meta.url), "utf8");
  assert.match(src, /saveCustomer: update failed/);
  assert.doesNotMatch(src, /throw dbError\("Saving the customer"/);
});
