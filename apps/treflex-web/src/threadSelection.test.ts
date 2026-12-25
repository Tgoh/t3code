import { describe, expect, it } from "vite-plus/test";

import {
  confirmationCopy,
  EMPTY_SELECTION,
  type IThreadSelection,
  keepSelected,
  rangeSelectTo,
  toggleSelected,
} from "./threadSelection";

const ids = (selection: IThreadSelection) => [...selection.Ids];
const ORDER = ["a", "b", "c", "d", "e"];

describe("selecting several threads", () => {
  it("toggles a thread in and out, anchoring on the one added", () => {
    let held = toggleSelected(EMPTY_SELECTION, "b");
    held = toggleSelected(held, "d");
    expect(ids(held)).toEqual(["b", "d"]);
    expect(held.Anchor).toBe("d");
    held = toggleSelected(held, "d");
    expect(ids(held)).toEqual(["b"]);
    expect(held.Anchor).toBeNull();
  });

  it("selects the open thread too when nothing is selected yet", () => {
    const held = toggleSelected(EMPTY_SELECTION, "d", "b");
    expect(ids(held)).toEqual(["b", "d"]);
    expect(held.Anchor).toBe("d");
    expect(ids(toggleSelected(EMPTY_SELECTION, "b", "b"))).toEqual(["b"]);
  });

  it("starts an empty selection's range at the open thread", () => {
    const held = rangeSelectTo(EMPTY_SELECTION, "d", ORDER, "b");
    expect(ids(held).toSorted()).toEqual(["b", "c", "d"]);
    expect(held.Anchor).toBe("b");
  });

  it("adds the run from the anchor to the target, keeping the anchor", () => {
    let held = toggleSelected(EMPTY_SELECTION, "d");
    held = rangeSelectTo(held, "b", ORDER);
    expect(ids(held).toSorted()).toEqual(["b", "c", "d"]);
    expect(held.Anchor).toBe("d");
    held = rangeSelectTo(held, "e", ORDER);
    expect(ids(held).toSorted()).toEqual(["b", "c", "d", "e"]);
  });

  it("with no anchor, or one no longer shown, adds just the target and anchors there", () => {
    let held = rangeSelectTo(EMPTY_SELECTION, "c", ORDER);
    expect(ids(held)).toEqual(["c"]);
    expect(held.Anchor).toBe("c");
    held = rangeSelectTo({ Ids: new Set(["gone"]), Anchor: "gone" }, "a", ORDER);
    expect(ids(held).toSorted()).toEqual(["a", "gone"]);
    expect(held.Anchor).toBe("a");
  });

  it("drops threads that left, and the anchor with them", () => {
    const held = keepSelected({ Ids: new Set(["a", "b", "c"]), Anchor: "b" }, (id) => id !== "b");
    expect(ids(held)).toEqual(["a", "c"]);
    expect(held.Anchor).toBeNull();
    expect(keepSelected(held, () => true)).toBe(held);
  });

  it("asks once for a bulk unpin or delete, counting the threads", () => {
    expect(confirmationCopy("unpin", 3)).toEqual({
      Title: "Unpin 3 threads?",
      Description: "This will move these threads out of your pinned section.",
    });
    expect(confirmationCopy("delete", 1).Title).toBe("Delete 1 thread?");
    expect(confirmationCopy("unpin", "Plan").Title).toBe('Unpin thread "Plan"?');
  });
});
