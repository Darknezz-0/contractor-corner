// Guard: customer-facing copy never names providers/models or roadmap
// internals (Rob, Dec 26, 2026: "This says too much to customers").
// Legal pages (privacy/subprocessors/…) and admin are exempt — legal
// must name subprocessors; admin is Rob-only transparency.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const BANNED = /Supabase|OpenAI|GPT-|Vercel|plug in later|swapped in|per-text|configured Advisor model|model not connected|card-payment provider/i;

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}

test("customer components carry no provider/model/roadmap copy", () => {
  const files = [
    ...tsxFiles("components").filter((f) => !f.endsWith("admin.tsx")),
    ...tsxFiles("app/(app)"),
    ...tsxFiles("app/(auth)"),
    "app/help/page.tsx",
  ];
  for (const file of files) {
    // Strip comments — internal notes for Rob are fine, rendered copy is not.
    const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    // Rendered copy only: string literals + JSX text between tags.
    const rendered = [
      ...(source.match(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g) ?? []).filter((q) => !q.includes("/")),
      ...(source.match(/>[^<>{}]+</g) ?? []),
    ].join("\n");
    assert.doesNotMatch(rendered, BANNED, `${file} leaks internal copy`);
  }
});

test("customer state payload carries no model/provider internals", () => {
  const state = readFileSync("lib/actions/state.ts", "utf8");
  assert.doesNotMatch(state, /modelId|displayName: advisor|providerNames/);
});
