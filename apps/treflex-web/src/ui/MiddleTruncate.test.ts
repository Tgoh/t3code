import { expect, it } from "vite-plus/test";

import { splitForMiddleTruncate } from "./MiddleTruncate";

it.each([
  ["feature/ui-polish", "feature/", "ui-polish"],
  ["treflex/feat-sidebar-remaining-1bb7c767", "treflex/feat-sidebar-remaining-", "1bb7c767"],
  ["abcdefghijklmnopqrstuvwxyz", "abcdefghijklmnop", "qrstuvwxyz"],
  ["party/readme-file-👨‍👩‍👧", "party/", "readme-file-👨‍👩‍👧"],
])("keeps the end of %s whole", (value, Head, Tail) => {
  expect(splitForMiddleTruncate(value)).toEqual({ Head, Tail });
});

it("leaves a short name in one piece", () => {
  expect(splitForMiddleTruncate("treflex-main")).toBeNull();
});
