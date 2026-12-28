// Job page maneuverability (Rob, Dec 28, 2026): endless scroll,
// options hard to find. Guards: one-row sticky chip rail (no
// wrapping), scrollspy active chip, secondary sections collapsed
// by default, jump opens the section, theme vars only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const detail = readFileSync(new URL("../components/job-detail.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

test("chip rail is one sticky row that scrolls sideways, never wraps", () => {
  assert.match(css, /\.jump-nav \{[^}]*position: sticky/);
  assert.match(css, /\.jump-rail \{[^}]*flex-wrap: nowrap/);
  assert.match(css, /\.jump-rail \{[^}]*overflow-x: auto/);
  assert.doesNotMatch(detail, /jump-nav[\s\S]{0,200}row-wrap/);
});

test("active chip is highlighted and tracked by scrollspy", () => {
  assert.match(detail, /IntersectionObserver/);
  assert.match(detail, /jump-btn-active/);
  assert.match(css, /\.jump-btn-active \{[^}]*background: var\(--accent\)/);
});

test("secondary sections start collapsed; primary stay open", () => {
  for (const id of ["texts", "details", "history", "manage"]) {
    assert.match(detail, new RegExp(`isOpen\\("${id}", false\\)`), `${id} collapsed by default`);
  }
  for (const id of ["estimate", "photos", "notes"]) {
    assert.match(detail, new RegExp(`isOpen\\("${id}", true\\)`), `${id} open by default`);
  }
});

test("tapping a chip opens its section before scrolling", () => {
  assert.match(detail, /const jumpTo = \(id: string\) => \{\s*setSectionOpen\(id, true\)/);
});

test("collapsed sections stay mounted so forms survive", () => {
  assert.match(detail, /hidden=\{!open\}/);
  assert.match(detail, /aria-expanded=\{open\}/);
});

test("rail and section headers use theme vars, both themes", () => {
  const block = css.slice(css.indexOf(".jump-nav {"), css.indexOf(".job-title {"));
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}/, "no hard-coded colors in job nav CSS");
});
