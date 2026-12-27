import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IStashFiles, IUnstashedFiles } from "./Infrastructure/composerFiles";
import type { IStoredAttachment } from "./Infrastructure/draftMemory";
import type { IStashEntry } from "./Infrastructure/stashMemory";
import { deleteStash, restoreStash, stashDraft, stashSnippet } from "./Stash";
import { addAttachments, send, setDraft } from "./ThreadSession";
import { connect, copy, ENV } from "./testing/server";
import { THREAD_ID } from "./testing/threadFixture";

const stored = (Id: string, Kind: "image" | "file"): IStoredAttachment => ({
  Id,
  Kind,
  Name: `${Id}.x`,
  MimeType: Kind === "image" ? "image/png" : "text/plain",
  SizeBytes: 4,
  PastedText: false,
  ...(Kind === "image" ? { DataUrl: "data:image/png;base64,AA==" } : { AttachmentId: `up-${Id}` }),
});

const picked = ({ Id, Kind, Name, MimeType, SizeBytes, PastedText }: IStoredAttachment) => ({
  Id,
  Kind,
  Name,
  MimeType,
  SizeBytes,
  PastedText,
});

const entryOf = (Id: string, extra: Partial<IStashEntry> = {}): IStashEntry => ({
  Id,
  CreatedAt: "2026-01-01T00:00:00.000Z",
  Text: `text ${Id}`,
  EnvironmentId: ENV,
  Files: [],
  Oversized: [],
  Unreadable: [],
  ...extra,
});

async function setup(
  options: {
    entries?: IStashEntry[];
    outcome?: "kept" | "full" | "rejected";
    stash?: (ids: string[]) => IStashFiles | Promise<IStashFiles>;
    unstash?: (files: IStoredAttachment[]) => Partial<IUnstashedFiles>;
  } = {},
) {
  let entries = [...(options.entries ?? [])];
  const released: string[] = [];
  const forgotten: string[] = [];
  const server = await connect({
    commands: {
      storedStash: () => copy(entries),
      addToStash: ({ Entry }) => {
        const outcome = options.outcome ?? "kept";
        if (outcome === "kept") entries = [copy(Entry), ...entries];
        return outcome;
      },
      takeFromStash: ({ Id }) => {
        const taken = entries.find((entry) => entry.Id === Id) ?? null;
        entries = entries.filter((entry) => entry !== taken);
        return copy(taken);
      },
      startTurn: () => new Promise(() => {}),
    },
    resources: {
      methods: {
        "Composer/Files": {
          stored: () => [],
          remove: (_ctx: unknown, id: string) => void released.push(id),
          forget: (_ctx: unknown, ids: string[]) => void forgotten.push(...ids),
          stash: (_ctx: unknown, ids: string[]) =>
            options.stash?.(ids) ?? { Refused: null, Files: [], Oversized: [], Unreadable: [] },
          unstash: (_ctx: unknown, files: IStoredAttachment[]) => ({
            Picked: files.map(picked),
            Expired: [],
            Unreadable: [],
            Skipped: [],
            ...options.unstash?.(files),
          }),
        },
      },
    },
  });
  await server.open();
  const { runtime } = server;
  const type = (text: string) => runtime.dispatch(setDraft, server.sessionId(), text);
  return {
    server,
    released,
    forgotten,
    type,
    entries: () => entries,
    dropEverywhere: () => (entries = []),
    attach: (...files: IStoredAttachment[]) =>
      runtime.dispatch(addAttachments, server.sessionId(), files.map(picked), null),
    stash: () => runtime.dispatch(stashDraft, server.envId(), THREAD_ID),
    restore: (id: string) => runtime.dispatch(restoreStash, server.envId(), THREAD_ID, id),
    box: () => ({
      Text: server.session().Draft,
      Files: server.session().Attachments.map((file) => file.Id),
    }),
    shown: () => server.environment().Local.Stash.map((entry) => entry.Id),
  };
}

