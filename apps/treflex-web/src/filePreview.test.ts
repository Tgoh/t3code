import { describe, expect, it, vi } from "vite-plus/test";

import {
  attachmentCopyLabel,
  attachmentNeedsText,
  browserCanPlayAudio,
  clampFileLine,
  createPositionMemory,
  diffPathForWorkspace,
  isSelectAllKey,
  fileBreadcrumbs,
  followRevision,
  markdownBaseDir,
  noPreviewHint,
  offersWordWrap,
  panelFilePath,
  playerErrorFails,
  playerSource,
  previewPath,
  previewText,
  readErrorMessage,
  revisionedUrl,
  shownImage,
  videoFailed,
  workspaceCopyable,
  workspaceMediaKind,
  workspaceMediaResource,
} from "./filePreview";
import { keptRead } from "./FilePanel";

describe("the file a preview opens", () => {
  it("drops trailing separators but keeps a bare drive's", () => {
    expect(panelFilePath("src/lib/")).toBe("src/lib");
    expect(panelFilePath("C:/")).toBe("C:/");
    expect(panelFilePath("/")).toBe("/");
  });

  it("has no file for the workspace folder itself", () => {
    expect(previewPath(".", "/repo")).toBeNull();
    expect(previewPath("/repo", "/repo")).toBeNull();
    expect(previewPath("src/a.ts", "/repo")).toBe("src/a.ts");
    expect(previewPath("/elsewhere/b.ts", "/repo")).toBe("/elsewhere/b.ts");
  });

  it("names the project for a workspace path and the root for a host path", () => {
    expect(fileBreadcrumbs("app", "src/a.ts").map((crumb) => crumb.Label)).toEqual([
      "app",
      "src",
      "a.ts",
    ]);
    expect(fileBreadcrumbs("app", "C:\\Users\\me\\x.md").map((crumb) => crumb.Path)).toEqual([
      "C:\\",
      "C:\\Users",
      "C:\\Users\\me",
      "C:\\Users\\me\\x.md",
    ]);
  });
});

describe("revealing a line", () => {
  it("keeps the line inside the file, counting every line ending", () => {
    expect(clampFileLine("a\nb\r\nc\rd", 3)).toBe(3);
    expect(clampFileLine("a\nb\r\nc\rd", 40)).toBe(4);
    expect(clampFileLine("a", 0)).toBe(1);
  });
});

