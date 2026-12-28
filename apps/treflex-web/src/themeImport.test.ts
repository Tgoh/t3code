import { GROVE_THEME, type ThemeDefinition } from "@t3tools/shared/themePalettes";
import { expect, it } from "vite-plus/test";

import { jsonTokens, oversizedTheme, pairThemes, sortThemes, versionedCopy } from "./themeImport";

const named = (label: string, appearance: "light" | "dark" = "light"): ThemeDefinition => ({
  id: label.toLowerCase().replaceAll(" ", "-"),
  label,
  appearance,
  colors: GROVE_THEME.colors,
});

it("splits imported themes into new ones and those that would replace a saved one", () => {
  const sorted = sortThemes([named("Dusk"), named("Dawn")], [named("Dusk")]);
  expect(sorted.New.map((theme) => theme.id)).toEqual(["dawn"]);
  expect(sorted.Installed.map((theme) => theme.id)).toEqual(["dusk"]);
});

it("pairs a light and a dark file of the same name into one theme", () => {
  const paired = pairThemes([
    { theme: named("Nord Light"), sourceName: "nord-light.json" },
    { theme: named("Nord Dark", "dark"), sourceName: "nord-dark.json" },
  ]);
  expect(paired).toHaveLength(1);
  expect(paired[0]!.variants?.dark ?? paired[0]!.variants?.light).toBeDefined();
});

it("names a copy after its file, or else numbers it past the saved copies", () => {
  const saved = [named("Dusk")];
  expect(versionedCopy(named("Dusk"), saved, "late_evening.json")).toMatchObject({
    Theme: { label: "Late Evening" },
  });
  const first = versionedCopy(named("Dusk"), saved, "dusk.json");
  expect(first).toMatchObject({ Theme: { label: "Dusk (1)" } });
  if ("Refused" in first) return;
  expect(versionedCopy(named("Dusk"), [...saved, first.Theme], null)).toMatchObject({
    Theme: { label: "Dusk (2)" },
  });
});

it("refuses a file too big to be a theme", () => {
  expect(oversizedTheme(256 * 1024)).toBeNull();
  expect(oversizedTheme(3 * 1024 * 1024)).toContain("3");
});

it("splits half-typed JSON without losing a character, comments included", () => {
  const source = '{ // it\'s "fine"\n "a": [1.5e3, true, "b\\"c"], "open';
  const tokens = jsonTokens(source);
  expect(tokens.map((token) => token.Text).join("")).toBe(source);
  expect(tokens.filter((token) => token.Kind !== "plain")).toEqual([
    { Text: '"a"', Kind: "key" },
    { Text: "1.5e3", Kind: "number" },
    { Text: "true", Kind: "word" },
    { Text: '"b\\"c"', Kind: "string" },
  ]);
});
