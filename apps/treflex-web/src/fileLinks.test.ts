import { describe, expect, it } from "vite-plus/test";

import {
  chipLabel,
  chipPanelPath,
  fileChipAction,
  fileChipCopy,
  fileChipMenu,
  fileLinkFromCode,
  fileLinkFromHref,
  fileLinkFromProse,
  fileLinkPathsKey,
  isEditorLinkHref,
  labelNamesFile,
  parentSuffixes,
  prosePathParts,
} from "./fileLinks";

const CWD = "G:\\Work\\app";

describe("fileLinkFromHref", () => {
  it.each([
    [
      "src/a.ts:42",
      { FilePath: "G:\\Work\\app\\src\\a.ts", TargetPath: "G:\\Work\\app\\src\\a.ts:42", Line: 42 },
    ],
    ["src/a.ts#L3-L9", { FilePath: "G:\\Work\\app\\src\\a.ts", Line: 3, EndLine: 9 }],
    ["G:\\Other\\b.cs", { FilePath: "G:/Other/b.cs", TargetPath: "G:/Other/b.cs" }],
    ["file:///G:/Other/c.md", { FilePath: "G:/Other/c.md" }],
    ["/home/me/d.py:10:4", { FilePath: "/home/me/d.py", Line: 10, Column: 4 }],
  ])("links %s", (href, expected) => {
    expect(fileLinkFromHref(href, CWD)).toMatchObject(expected);
  });

  it.each(["https://example.com/a.ts", "#section", "vscode://file/G:/a.ts:3", "mailto:me@x.y"])(
    "leaves %s alone",
    (href) => {
      expect(fileLinkFromHref(href, CWD)).toBeNull();
    },
  );

  it("needs a workspace to place a relative path", () => {
    expect(fileLinkFromHref("src/a.ts", undefined)).toBeNull();
  });

  it("places a previewed file's relative links from its own folder, and a nested code path from the root", () => {
    const docs = "/repo/docs";
    expect(fileLinkFromHref("img/a.png", "/repo", docs)?.FilePath).toBe("/repo/docs/img/a.png");
    expect(fileLinkFromHref("guide.md", "/repo", docs)?.FilePath).toBe("/repo/docs/guide.md");
    expect(fileLinkFromCode("src/a.ts", "/repo", docs)?.FilePath).toBe("/repo/src/a.ts");
    expect(fileLinkFromCode("./b.ts", "/repo", docs)?.FilePath).toBe("/repo/docs/b.ts");
  });
});

describe("fileLinkFromCode", () => {
  it.each([
    ["file.ts:42", "G:\\Work\\app\\file.ts:42"],
    ["src/Markdown.tsx", "G:\\Work\\app\\src\\Markdown.tsx"],
    ["C:\\tools\\run.ps1", "C:\\tools\\run.ps1"],
  ])("links `%s`", (code, target) => {
    expect(fileLinkFromCode(code, CWD)?.TargetPath).toBe(target);
  });

  it.each(["const a = 1", "npm run dev", "example.com/a", "v1.2.3", "a/b", "foo.bar()"])(
    "keeps `%s` as code",
    (code) => {
      expect(fileLinkFromCode(code, CWD)).toBeNull();
    },
  );
});

describe("prosePathParts", () => {
  it("splits out rooted paths and trims trailing punctuation", () => {
    expect(prosePathParts("See /home/me/a.ts:3, then /usr/lib/x.so.")).toEqual([
      "See ",
      { Path: "/home/me/a.ts:3" },
      ", then ",
      { Path: "/usr/lib/x.so" },
      ".",
    ]);
  });

  it("leaves routes and plain text whole", () => {
    expect(prosePathParts("GET /api/users.json returns")).toEqual(["GET /api/users.json returns"]);
    expect(prosePathParts("nothing here")).toEqual(["nothing here"]);
  });
});

describe("the host's own paths", () => {
  const LINUX = { WindowsDrivePaths: false, HomeDirectory: "/home/me" };

  it("links drive paths in code and prose only on a host that has them", () => {
    expect(fileLinkFromCode("C:\\tools\\run.ps1", "/repo", "/repo", LINUX)).toBeNull();
    expect(prosePathParts("Ran C:\\tools\\run.ps1 here", false)).toEqual([
      "Ran C:\\tools\\run.ps1 here",
    ]);
    expect(prosePathParts("Ran C:\\tools\\run.ps1 here")).toHaveLength(3);
    // An explicit link still names the file its author meant.
    expect(fileLinkFromHref("C:\\tools\\run.ps1", "/repo", "/repo", LINUX)).not.toBeNull();
  });

  it("leaves a drive path the chips won't show out of the label suffixes", () => {
    const text = "`C:\\a\\index.ts` and `src/index.ts`";
    expect(JSON.parse(fileLinkPathsKey(text, "/repo", "/repo", LINUX))).toEqual([
      "/repo/src/index.ts",
    ]);
  });

  it("reads `~/` from the host's home", () => {
    expect(fileLinkFromHref("~/notes/a.md", "/repo", "/repo", LINUX)?.FilePath).toBe(
      "/home/me/notes/a.md",
    );
    expect(fileLinkFromCode("~/notes/a.md:3", "/repo", "/repo", LINUX)?.TargetPath).toBe(
      "/home/me/notes/a.md:3",
    );
  });

  it("keeps a file:// link whose path alone wouldn't read as a file", () => {
    expect(fileLinkFromHref("file:///nix/store/x/bin/tool", "/repo")?.FilePath).toBe(
      "/nix/store/x/bin/tool",
    );
  });

  it("opens a bare path's literal `%`", () => {
    expect(fileLinkFromProse("/repo/a%20b.txt", "/repo")?.FilePath).toBe("/repo/a%20b.txt");
  });
});