describe("the stash", () => {
  it("moves the message and its files out of the box, keeping only the uploads it names", async () => {
    const files = [stored("shot", "image"), stored("notes", "file")];
    const held = await setup({
      stash: () => ({ Refused: null, Files: files, Oversized: [], Unreadable: [] }),
    });
    await held.type("  indented $deploy ");
    await held.attach(...files);
    await held.stash();
    await settled();
    expect(held.box()).toEqual({ Text: "", Files: [] });
    expect(held.entries()).toMatchObject([
      { Text: "  indented $deploy ", EnvironmentId: ENV, Files: files },
    ]);
    expect(held.shown()).toHaveLength(1);
    expect(held.released).toEqual(["shot"]);
    expect(held.forgotten).toEqual(["notes"]);
    expect(held.server.stored.Drafts.get(THREAD_ID)?.Text ?? "").toBe("");
  });

  it("keeps what is typed while its pictures are prepared", async () => {
    let ready: () => void = () => {};
    const held = await setup({
      stash: () =>
        new Promise((resolve) => {
          ready = () => resolve({ Refused: null, Files: [], Oversized: [], Unreadable: [] });
        }),
    });
    await held.type("first");
    const stashing = held.stash();
    await settled();
    await held.type("first and more");
    ready();
    await stashing;
    expect(held.entries()).toMatchObject([{ Text: "first" }]);
    expect(held.box().Text).toBe("first and more");
  });

  it.each([
    ["the stash is full", { outcome: "full" }, "Stash is full"],
    ["storage refuses it", { outcome: "rejected" }, "Could not stash this message"],
    [
      "a file is still uploading",
      { stash: (): IStashFiles => ({ Refused: "uploading" }) },
      "Wait for file uploads before stashing this message",
    ],
  ] as const)("leaves the box alone when %s", async (_name, options, title) => {
    const held = await setup(options);
    await held.type("keep me");
    await held.stash();
    expect(held.box().Text).toBe("keep me");
    expect(held.entries()).toEqual([]);
    expect(held.server.takeToasts().map((toast) => toast.Title)).toEqual([title]);
  });

  it("never stashes a message that is being sent", async () => {
    const held = await setup();
    await held.type("going out");
    void held.server.runtime.dispatch(send, held.server.sessionId());
    await settled();
    await held.stash();
    expect(held.entries()).toEqual([]);
  });

  it("restores after what the box holds, and takes the entry out", async () => {
    const held = await setup({
      entries: [entryOf("a", { Files: [stored("shot", "image")] }), entryOf("b")],
    });
    await held.type("already here  ");
    await held.restore("a");
    expect(held.box()).toEqual({ Text: "already here\n\ntext a", Files: ["shot"] });
    expect(held.shown()).toEqual(["b"]);
  });

  it("puts nothing in the box when another tab took the entry first", async () => {
    const held = await setup({
      entries: [entryOf("a", { Files: [stored("notes", "file")] })],
      unstash: () => {
        held.dropEverywhere();
        return {};
      },
    });
    await held.restore("a");
    expect(held.box()).toEqual({ Text: "", Files: [] });
    expect(held.forgotten).toEqual(["notes"]);
    expect(held.shown()).toEqual([]);
  });

  it("names every file that didn't come back", async () => {
    const held = await setup({
      entries: [entryOf("a", { Files: [stored("old", "file")], Oversized: ["big.png"] })],
      unstash: () => ({ Picked: [], Expired: ["old.x"], Skipped: ["ninth.x"] }),
    });
    await held.restore("a");
    expect(held.box()).toEqual({ Text: "text a", Files: [] });
    const [toast] = held.server.takeToasts();
    for (const name of ["old.x", "big.png", "ninth.x"]) expect(toast?.Description).toContain(name);
  });

  it("keeps an entry whose files are on another server", async () => {
    const held = await setup({
      entries: [entryOf("a", { EnvironmentId: "env-2", Files: [stored("notes", "file")] })],
    });
    await held.restore("a");
    expect(held.shown()).toEqual(["a"]);
    expect(held.box().Text).toBe("");
  });

  it("deletes an entry", async () => {
    const held = await setup({ entries: [entryOf("a"), entryOf("b")] });
    await held.server.runtime.dispatch(deleteStash, held.server.envId(), "a");
    expect(held.shown()).toEqual(["b"]);
  });
});

it("shows an entry as one readable line, or by what it holds", () => {
  const snippet = (extra: Partial<IStashEntry>) => stashSnippet(entryOf("a", extra));
  expect(snippet({ Text: "see [a.ts](src/a.ts)\n\nand [Fix it](t3-thread://v2/env-1/t-1)" })).toBe(
    "see a.ts and Fix it",
  );
  expect(snippet({ Text: "x".repeat(200) })).toBe(`${"x".repeat(90)}…`);
  expect(snippet({ Text: "", Files: [stored("n", "file")] })).toBe("(1 file)");
  expect(snippet({ Text: "", Files: [stored("s", "image")], Oversized: ["b"] })).toBe("(2 images)");
  expect(snippet({ Text: "", Files: [stored("n", "file"), stored("s", "image")] })).toBe(
    "(2 attachments)",
  );
});
