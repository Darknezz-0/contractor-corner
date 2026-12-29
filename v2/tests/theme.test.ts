// Light/dark mode + heading icons (Rob, Dec 28, 2026).
// Black/gold dark is the default; light is opt-in and persists.
// Heading slanted line replaced by small matching icons.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  resolveTheme,
  nextTheme,
  themeToggleLabel,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
} from "../lib/theme";
import { headingIconForTitle } from "../lib/heading-icons";

test("dark black/gold is the default; only a saved light choice opts in", () => {
  assert.equal(resolveTheme(null), "dark");
  assert.equal(resolveTheme(undefined), "dark");
  assert.equal(resolveTheme("dark"), "dark");
  assert.equal(resolveTheme("system"), "dark");
  assert.equal(resolveTheme("light"), "light");
  assert.equal(nextTheme("dark"), "light");
  assert.equal(nextTheme("light"), "dark");
  assert.equal(themeToggleLabel("dark"), "Switch to light mode");
  assert.equal(themeToggleLabel("light"), "Switch to dark mode");
  assert.match(THEME_INIT_SCRIPT, new RegExp(THEME_STORAGE_KEY));
  assert.match(THEME_INIT_SCRIPT, /"light"\?"light":"dark"/);
});

function luminance(hex: string): number {
  const c = hex.replace("#", "");
  const rgb = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  const lin = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function vars(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `missing ${selector}`);
  const block = css.slice(start, css.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]] = m[2];
  return out;
}

test("both themes clear AA 4.5:1 for text pairs", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const themes = {
    dark: vars(css, ":root {"),
    light: vars(css, ':root[data-theme="light"] {'),
  };
  for (const [name, v] of Object.entries(themes)) {
    for (const bg of ["--bg", "--surface", "--surface2", "--inset"]) {
      for (const fg of ["--text", "--dim", "--accent-bright", "--red", "--green", "--warn"]) {
        assert.ok(
          contrast(v[fg], v[bg]) >= 4.5,
          `${name} ${fg} on ${bg} = ${contrast(v[fg], v[bg]).toFixed(2)}`,
        );
      }
    }
    assert.ok(contrast(v["--accent-text"], v["--accent"]) >= 4.5, `${name} accent pair`);
  }
  // Brand stays: dark bg near-black, light bg warm paper.
  assert.equal(themes.dark["--bg"], "#050505");
  assert.equal(themes.light["--bg"], "#f7f3e8");
});

test("toggle is wired in shell and on public screens, persists locally", () => {
  const shell = readFileSync("components/shell.tsx", "utf8");
  const layout = readFileSync("app/layout.tsx", "utf8");
  const toggle = readFileSync("components/theme-toggle.tsx", "utf8");
  assert.match(shell, /<ThemeToggle \/>/);
  assert.match(layout, /<ThemeToggle floating \/>/);
  assert.match(layout, /data-theme="dark"/);
  assert.match(toggle, /localStorage\.setItem\(THEME_STORAGE_KEY/);
  assert.doesNotMatch(toggle, /OpenAI|Supabase|GPT-/);
});

test("heading icons match the heading; slanted line is gone", () => {
  assert.equal(headingIconForTitle("Jobs"), "briefcase");
  assert.equal(headingIconForTitle("Customers"), "users");
  assert.equal(headingIconForTitle("Quick estimates"), "calculator");
  assert.equal(headingIconForTitle("Money"), "money");
  assert.equal(headingIconForTitle("Price book"), "tag");
  assert.equal(headingIconForTitle("Setup"), "gear");
  assert.equal(headingIconForTitle("Photos"), "camera");
  assert.equal(headingIconForTitle("Invoices & payments"), "money");
  const css = readFileSync("app/globals.css", "utf8");
  assert.doesNotMatch(css, /\.page-title::before|\.section-title::before|\.job-title::before/);
  assert.match(css, /\.heading-icon \{[^}]*width: 1\.25rem/);
  const jobs = readFileSync("components/jobs.tsx", "utf8");
  assert.match(jobs, /HeadingIcon icon="briefcase" \/>Jobs/);
  const qe = readFileSync("components/quick-estimates.tsx", "utf8");
  assert.match(qe, /HeadingIcon icon="calculator" \/>Quick estimates/);
});

test("quick estimate photo buttons say camera vs gallery plainly", () => {
  const qe = readFileSync("components/quick-estimates.tsx", "utf8");
  assert.match(qe, /Take a photo/);
  assert.match(qe, /Choose photos from gallery/);
  assert.match(qe, /capture="environment"/);
  // Gallery input: multiple, and no capture forcing the camera.
  const gallery = qe.match(/aria-label="Choose estimate photos from gallery"/);
  assert.ok(gallery);
});

test("unpriced draft lines flagged; suggested ranges marked office check", () => {
  const qe = readFileSync("components/quick-estimates.tsx", "utf8");
  assert.match(qe, /needs a price/);
  assert.match(qe, /suggested .*office check/);
  assert.match(qe, /office approves before anything goes to a customer/);
});