describe("labels", () => {
  it("names parents only where basenames collide", () => {
    const text = "Changed [a](src/one/index.ts) and `src/two/index.ts:5` and `lib/util.ts`.";
    const suffixes = parentSuffixes(fileLinkPathsKey(text, CWD));
    expect(chipLabel(fileLinkFromHref("src/one/index.ts", CWD)!, suffixes)).toBe(
      "index.ts · src/one",
    );
    expect(chipLabel(fileLinkFromCode("src/two/index.ts:5", CWD)!, suffixes)).toBe(
      "index.ts · src/two · L5",
    );
    expect(chipLabel(fileLinkFromCode("lib/util.ts", CWD)!, suffixes)).toBe("util.ts");
  });

  it("keeps its key while streamed text adds no file", () => {
    expect(fileLinkPathsKey("See `a.ts:1` and more", CWD)).toBe(
      fileLinkPathsKey("See `a.ts:1` and more words still", CWD),
    );
  });

  it("drops a link's text only when it names the file", () => {
    expect(labelNamesFile("a.ts", "src/a.ts")).toBe(true);
    expect(labelNamesFile("src/a.ts:4", "src/a.ts:4")).toBe(true);
    expect(labelNamesFile("the parser", "src/a.ts")).toBe(false);
  });
});

describe("isEditorLinkHref", () => {
  it.each([
    ["vscode://file/G:/a.ts:3", true],
    ["cursor://file/home/me/a.ts", true],
    ["vscode://ms-python.python/run", false],
    ["https://example.com", false],
    ["not a url", false],
  ])("%s → %s", (href, expected) => {
    expect(isEditorLinkHref(href)).toBe(expected);
  });
});

describe("opening a file chip", () => {
  const link = (href: string) => fileLinkFromHref(href, CWD)!;

  it("previews a workspace file by its relative path, and a host file outside it unless it's media", () => {
    expect(chipPanelPath(link("src/a.ts:42"), CWD, false)).toBe("src/a.ts");
    expect(chipPanelPath(link("src/shot.png"), CWD, true)).toBe("src/shot.png");
    expect(chipPanelPath(link("G:\\Other\\b.cs"), CWD, false)).toBe("G:/Other/b.cs");
    expect(chipPanelPath(link("G:\\Other\\b.png"), CWD, true)).toBeNull();
    expect(chipPanelPath(fileLinkFromHref("./", "/repo")!, "/repo", false)).toBe(".");
    expect(fileLinkFromCode("./", "/repo")).toBeNull();
  });

  it.each([
    // On the server's machine a modified tap opens the editor; anywhere else it previews.
    [{ Editor: true, Modifier: true, PanelPath: "a.ts", Media: false }, "editor"],
    [{ Editor: true, Modifier: false, PanelPath: "a.ts", Media: false }, "panel"],
    [{ Editor: false, Modifier: true, PanelPath: "a.ts", Media: false }, "panel"],
    // The panel outranks the media viewer, which takes only media it can't place.
    [{ Editor: false, Modifier: false, PanelPath: "a.png", Media: true }, "panel"],
    [{ Editor: false, Modifier: false, PanelPath: null, Media: true }, "media"],
    [{ Editor: true, Modifier: false, PanelPath: null, Media: false }, "editor"],
    // With nothing to open, a tap shows the menu of what's left: copying the paths.
    [{ Editor: false, Modifier: false, PanelPath: null, Media: false }, "menu"],
  ] as const)("decides %o as %s", (input, expected) => {
    expect(fileChipAction(input)).toBe(expected);
  });

  it("offers the host's actions only on the host, and the relative path only inside the workspace", () => {
    const ids = (input: Partial<Parameters<typeof fileChipMenu>[0]>) =>
      fileChipMenu({
        Link: link("src/a.ts:42"),
        Cwd: CWD,
        Media: false,
        EditorLabel: null,
        Browser: false,
        RevealLabel: null,
        Download: false,
        ...input,
      }).map((item) => item.Id);
    expect(ids({})).toEqual(["copy-relative", "copy-full"]);
    expect(
      ids({
        Media: true,
        EditorLabel: "Open in VS Code",
        RevealLabel: "Reveal in File Explorer",
        Download: true,
      }),
    ).toEqual(["preview-media", "open", "reveal", "download", "copy-relative", "copy-full"]);
    expect(ids({ Link: link("/home/me/d.py:10:4") })).toEqual(["copy-full"]);
  });

  it.each([
    ["src/a.ts:42", null, "src\\a.ts:42", "G:\\Work\\app\\src\\a.ts:42"],
    ["/home/me/d.py:10:4", null, "/home/me/d.py:10:4", "/home/me/d.py:10:4"],
    ["a.ts:42", "G:/Work/app/deep/a.ts", "deep\\a.ts:42", "G:\\Work\\app\\deep\\a.ts:42"],
  ] as const)("copies %s, found at %s", (written, found, relative, full) => {
    const held = link(written);
    const path = found ?? held.FilePath;
    expect(fileChipCopy("copy-relative", held, path, CWD)).toBe(relative);
    expect(fileChipCopy("copy-full", held, path, CWD)).toBe(full);
  });
});
