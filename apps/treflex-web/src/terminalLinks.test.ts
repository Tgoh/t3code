import { resolveTerminalLinkTarget } from "@t3tools/terminal-ghostty/links";
import { describe, expect, it } from "vite-plus/test";

import {
  existingPathLinks,
  type IFileKind,
  terminalLinks,
  terminalMetadataPath,
} from "./terminalLinks";

describe("terminalLinks", () => {
  it("makes overlapping readings one link, best first", () => {
    expect(terminalLinks("[ERROR]src/a.ts:3 failed")).toEqual([
      {
        Kind: "path",
        Start: 0,
        End: 17,
        Readings: [
          { Text: "[ERROR]src/a.ts:3", Start: 0, End: 17 },
          { Text: "src/a.ts:3", Start: 7, End: 17 },
        ],
      },
    ]);
  });

  it("finds a spaced path from a root, a route folder and a (3,7) position", () => {
    const first = (line: string) => terminalLinks(line).map((link) => link.Readings[0]?.Text);
    expect(first("at /home/me/My Notes/a.md now")).toEqual(["/home/me/My Notes/a.md"]);
    expect(first("app/[id]/page.tsx(3,7): error")[0]).toBe("app/[id]/page.tsx:3:7");
  });

  it("keeps a URL and a path beside it apart", () => {
    expect(terminalLinks("see https://x.dev/a and src/b.ts:2")).toMatchObject([
      { Kind: "url", Readings: [{ Text: "https://x.dev/a" }] },
      { Kind: "path", Readings: [{ Text: "src/b.ts:2" }] },
    ]);
  });

  it("gives file:// a line as its position", () => {
    expect(terminalLinks("file:///repo/a.ts:4")[0]?.Readings[0]?.Text).toBe("file:///repo/a.ts#L4");
  });
});

describe("the paths a line links", () => {
  const linked = async (line: string, kinds: Record<string, IFileKind>) => {
    const asked: string[][] = [];
    const links = await existingPathLinks(
      line,
      (text) => resolveTerminalLinkTarget(text, "/repo", "riven", "/home/me"),
      async (paths) => {
        asked.push(paths);
        return paths.map((path) => kinds[path] ?? null);
      },
    );
    return { asked, links };
  };

  it("stats the host path without its position, and never a network path", () => {
    expect(terminalMetadataPath("/repo/src/a.ts:3:2")).toBe("/repo/src/a.ts");
    expect(terminalMetadataPath("file:///repo/My%20a.ts#L4")).toBe("/repo/My a.ts");
    expect(terminalMetadataPath("\\\\server\\share\\a.ts")).toBeNull();
  });

  it("are the first readings that exist, asked about in one request", async () => {
    const { asked, links } = await linked("[ERROR]src/a.ts:3 gone.ts src/lib/ x", {
      "/repo/src/a.ts": "file",
      "/repo/src/lib/": "directory",
    });
    expect(links[0]).toEqual({ Text: "src/a.ts:3", Start: 7, End: 17 });
    expect(links.some((link) => link.Text.includes("gone"))).toBe(false);
    expect(asked).toHaveLength(1);
  });

  it("take a file:// URL naming this host, and never ask about another's", async () => {
    const kinds = { "/repo/a.ts": "file" as const };
    expect((await linked("file://riven/repo/a.ts", kinds)).links).toHaveLength(1);
    expect(await linked("file://elsewhere/repo/a.ts", kinds)).toEqual({ asked: [], links: [] });
  });
});
