import { expect, it } from "vite-plus/test";

import { explorerWidthFromKey, fitExplorerWidth } from "./explorerWidth";

it("leaves the file room beside the folder browser, down to the browser's own minimum", () => {
  expect(fitExplorerWidth(null, 1000)).toBe(256);
  expect(fitExplorerWidth(900, 1000)).toBe(560);
  expect(fitExplorerWidth(500, 600)).toBe(344);
  expect(fitExplorerWidth(500, 300)).toBe(160);
  expect(fitExplorerWidth(10, 1000)).toBe(160);
});

it("widens to the left, as the browser is on the right, and takes no other key", () => {
  expect(explorerWidthFromKey("ArrowLeft", 256, 1000)).toBe(272);
  expect(explorerWidthFromKey("ArrowRight", 170, 1000)).toBe(160);
  expect(explorerWidthFromKey("Home", 256, 1000)).toBe(160);
  expect(explorerWidthFromKey("End", 256, 600)).toBe(344);
  expect(explorerWidthFromKey("Tab", 256, 1000)).toBeNull();
});
