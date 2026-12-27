import { describe, expect, it } from "vite-plus/test";

import { dropTarget, type ITabBox, tabShifts } from "./tabDrag";

const boxes: ITabBox[] = [
  { Id: "a", Left: 0, Width: 40 },
  { Id: "b", Left: 44, Width: 80 },
  { Id: "c", Left: 128, Width: 60 },
];

describe("dragging a tab", () => {
  it("targets the tab whose centre it's closest to, itself until it's past halfway", () => {
    expect(dropTarget(boxes, "a", 30)).toBe("a");
    expect(dropTarget(boxes, "a", 40)).toBe("b");
    expect(dropTarget(boxes, "a", 140)).toBe("c");
    expect(dropTarget(boxes, "c", -140)).toBe("a");
  });

  it("moves the others to where they'd land, whatever their widths", () => {
    expect(tabShifts(boxes, ["a"], "a", 12)).toEqual({ a: 12 });
    expect(tabShifts(boxes, ["a"], "b", 50)).toEqual({ a: 50, b: -44, c: 0 });
    expect(tabShifts(boxes, ["c"], "a", -120)).toEqual({ a: 64, b: 64, c: -120 });
    expect(tabShifts(boxes, ["a", "b"], "c", 130)).toEqual({ a: 130, b: 130, c: -128 });
  });
});
