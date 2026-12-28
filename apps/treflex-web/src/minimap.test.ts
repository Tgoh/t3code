import { describe, expect, it } from "vite-plus/test";

import type { IWireTurnItem } from "./Infrastructure/wire";
import {
  drawnNear,
  hitStrip,
  markCount,
  markOf,
  messageAt,
  minimapPlace,
  railHeight,
  turnPreview,
} from "./minimap";

describe("the rail", () => {
  it("grows with the messages until the view runs out", () => {
    expect(railHeight(5, 800, 16)).toBe(32);
    expect(railHeight(500, 800, 16)).toBe(564);
    expect(railHeight(500, 200, 16)).toBe(64);
    expect(railHeight(500, 800, 20)).toBe(505);
  });

  it("shares marks once they no longer fit, keeping both ends", () => {
    expect(markCount(20, 152)).toBe(20);
    const marks = markCount(500, 564);
    expect(marks).toBe(113);
    expect(markOf(0, 500, marks)).toBe(0);
    expect(markOf(499, 500, marks)).toBe(112);
  });

  it("finds the message under the pointer", () => {
    expect(messageAt(-5, 32, 5)).toBe(0);
    expect(messageAt(17, 32, 5)).toBe(2);
    expect(messageAt(90, 32, 5)).toBe(4);
  });

  it("keeps a thin strip where the gutter has no room for marks", () => {
    expect(hitStrip(16)).toEqual({ Left: 0, Width: 8, Persistent: false, Arrows: false });
    expect(hitStrip(47)).toEqual({ Left: 32, Width: 15, Persistent: false, Arrows: true });
    expect(hitStrip(200)).toEqual({ Left: 32, Width: 40, Persistent: true, Arrows: true });
  });
});

describe("minimapPlace", () => {
  const spans = (...tops: number[]) => tops.map((top) => ({ Top: top, Bottom: top + 40 }));

  it("counts a turn whose message has scrolled off as in view", () => {
    expect(minimapPlace(spans(-900, -300, 200, 700, 1200), 0, 800)).toEqual({
      First: 1,
      Last: 3,
      Current: 2,
    });
  });

  it("reads a long reply as its own message's turn", () => {
    expect(minimapPlace(spans(-900, 1200), 0, 800)).toEqual({ First: 0, Last: 0, Current: 0 });
  });

  it("counts the messages that aren't rendered", () => {
    expect(minimapPlace(spans(-300, 200), 40, 800)).toEqual({ First: 40, Last: 41, Current: 41 });
    expect(minimapPlace(spans(1200), 40, 800)).toEqual({ First: 39, Last: 39, Current: 39 });
  });

  it("leaves out messages drawn far from the view, past ones that aren't", () => {
    const at = (Index: number, Top: number) => ({ Index, Top, Bottom: Top + 40 });
    const near = [at(40, -300), at(41, 200), at(42, 1200)];
    expect(drawnNear([at(3, -9000), ...near, at(90, 9000)], 800)).toEqual(near);
    expect(drawnNear([], 800)).toEqual([]);
  });

  it("reads nothing above the first message", () => {
    expect(minimapPlace(spans(900), 0, 800).Current).toBeNull();
  });
});

describe("turnPreview", () => {
  const items: Record<string, Partial<IWireTurnItem>> = {
    one: { type: "user_message", messageId: "m1", text: "Is <b> **bold**, or 2~3 and 4~5?" },
    early: { type: "assistant_message", text: "Looking" },
    late: { type: "assistant_message", text: "## Done\n\n| A | B |\n| - | - |\n| `x` | [y](/y) |" },
    empty: { type: "assistant_message", text: " " },
    two: { type: "user_message", messageId: "m2", text: "Next" },
    other: { type: "assistant_message", text: "Later" },
  } as never;
  const preview = (id: string) =>
    turnPreview(Object.keys(items), (held) => items[held] as IWireTurnItem | undefined, id);

  it("shows a message as sent, and the last reply before the next one", () => {
    expect(preview("one")).toEqual({
      Prompt: "Is <b> bold, or 2~3 and 4~5?",
      Reply: "Done A B x y",
    });
    expect(preview("two")).toEqual({ Prompt: "Next", Reply: "Later" });
  });
});
