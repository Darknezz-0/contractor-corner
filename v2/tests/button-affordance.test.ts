// Button affordance (Rob, Dec 29, 2026): outlines barely noticeable,
// app confusing. Primary filled, secondary strong border, 52px targets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
  const block = css.slice(start, css.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]] = m[2];
  return out;
}

test("secondary buttons: AA text and 3:1 border in both themes", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const themes = { dark: vars(css, ":root {"), light: vars(css, ':root[data-theme="light"] {') };
  for (const [name, v] of Object.entries(themes)) {
    assert.ok(contrast(v["--btn-secondary-text"], v["--btn-secondary-bg"]) >= 4.5, `${name} secondary text`);
    assert.ok(contrast(v["--btn-secondary-border"], v["--bg"]) >= 3, `${name} secondary border vs bg`);
    assert.ok(contrast(v["--btn-secondary-border"], v["--surface"]) >= 3, `${name} secondary border vs surface`);
    assert.ok(contrast(v["--chip-border"], v["--bg"]) >= 3, `${name} chip border vs bg`);
    assert.ok(contrast(v["--text"], v["--chip-bg"]) >= 4.5, `${name} chip text`);
  }
});

test("buttons/chips: 2px borders, 52px targets, pressed and focus states", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /\.btn-accent \{[^}]*border: 2px solid var\(--btn-primary-border\)/s);
  assert.match(css, /\.btn-ghost \{[^}]*border: 2px solid var\(--btn-secondary-border\)[^}]*min-height: 3\.25rem/s);
  assert.match(css, /\.filter-btn \{[^}]*border: 2px[^}]*min-height: 3\.25rem/s);
  assert.match(css, /\.jump-btn \{[^}]*border: 2px[^}]*min-height: 3\.25rem/s);
  assert.match(css, /\.btn-accent:active/);
  assert.match(css, /\.btn-ghost:active/);
  assert.match(css, /\.jump-btn:active/);
  assert.match(css, /\.btn-ghost:focus-visible/);
  assert.match(css, /\.cc-nav-btn \{[^}]*min-height: 3\.25rem/s);
});

test("one primary per main screen; labels say what happens", () => {
  const jobs = readFileSync("components/jobs.tsx", "utf8");
  assert.match(jobs, /⚡ Start estimate/);
  assert.match(jobs, /<GhostBtn onClick=\{\(\) => setShowForm/);
  const qe = readFileSync("components/quick-estimates.tsx", "utf8");
  assert.match(qe, /\+ New quick estimate/);
  assert.match(qe, /Open estimate ›/);
  const detail = readFileSync("components/job-detail.tsx", "utf8");
  assert.match(detail, /aria-current=\{activeSection === s\.id/);
});

test("hierarchy: title > section > label; funnel rows; header never truncates", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /\.page-title \{ font-size: 2rem;[^}]*font-weight: 800/);
  assert.match(css, /\.section-title \{\n  font-size: 1\.3125rem !important;[^}]*color: var\(--accent-bright\)/);
  assert.match(css, /\.label \{\n  font-size: 0\.8125rem;[^}]*text-transform: uppercase/);
  assert.match(css, /\.funnel-count \{[^}]*font-size: 1\.75rem/);
  assert.match(css, /\.funnel-row \{[^}]*justify-content: space-between/);
  assert.match(css, /\.cc-header-title \{[^}]*white-space: normal; overflow: visible/);
  assert.match(css, /\.cc-header-sub \{[^}]*white-space: normal; overflow: visible/);
  const admin = readFileSync("components/admin.tsx", "utf8");
  assert.match(admin, /funnel-label/);
  assert.match(admin, /funnel-count/);
});