describe("a preview's text", () => {
  it("copies a workspace file only whole, and never media", () => {
    expect(workspaceCopyable({ Contents: "x", Truncated: false }, false)).toBe("x");
    expect(workspaceCopyable({ Contents: "x", Truncated: true }, false)).toBeNull();
    expect(workspaceCopyable({ Contents: "", Truncated: false }, false)).toBeNull();
    expect(workspaceCopyable({ Contents: "x", Truncated: false }, true)).toBeNull();
  });

  it("copies an attachment's cut-off text as a preview", () => {
    expect(attachmentCopyLabel(false, false)).toBe("Copy contents");
    expect(attachmentCopyLabel(false, true)).toBe("Copy preview");
    expect(attachmentCopyLabel(true, true)).toBe("Copied");
  });

  it("reads an attachment's text only for kinds shown as text", () => {
    expect(
      ["text", "markdown", "mermaid", "html"].every((kind) => attachmentNeedsText(kind as never)),
    ).toBe(true);
    expect(attachmentNeedsText("image")).toBe(false);
    expect(attachmentNeedsText("pdf")).toBe(false);
    expect(attachmentNeedsText("unsupported")).toBe(false);
  });

  it("says why a file has no preview when its bytes aren't text, else which app opens it", async () => {
    const signal = new AbortController().signal;
    const bytes =
      (...values: number[]) =>
      async () =>
        new Response(new Uint8Array(values));
    await expect(previewText(bytes(0, 1, 2, 0, 255), signal)).resolves.toEqual({
      Unsupported: "text-binary",
    });
    await expect(previewText(bytes(0x68, 0x69), signal)).resolves.toEqual({
      Text: "hi",
      Truncated: false,
    });
    expect(noPreviewHint("blob.bin", "text-binary")).toBe("This file contains binary data.");
    expect(noPreviewHint("blob.bin", null)).toBe(
      "Save it to open in an app that supports bin files.",
    );
    expect(noPreviewHint("dir.v2/.env", null)).toBe(
      "Save it to open in an app that supports this format.",
    );
    expect(noPreviewHint("trailing.", null)).toBe(
      "Save it to open in an app that supports this format.",
    );
  });

  it("downloads an attachment's text once more after a drop, but not after a refusal", async () => {
    vi.useFakeTimers();
    try {
      const signal = new AbortController().signal;
      const tries: boolean[] = [];
      const dropped = previewText(async (isRetry) => {
        tries.push(isRetry);
        if (!isRetry) throw new Error("socket closed");
        return new Response("hello");
      }, signal);
      await vi.runAllTimersAsync();
      await expect(dropped).resolves.toEqual({ Text: "hello", Truncated: false });
      expect(tries).toEqual([false, true]);

      tries.length = 0;
      const refused = previewText(async (isRetry) => {
        tries.push(isRetry);
        return new Response("gone", { status: 404 });
      }, signal);
      const settledRefusal = expect(refused).rejects.toThrow();
      await vi.runAllTimersAsync();
      await settledRefusal;
      expect(tries).toEqual([false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("explains the server's refusals in stock's words, and passes others through", () => {
    const refusal = (Failure: string | null, Operation: string | null = null) =>
      readErrorMessage({ Message: "raw", Failure, Operation, AttemptedPath: null, Cwd: null });
    expect(refusal("binary_file")).toBe("The file is binary and cannot be displayed as text.");
    expect(refusal("operation_failed", "realpath-workspace-root")).toBe(
      "The workspace folder could not be accessed.",
    );
    expect(refusal("operation_failed", "open")).toBe(
      "The file could not be accessed or read. It may be missing or inaccessible.",
    );
    expect(refusal(null)).toBe("raw");
  });
});

describe("a diff's file in the workspace", () => {
  it.each([
    [{ filePath: "src/a.ts", workspaceRoot: "/repo", repositoryRoot: "/repo" }, "src/a.ts"],
    [{ filePath: "/repo/src/a.ts", workspaceRoot: "/repo", repositoryRoot: undefined }, "src/a.ts"],
    [{ filePath: "/other/a.ts", workspaceRoot: "/repo", repositoryRoot: undefined }, null],
    // A workspace below its repository root sees only the repository's paths under it.
    [{ filePath: "app/src/a.ts", workspaceRoot: "/repo/app", repositoryRoot: "/repo" }, "src/a.ts"],
    [{ filePath: "lib/b.ts", workspaceRoot: "/repo/app", repositoryRoot: "/repo" }, null],
    [{ filePath: "../x.ts", workspaceRoot: "/repo", repositoryRoot: "/repo" }, null],
    [{ filePath: "src\\..\\x.ts", workspaceRoot: "C:\\repo", repositoryRoot: "C:\\repo" }, null],
    [{ filePath: "App\\a.ts", workspaceRoot: "C:\\repo\\app", repositoryRoot: "C:\\repo" }, "a.ts"],
    // Under a POSIX root `a:` is part of a file name; under a Windows one it's a drive.
    [{ filePath: "a:b/c.ts", workspaceRoot: "/repo", repositoryRoot: "/repo" }, "a:b/c.ts"],
    [{ filePath: "a:b/c.ts", workspaceRoot: "C:\\repo", repositoryRoot: "C:\\repo" }, null],
    [
      { filePath: "app /src/a.ts", workspaceRoot: "/repo/app ", repositoryRoot: "/repo" },
      "src/a.ts",
    ],
  ])("places %o at %s", (input, expected) => {
    expect(diffPathForWorkspace(input)).toBe(expected);
  });
});

describe("a previewed file's surroundings", () => {
  it("writes a Markdown file's relative links from its own folder", () => {
    expect(markdownBaseDir("docs/guide.md", "/repo")).toBe("/repo/docs/");
    expect(markdownBaseDir("README.md", "/repo")).toBe("/repo");
    expect(markdownBaseDir("/notes.md", "/repo")).toBe("/");
    expect(markdownBaseDir("logs/12:30/run.md", "/repo")).toBe("/repo/logs/12:30/");
  });

  it("splits a Windows path at either separator, and keeps a POSIX name's backslash", () => {
    expect(markdownBaseDir("docs/a\\b.md", "/repo")).toBe("/repo/docs/");
    expect(markdownBaseDir("a\\b.md", "/repo")).toBe("/repo");
    expect(markdownBaseDir("docs\\guide.md", "C:\\repo")).toBe("C:\\repo\\docs\\");
    expect(markdownBaseDir("docs/guide.md", "\\\\server\\share")).toBe("\\\\server\\share\\docs\\");
  });

  it("keys a media URL on the file's revision, else the workspace's changes", () => {
    expect(revisionedUrl("/a?s=1", null, 0)).toBe("/a?s=1");
    expect(revisionedUrl("/a?s=1", null, 2)).toBe("/a?s=1&workspace-revision=2");
    expect(revisionedUrl("/a", "r 1", 2)).toBe("/a?file-revision=r%201");
  });

  it("signs a workspace image on the host only, so a missing one doesn't fall back to the client", () => {
    expect(workspaceMediaResource("image", "t-1", "/repo/a.png", "/repo")).toEqual({
      _tag: "media-file",
      threadId: "t-1",
      path: "/repo/a.png",
      hostOnly: true,
    });
    expect(workspaceMediaResource("image", "t-1", "/other/a.png", "/repo")).toEqual({
      _tag: "media-file",
      threadId: "t-1",
      path: "/other/a.png",
    });
    expect(workspaceMediaResource("video", "t-1", "/repo/a.mp4", "/repo")).toEqual({
      _tag: "media-file",
      threadId: "t-1",
      path: "/repo/a.mp4",
    });
  });

  it("keeps a shown image through a re-sign until its file's revision moves", () => {
    const held = { Src: "/a?sig=1&file-revision=r1", Revision: "r1" };
    expect(shownImage(null, "/a?sig=1&file-revision=r1", "r1")).toEqual(held);
    expect(shownImage(held, "/a?sig=2&file-revision=r1", "r1")).toBe(held);
    expect(shownImage(held, null, null)).toBe(held);
    expect(shownImage(held, "/a?sig=3&file-revision=r2", "r2")).toEqual({
      Src: "/a?sig=3&file-revision=r2",
      Revision: "r2",
    });
    const unknown = { Src: "/a?sig=1&workspace-revision=1", Revision: null };
    expect(shownImage(unknown, "/a?sig=2&workspace-revision=2", null)).toEqual({
      Src: "/a?sig=2&workspace-revision=2",
      Revision: null,
    });
  });

  it("plays audio only in a format the browser decodes, trying a declared type before the extension", () => {
    const chromium = (type: string) =>
      type === "audio/mpeg" || type === "audio/wav" ? "probably" : "";
    expect(browserCanPlayAudio({ name: "a.mp3" }, chromium)).toBe(true);
    expect(browserCanPlayAudio({ name: "a.aiff" }, chromium)).toBe(false);
    expect(browserCanPlayAudio({ name: "a.wav", mimeType: "audio/wave" }, chromium)).toBe(true);
    expect(browserCanPlayAudio({ name: "a", mimeType: "audio/x-unknown" }, chromium)).toBe(false);
    expect(browserCanPlayAudio({ name: "a", mimeType: "audio/mpeg; codecs=x" }, chromium)).toBe(
      true,
    );
  });

  it("offers word wrap only on text shown as source, never on media read as text", () => {
    expect(offersWordWrap({ text: true, media: false, rendered: false })).toBe(true);
    expect(offersWordWrap({ text: true, media: true, rendered: false })).toBe(false);
    expect(offersWordWrap({ text: true, media: false, rendered: true })).toBe(false);
    expect(offersWordWrap({ text: false, media: false, rendered: false })).toBe(false);
  });

  it("tells media from text by its path", () => {
    expect(workspaceMediaKind("a.png")).toBe("image");
    expect(workspaceMediaKind("a.mp4")).toBe("video");
    expect(workspaceMediaKind("a.mp3")).toBe("audio");
    expect(workspaceMediaKind("a.ts")).toBeNull();
  });
});

describe("a reread", () => {
  const shown = { Kind: "text", Contents: "a", ByteLength: 1, Truncated: false } as const;
  const refusal = (Failure: string) =>
    ({
      Kind: "error",
      Message: "no",
      Failure,
      Operation: null,
      AttemptedPath: null,
      Cwd: null,
    }) as const;

  it("keeps the shown contents through a dropped read, but shows the server's refusal of a renamed or deleted file", () => {
    expect(keptRead(shown, { Kind: "failed", Message: "socket closed" })).toBe(shown);
    expect(keptRead(shown, refusal("operation_failed"))).toEqual(refusal("operation_failed"));
    expect(keptRead(shown, refusal("path_not_file"))).toEqual(refusal("path_not_file"));
    expect(keptRead(shown, refusal("binary_file"))).toEqual(refusal("binary_file"));
    expect(keptRead(null, refusal("operation_failed"))).toEqual(refusal("operation_failed"));
    const unsupported = { Kind: "unsupported", Code: "text-binary" } as const;
    expect(keptRead(shown, unsupported)).toEqual(unsupported);
  });

  it("keeps the held read when the contents didn't change, so views over it stay put", () => {
    expect(keptRead(shown, { ...shown })).toBe(shown);
    expect(keptRead(shown, { ...shown, Contents: "b", ByteLength: 1 })).toEqual({
      ...shown,
      Contents: "b",
    });
  });
});

describe("a source view's keys and position", () => {
  const key = (init: Partial<Parameters<typeof isSelectAllKey>[0]>) => ({
    key: "a",
    code: "KeyA",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    isComposing: false,
    ...init,
  });

  it("takes the platform's select-all chord and nothing near it", () => {
    expect(isSelectAllKey(key({ ctrlKey: true }), false)).toBe(true);
    expect(isSelectAllKey(key({ metaKey: true }), true)).toBe(true);
    expect(isSelectAllKey(key({ metaKey: true }), false)).toBe(false);
    expect(isSelectAllKey(key({ ctrlKey: true }), true)).toBe(false);
    expect(isSelectAllKey(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isSelectAllKey(key({ ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isSelectAllKey(key({ ctrlKey: true, isComposing: true }), false)).toBe(false);
    expect(isSelectAllKey(key({ ctrlKey: true, key: "s", code: "KeyS" }), false)).toBe(false);
  });

  it("remembers a reading position per file, forgetting the oldest past its limit", () => {
    const positions = createPositionMemory<number>(2);
    positions.set("a", 10);
    positions.set("b", 20);
    positions.set("a", 30);
    positions.set("c", 40);
    expect(positions.get("a")).toBe(30);
    expect(positions.get("b")).toBeUndefined();
    expect(positions.get("c")).toBe(40);
    positions.set(null, 50);
    expect(positions.get(null)).toBeUndefined();
  });
});

describe("a media player's source", () => {
  const held = { Src: "/a?sig=1&file-revision=r1", Revision: "r1" };

  it("keeps its loaded source through a re-sign of the same revision", () => {
    const next = followRevision({
      held,
      latest: "/a?sig=2&file-revision=r1",
      revision: "r1",
      sourceFailed: false,
      playing: false,
    });
    expect(next).toBe(held);
    expect(playerSource(next, "/a?sig=2&file-revision=r1")).toBe(held.Src);
  });

  it("moves to a changed file once playback pauses, and drops a source the server can't sign", () => {
    const moved = {
      held,
      latest: "/a?sig=2&file-revision=r2",
      revision: "r2",
      sourceFailed: false,
    };
    expect(followRevision({ ...moved, playing: true })).toBe(held);
    expect(followRevision({ ...moved, playing: false })).toEqual({
      Src: "/a?sig=2&file-revision=r2",
      Revision: "r2",
    });
    expect(followRevision({ ...moved, latest: null, playing: false })).toBe(held);
    expect(
      followRevision({ ...moved, latest: null, sourceFailed: true, playing: false }),
    ).toBeNull();
  });

  it("fails only on its own source, so a stale one falls through and a failed re-sign leaves it playing", () => {
    expect(playerErrorFails("/a?sig=1", "/a?sig=2")).toBe(false);
    expect(playerErrorFails("/a?sig=2", "/a?sig=2")).toBe(true);
    expect(playerErrorFails("/a?sig=1", null)).toBe(true);
    expect(videoFailed("/a?sig=1", null, true)).toBe(false);
    expect(videoFailed("/a?sig=1", "/a?sig=1", false)).toBe(true);
    expect(videoFailed(null, null, true)).toBe(true);
  });
});
