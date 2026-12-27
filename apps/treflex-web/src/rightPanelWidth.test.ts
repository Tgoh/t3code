import { expect, it } from "vite-plus/test";

import { fitPanelWidth } from "./rightPanelWidth";

it("leaves the chat its room, and never goes under the panel's own minimum", () => {
  expect(fitPanelWidth(200, 1600, 1300)).toBe(360);
  expect(fitPanelWidth(2000, 1600, 1300)).toBe(940);
  expect(fitPanelWidth(2000, 1200, 1200)).toBe(840);
  expect(fitPanelWidth(540, 1000, 600)).toBe(360);
});
