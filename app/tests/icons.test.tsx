// Every icon name the app uses resolves to a lucide node. A name outside the map does not
// type check (GlyphName); this catches the rest: an import the package no longer has, an
// empty node, or a shape the canvas cannot draw, any of which would ship a blank icon.

import { expect, test } from "nsh/test";
import { FILLED, glyphs } from "../components/icons";

const DRAWN = new Set(["path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]);

test("icons: every name is a lucide node the canvas can draw", () => {
  const names = Object.keys(glyphs) as (keyof typeof glyphs)[];
  expect(names.length).toBeGreaterThan(40);
  const blank: string[] = [];
  for (const name of names) {
    const node = glyphs[name];
    const drawable =
      Array.isArray(node) &&
      node.length > 0 &&
      node.every(
        ([tag, attrs]) =>
          DRAWN.has(tag) && (tag !== "path" || (typeof attrs.d === "string" && attrs.d.length > 0)),
      );
    if (!drawable) blank.push(name);
  }
  expect(blank).toEqual([]);
  for (const name of FILLED) expect(names).toContain(name);
});

test("icons: the names that share a lucide icon are the ones meant to", () => {
  // globe and web were two drawings of one globe; everything else is its own icon.
  const seen = new Map<unknown, string[]>();
  for (const [name, node] of Object.entries(glyphs)) seen.set(node, [...(seen.get(node) ?? []), name]);
  const shared = [...seen.values()].filter((list) => list.length > 1).map((list) => list.sort().join("+"));
  expect(shared).toEqual(["globe+web"]);
});
