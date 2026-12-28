// oxlint-disable effecttsgo/node-builtin-import -- a plain test that scans the source tree once.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { THEME_CSS_HOOKS } from "@t3tools/shared/themeCss";
import { expect, it } from "vite-plus/test";

// Follows apps/web/src/themeCssHooks.test.ts.
const source = NodeFS.readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
  .map((file) => NodeFS.readFileSync(NodePath.join(import.meta.dirname, file), "utf8"))
  .join("\n");

function sourcePattern(selector: string): RegExp {
  const slot = /^\[data-slot="([a-z-]+)-popup"\]$/.exec(selector)?.[1];
  // The dialog and menu surfaces take their slot as a prop.
  if (slot) return new RegExp(`slot="${slot}(-popup)?"`);
  const name = /^\[data-slot="([a-z-]+)"\]$/.exec(selector)?.[1];
  if (name) return new RegExp(`data-slot="${name}"`);
  const attribute = /^\[(data-[a-z-]+)/.exec(selector)?.[1];
  return new RegExp(`\\b${attribute ?? selector.slice(1)}\\b`);
}

it.each(THEME_CSS_HOOKS.map((hook) => hook.selector))(
  "%s, which a theme's CSS may use, is in this client",
  (selector) => {
    expect(source).toMatch(sourcePattern(selector));
  },
);
