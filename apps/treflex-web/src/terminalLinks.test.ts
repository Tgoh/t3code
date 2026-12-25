import { describe, expect, it } from "vite-plus/test";

import { existingTarget, terminalLinks, terminalMetadataPath } from "./terminalLinks";

describe("terminalLinks", () => {
  it("makes overlapping readings one link, best first", () => {
    expect(terminalLinks("[ERROR]src/a.ts:3 failed")).toEqual([
      { Kind: "path", Start: 0, End: 17, Texts: ["[ERROR]src/a.ts:3", "src/a.ts:3"] },
    ]);
  });

  it("finds a spaced path from a root, a route folder and a (3,7) position", () => {
    expect(terminalLinks("at /home/me/My Notes/a.md now").map((link) => link.Texts[0])).toEqual([
      "/home/me/My Notes/a.md",
    ]);
    expect(terminalLinks("app/[id]/page.tsx(3,7): error")[0]?.Texts[0]).toBe(
      "app/[id]/page.tsx:3:7",
    );
  });

  it("keeps a URL and a path beside it apart", () => {
    expect(terminalLinks("see https://x.dev/a and src/b.ts:2")).toMatchObject([
      { Kind: "url", Texts: ["https://x.dev/a"] },
      { Kind: "path", Texts: ["src/b.ts:2"] },
    ]);
  });

  it("gives file:// a line as its position", () => {
    expect(terminalLinks("file:///repo/a.ts:4")[0]?.Texts[0]).toBe("file:///repo/a.ts#L4");
  });
});

describe("choosing a reading to open", () => {
  it("stats the host path without its position, and never a network path", () => {
    expect(terminalMetadataPath("/repo/src/a.ts:3:2")).toBe("/repo/src/a.ts");
    expect(terminalMetadataPath("file:///repo/My%20a.ts#L4")).toBe("/repo/My a.ts");
    expect(terminalMetadataPath("\\\\server\\share\\a.ts")).toBeNull();
  });

  it("opens the first reading that exists, or the best one when the server can't say", () => {
    const targets = ["/repo/[ERROR]src/a.ts:3", "/repo/src/a.ts:3"];
    const kinds = new Map([
      ["/repo/[ERROR]src/a.ts", null],
      ["/repo/src/a.ts", "file" as const],
    ]);
    expect(existingTarget(targets, kinds)).toBe("/repo/src/a.ts:3");
    expect(existingTarget(targets, new Map())).toBeNull();
    expect(existingTarget(targets, null)).toBe("/repo/[ERROR]src/a.ts:3");
  });
});
