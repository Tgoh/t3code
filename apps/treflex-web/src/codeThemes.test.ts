import { expect, it } from "vite-plus/test";

import { highlightToTokens } from "./codeHighlighter";
import { codeScheme, codeThemeFor } from "./codeThemes";

it("names a theme's code colors by what they are, and colors code in them", async () => {
  expect(codeThemeFor("dark", null)).toBe("dark");
  const theme = codeThemeFor("dark", { keyword: { color: "#ff0102" } });
  expect(codeThemeFor("dark", { keyword: { color: "#ff0102" } })).toBe(theme);
  expect(codeThemeFor("light", { keyword: { color: "#ff0102" } })).not.toBe(theme);
  expect(codeThemeFor("dark", { keyword: { color: "#ff0103" } })).not.toBe(theme);
  expect(codeScheme(theme)).toBe("dark");

  const [line] = await highlightToTokens("const a = 1;", "ts", theme);
  expect(line?.find((token) => token.content.trim() === "const")?.color?.toLowerCase()).toBe(
    "#ff0102",
  );
});
