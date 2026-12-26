// Forgot/reset password flow (Rob, Dec 26, 2026) + password eye
// toggle on every password field.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RESET_REQUEST_NOTICE,
  resetErrorMessage,
  validateNewPassword,
} from "../lib/auth/password-reset";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("validateNewPassword enforces length and match", () => {
  assert.match(validateNewPassword("short", "short") ?? "", /at least 8/);
  assert.match(
    validateNewPassword("longenough1", "longenough2") ?? "",
    /don't match/,
  );
  assert.equal(validateNewPassword("longenough1", "longenough1"), null);
});

test("reset errors are friendly, never raw", () => {
  assert.match(resetErrorMessage("Auth session missing!"), /already used or has expired/);
  assert.match(
    resetErrorMessage("New password should be different from the old password."),
    /current password/,
  );
  assert.doesNotMatch(resetErrorMessage("weird internal boom"), /boom/);
});

test("request notice is anti-enumeration", () => {
  assert.match(RESET_REQUEST_NOTICE, /^If an account uses that email/);
  const auth = read("lib/actions/auth.ts");
  assert.ok(auth.includes("resetPasswordForEmail"));
  assert.ok(auth.includes("RESET_REQUEST_NOTICE"));
  // Only rate limits get named; other errors fall through to notice.
  assert.match(auth, /rate limit\|too many/);
});

test("forgot and reset pages exist and are public in middleware", () => {
  assert.ok(existsSync(join(root, "app/(auth)/forgot-password/page.tsx")));
  assert.ok(existsSync(join(root, "app/(auth)/reset-password/page.tsx")));
  const mw = read("middleware.ts");
  assert.ok(mw.includes('"/forgot-password"'));
  assert.ok(mw.includes('"/reset-password"'));
});

test("sign-in links to forgot-password; callback routes recovery to reset", () => {
  assert.ok(read("app/(auth)/sign-in/page.tsx").includes('href="/forgot-password"'));
  const cb = read("app/(auth)/callback/route.ts");
  assert.ok(cb.includes('type === "recovery" ? "/reset-password"'));
  assert.ok(cb.includes("/forgot-password?error="));
});

test("eye toggle on every password field, non-submitting, labelled", () => {
  for (const page of [
    "app/(auth)/sign-in/page.tsx",
    "app/(auth)/sign-up/page.tsx",
    "app/(auth)/reset-password/page.tsx",
  ]) {
    const src = read(page);
    assert.ok(src.includes("PasswordField"), `${page} missing PasswordField`);
    assert.ok(!src.includes('type="password"'), `${page} still has raw password input`);
  }
  // Reset page has both new + confirm fields.
  const reset = read("app/(auth)/reset-password/page.tsx");
  assert.equal(reset.match(/<PasswordField/g)?.length, 2);
  const field = read("components/password-field.tsx");
  assert.ok(field.includes('type="button"'));
  assert.ok(field.includes('aria-label={visible ? "Hide password" : "Show password"}'));
  assert.ok(field.includes("aria-pressed"));
  const css = read("app/globals.css");
  assert.match(css, /\.password-eye \{[^}]*min-height: 3\.25rem/);
});
