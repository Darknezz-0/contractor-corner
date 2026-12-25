import { test } from "node:test";
import assert from "node:assert/strict";
import { errText } from "../lib/helpers";

test("errText never surfaces raw Next production digest text", () => {
  const raw = new Error(
    "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details. A digest property is included on this error instance which may provide additional details about the nature of the error.",
  );
  assert.equal(errText(raw), "Something went wrong. Please try again.");
});

test("errText passes through plain friendly messages", () => {
  assert.equal(
    errText(new Error("That invite code doesn't match any business.")),
    "That invite code doesn't match any business.",
  );
  assert.equal(errText("nope"), "Something went wrong. Please try again.");
  assert.equal(errText(new Error("")), "Something went wrong. Please try again.");
});
