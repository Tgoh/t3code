import { describe, expect, it } from "vite-plus/test";

import {
  DETAILS_ITEMS,
  detailsDensity,
  detailsVisibility,
  type IDetailsItemId,
  isDefaultVisibility,
  RESET_DETAILS_ITEMS,
  withDetailsItem,
} from "./detailsItems";

const item = (id: IDetailsItemId) => DETAILS_ITEMS.find((entry) => entry.Id === id)!;
const settings = (items: Record<string, boolean>, usage = false) => ({
  threadDetailsItems: items,
  threadDetailsUsageEnabled: usage,
});

describe("detailsVisibility", () => {
  it("shows the defaults until settings load or anything is chosen", () => {
    expect(isDefaultVisibility(detailsVisibility(null))).toBe(true);
    expect(detailsVisibility(settings({ lineage: false }))).toMatchObject({
      lineage: false,
      sideChats: true,
      machineLoad: false,
    });
  });

  it("keeps usage and context for people who turned on stock's old toggle, until reset", () => {
    const labs = settings({ context: false }, true);
    expect(detailsVisibility(labs)).toMatchObject({ usage: true, context: false });
    expect(isDefaultVisibility(detailsVisibility(labs))).toBe(false);
    expect(isDefaultVisibility(detailsVisibility(RESET_DETAILS_ITEMS))).toBe(true);
  });
});

describe("withDetailsItem", () => {
  it("stores only choices that differ from the default, and keeps items it doesn't know", () => {
    const held = settings({ automations: false });
    expect(withDetailsItem(held, item("tasks"), true)).toEqual({ automations: false, tasks: true });
    expect(withDetailsItem(settings({ tasks: true }), item("tasks"), false)).toEqual({});
    expect(withDetailsItem(settings({}, true), item("usage"), false)).toEqual({ usage: false });
  });

  it("starts the workspace row as Environment was set, then keeps the two apart", () => {
    const hidden = settings({ environment: false });
    expect(detailsVisibility(hidden).workspace).toBe(false);
    const shown = withDetailsItem(hidden, item("environment"), true);
    expect(detailsVisibility(settings(shown))).toMatchObject({
      environment: true,
      workspace: false,
    });
  });
});

describe("detailsDensity", () => {
  it("drops to a shorter density only once the taller one is measured not to fit", () => {
    expect(detailsDensity(300, { Full: 0, Compact: 0 })).toBe("full");
    expect(detailsDensity(300, { Full: 300, Compact: 0 })).toBe("full");
    expect(detailsDensity(300, { Full: 301, Compact: 0 })).toBe("compact");
    expect(detailsDensity(300, { Full: 400, Compact: 300 })).toBe("compact");
    expect(detailsDensity(300, { Full: 400, Compact: 301 })).toBe("essential");
  });
});
