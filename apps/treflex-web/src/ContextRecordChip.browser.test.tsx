import { COMPOSER_CONTEXT_CLIPBOARD_MIME } from "@t3tools/shared/composerContextClipboard";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import { Composer } from "./Composer";
import { attachFileToDraft } from "./ComposerAttachments";
import { COMPOSER_CARET_EVENT, type IComposerCaretRequest } from "./composerFocus";
import { copiedContext } from "./contextRecords";
import Dictation from "./Dictation";
import Environment from "./Environment";
import { FolderCatalog } from "./FolderCatalog";
import { composerCaretImpl } from "./Infrastructure/composerRequests";
import OpenThread from "./OpenThread";
import { chipOf, commentOn } from "./testing/comments";
import { RECORDS } from "./testing/contextRecords";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import {
  commandItem,
  emptyProjection,
  localRow,
  snapshotOf,
  THREAD_ID,
} from "./testing/threadFixture";
import ThreadSession, { addContextRecord, replaceContextRecord } from "./ThreadSession";
import { TimelineRow } from "./TimelineRows";
import { toastManager } from "./ui/toastStore";

const ONE = commentOn("review-comment_1");
const QUOTE = commentOn("review-comment_2", "");

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

async function mount(message?: { text: string; records: unknown[]; attachments?: unknown[] }) {
  // At the runner's phone width the box starts collapsed, and its editor can't take focus.
  await page.viewport(1000, 700);
  const startTurn = vi.fn();
  const files: string[] = [];
  const server = await connect({
    commands: {
      startTurn,
      composerCaret: composerCaretImpl.fn as never,
      assetUrl: () => ({ Url: "data:,", ExpiresAt: Number.MAX_SAFE_INTEGER }),
    },
    resources: {
      supplies: {
        "Composer/Files": (_ctx: unknown, added: ReadonlyArray<{ File: File }>) => {
          files.push(...added.map((entry) => entry.File.name));
          return { Picked: [], Error: null, Preparing: 0 };
        },
      },
    },
  });
  const snapshot = configSnapshot([replayProvider()]);
  const config = { ...snapshot.config, environment: { capabilities: {} } };
  await server.sendConfig({ ...snapshot, config });
  await server.open();
  const items =
    message === undefined
      ? []
      : [
          {
            ...commandItem("said", "run-1", 1),
            type: "user_message",
            messageId: "m-1",
            text: message.text,
            attachments: message.attachments ?? [],
            context: { version: 1, records: message.records },
          },
        ];
  const visibleTurnItems = items.map((item, index) => localRow(item as never, index));
  await server.sendThread(
    snapshotOf({ ...emptyProjection(), turnItems: items, visibleTurnItems } as never, 1),
  );
  await server.sendThread({ kind: "synchronized" });
  const host = document.body.appendChild(document.createElement("div"));
  disposers.push(
    render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <Dictation value={server.environment().Local.Dictation}>
              <ThreadSession value={server.session()}>
                <OpenThread value={server.thread()}>
                  <FolderCatalog>
                    {message === undefined ? <Composer /> : <TimelineRow id="said" meta={false} />}
                  </FolderCatalog>
                </OpenThread>
              </ThreadSession>
            </Dictation>
          </Environment>
        </TreflexProvider>
      ),
      host,
    ),
  );
  flush();
  return {
    server,
    host,
    startTurn,
    files,
    editor: host.querySelector<HTMLElement>("[data-composer-editor]")!,
    draft: () => server.session().Draft,
    caret: () => {
      const request: IComposerCaretRequest = { ThreadId: THREAD_ID, Caret: null };
      window.dispatchEvent(new CustomEvent(COMPOSER_CARET_EVENT, { detail: request }));
      return request.Caret?.At;
    },
    add: async (record = ONE) => {
      await server.runtime.dispatch(addContextRecord, server.sessionId(), record);
      flush();
    },
    chip: () =>
      [...host.querySelectorAll<HTMLElement>("button")].find((entry) =>
        entry.textContent?.includes(ONE.label),
      ),
  };
}

describe("a comment in the message box", () => {
  it("goes in at the caret, and typing carries on after it", async () => {
    const at = await mount();
    at.editor.focus();
    await userEvent.keyboard("fix now");
    // ProseMirror puts its own caret back 20 ms after a focus, which can undo an arrow key's move
    // before it hears of it.
    await expect
      .poll(async () => {
        if (at.caret() !== "fix ".length)
          await userEvent.keyboard("{Home}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}");
        return at.caret();
      })
      .toBe("fix ".length);
    await at.add();
    expect(at.draft()).toBe(`fix ${chipOf(ONE)} now`);
    expect(at.chip()).toBeDefined();
    await userEvent.keyboard("please ");
    expect(at.draft()).toBe(`fix ${chipOf(ONE)} please now`);
  });

  it("takes no focus, and shows its note and lines when pressed", async () => {
    const at = await mount();
    const focus = vi.spyOn(at.editor, "focus");
    await at.add();
    expect(focus).not.toHaveBeenCalled();
    expect(at.editor.contains(document.activeElement)).toBe(false);
    await userEvent.click(at.chip()!);
    const card = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>("[role=dialog]");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(card.textContent).toContain("src/a.ts");
    expect(card.textContent).toContain("L4 to L5");
    expect(card.textContent).toContain("Rename this");
    expect(card.textContent).toContain("const b = 2;");
  });

  it("names the lines its record has moved to", async () => {
    const at = await mount();
    await at.add();
    const moved = { ...ONE, label: "a.ts L9 to L10", rangeLabel: "L9 to L10" } as typeof ONE;
    await at.server.runtime.dispatch(replaceContextRecord, at.server.sessionId(), moved);
    flush();
    await expect.element(page.getByRole("button", { name: /a\.ts L9 to L10/ })).toBeVisible();
    expect(at.chip()).toBeUndefined();
  });

  it("goes with its record on Backspace, and undo brings both back to be sent", async () => {
    const at = await mount();
    at.editor.focus();
    await at.add();
    await userEvent.keyboard("{Backspace}{Backspace}");
    expect(at.draft()).toBe("");
    expect(at.server.stored.Drafts.get(THREAD_ID)?.Contexts).toBeUndefined();
    await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
    expect(at.draft()).toContain(chipOf(ONE));
    expect(at.chip()).toBeDefined();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(at.startTurn).toHaveBeenCalledOnce());
    expect(at.startTurn.mock.calls[0]![0]).toMatchObject({
      Text: chipOf(ONE),
      Context: { version: 1, records: [ONE] },
    });
  });
});

const dialogText = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const pressed = async (host: HTMLElement, name: string) => {
  const chip = [...host.querySelectorAll<HTMLElement>("button")].find((entry) =>
    entry.textContent?.includes(name),
  );
  await userEvent.click(chip!);
  await vi.waitFor(() => expect(dialogText()).not.toBe(""));
  const said = dialogText();
  await userEvent.click(chip!);
  await vi.waitFor(() => expect(dialogText()).toBe(""));
  return said;
};
const everyChip = Object.values(RECORDS).map(chipOf).join(" ");
const clipboardEvent = (type: string, clipboardData = new DataTransfer()) =>
  new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true });

describe("the other kinds of context", () => {
  it.each([
    ["sent", async () => mount({ text: everyChip, records: Object.values(RECORDS) })],
    [
      "draft",
      async () => {
        const at = await mount();
        for (const record of Object.values(RECORDS)) await at.add(record);
        return at;
      },
    ],
  ])("show what they stand for when %s", async (_where, open) => {
    const { host } = await open();
    expect(host.querySelector("[data-state=unresolved]")).toBeNull();
    const terminal = await pressed(host, "Terminal 1 lines 3-4");
    expect(terminal).toContain("Lines 3–4");
    expect(terminal).toContain("2 failed");
    const element = await pressed(host, "button.pay");
    expect(element).toContain("src/Pay.tsx:12");
    expect(element).toContain("color: red;");
    const annotation = await pressed(host, "Checkout");
    expect(annotation).toContain("Screenshot unavailable");
    expect(annotation).toContain("Make this bigger");
    expect(annotation).toContain("1 selected element, 1 style change");
    expect(
      host.querySelector("[aria-label='Open merged pull request #42: Fix the pay button']"),
    ).not.toBeNull();
    expect(host.querySelector("[aria-label='Preview src/Pay.tsx']")).not.toBeNull();
    expect(host.querySelector("[aria-label='Machine, Build box']")).not.toBeNull();
    expect(host.textContent).toContain("Far thread");
    expect(host.textContent).toContain("Deploy");
    expect(host.textContent).toContain("The tests pass");
  });

  it("marks a chip with nothing behind it, and terminal text that is gone", async () => {
    const at = await mount({
      text: `${chipOf(RECORDS.terminal)} ${chipOf(RECORDS.element)}`,
      records: [{ ...RECORDS.terminal, text: "" }],
    });
    expect(at.host.querySelector("[data-state=invalid]")?.textContent).toContain("Terminal 1");
    const lost = at.host.querySelector<HTMLElement>("[data-state=unresolved]");
    expect(lost?.getAttribute("aria-label")).toBe("Unavailable context, button.pay");
    expect(lost?.dataset.tip).toBe("This context is no longer available.");
  });

  it("names a sent file in the words, and leaves a sound file to its player", async () => {
    const file = (id: string, name: string, mimeType: string) => ({
      attachment: { type: "file", id, name, mimeType, sizeBytes: 10 },
      record: {
        version: 1,
        kind: "file",
        contextId: `file_${id}`,
        label: name,
        attachmentId: id,
        name,
        mimeType,
        sizeBytes: 10,
      },
    });
    const files = [file("f1", "notes.txt", "text/plain"), file("f2", "song.mp3", "audio/mpeg")];
    const at = await mount({
      text: `read ${files.map(({ record }) => chipOf(record as never)).join(" ")} now`,
      records: files.map(({ record }) => record),
      attachments: files.map(({ attachment }) => attachment),
    });
    expect(at.host.querySelector("[aria-label='File attachment, notes.txt']")).not.toBeNull();
    expect(at.host.querySelector("[aria-label='File attachment, song.mp3']")).toBeNull();
    expect(at.host.querySelector("[data-state=unresolved]")).toBeNull();
  });

  it("opens a sent image from its chip, and again after closing it", async () => {
    const image = { name: "shot.png", mimeType: "image/png", sizeBytes: 10 };
    const record = {
      ...image,
      version: 1,
      kind: "image",
      contextId: "image_i1",
      label: "shot.png",
      attachmentId: "i1",
    };
    await mount({
      text: `see ${chipOf(record as never)} now`,
      records: [record],
      attachments: [{ ...image, type: "image", id: "i1" }],
    });
    const chip = page.getByRole("button", { name: "Image attachment, shot.png" });
    const close = page.getByRole("button", { name: "Close image preview" });
    for (let time = 0; time < 2; time++) {
      await chip.click();
      await expect.element(close).toBeVisible();
      await close.click();
      await expect.element(close).not.toBeInTheDocument();
    }
  });
});

describe("copying a chip", () => {
  const copyAll = (host: HTMLElement, from: Element) => {
    const event = clipboardEvent("copy");
    from.dispatchEvent(event);
    expect(host.contains(from)).toBe(true);
    return event.clipboardData!;
  };
  const selectAll = (element: Element) => document.getSelection()!.selectAllChildren(element);

  it("brings its record into another draft, by either clipboard flavour", async () => {
    const from = await mount();
    from.editor.focus();
    await from.add(RECORDS.terminal);
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    const copied = copyAll(from.host, from.editor);
    expect(copied.getData("text/plain")).toContain(chipOf(RECORDS.terminal));
    const htmlOnly = new DataTransfer();
    for (const type of ["text/plain", "text/html"]) htmlOnly.setData(type, copied.getData(type));
    for (const clipboard of [copied, htmlOnly]) {
      const to = await mount();
      to.editor.focus();
      to.editor.dispatchEvent(clipboardEvent("paste", clipboard));
      flush();
      expect(to.draft()).toContain(chipOf(RECORDS.terminal));
      expect(to.server.session().Contexts).toEqual([RECORDS.terminal]);
      expect(await pressed(to.host, "Terminal 1 lines 3-4")).toContain("2 failed");
    }
  });

  it("gives a record another id when the draft has its id for something else", async () => {
    const at = await mount();
    at.editor.focus();
    await at.add(RECORDS.terminal);
    const other = { ...RECORDS.terminal, text: "all passed" } as typeof RECORDS.terminal;
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", chipOf(other));
    clipboard.setData(
      COMPOSER_CONTEXT_CLIPBOARD_MIME,
      copiedContext(chipOf(other), [other], { EnvironmentId: "env-1", ThreadId: null })!,
    );
    at.editor.dispatchEvent(clipboardEvent("paste", clipboard));
    flush();
    const [first, second] = at.server.session().Contexts;
    expect(first).toEqual(RECORDS.terminal);
    expect(second).toMatchObject({ kind: "terminal", text: "all passed" });
    expect(second!.contextId).not.toBe(first!.contextId);
    expect(at.draft()).toContain(chipOf(second!));
  });

  it("marks one pasted as plain text only", async () => {
    const at = await mount();
    at.editor.focus();
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", chipOf(RECORDS.terminal));
    at.editor.dispatchEvent(clipboardEvent("paste", clipboard));
    flush();
    expect(at.host.querySelector<HTMLElement>("[data-state=unresolved]")?.dataset.tip).toBe(
      "This context is no longer available. Remove it or attach it again.",
    );
  });

  it("carries the records of the chips selected in a sent message, and no others", async () => {
    const at = await mount({
      text: `see ${chipOf(RECORDS.terminal)}\n\nand ${chipOf(RECORDS.element)}`,
      records: [RECORDS.terminal, RECORDS.element],
    });
    const [first] = at.host.querySelectorAll("p");
    selectAll(first!);
    const copied = copyAll(at.host, first!);
    expect(copied.getData("text/plain")).toBe(`see ${chipOf(RECORDS.terminal)}`);
    const fragment = JSON.parse(copied.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME)) as {
      records: unknown[];
    };
    expect(fragment.records).toEqual([RECORDS.terminal]);
    expect(copied.getData("text/html")).toContain("data-t3-context-fragment");
  });

  it("copies a whole sent message with its records, and its lost chips as words", async () => {
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const text = `see ${chipOf(RECORDS.terminal)}`;
    const copy = async (records: unknown[]) => {
      const { host } = await mount({ text, records });
      host.querySelector<HTMLElement>("[aria-label='Copy message']")!.click();
    };
    await copy([RECORDS.terminal]);
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
    const [item] = write.mock.calls[0]![0];
    expect(await (await item!.getType("text/plain")).text()).toBe(text);
    expect(await (await item!.getType("text/html")).text()).toContain("data-t3-context-fragment");
    await copy([]);
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("see Terminal 1 lines 3-4"));
    vi.restoreAllMocks();
  });

  it("leaves a copy of plain words to the browser", async () => {
    const at = await mount({
      text: `words\n\n${chipOf(RECORDS.terminal)}`,
      records: [RECORDS.terminal],
    });
    const words = at.host.querySelector("p")!;
    selectAll(words);
    const event = clipboardEvent("copy");
    words.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe("attaching a file from elsewhere", () => {
  it("holds the send until the file is read, then attaches it", async () => {
    const at = await mount();
    at.editor.focus();
    await userEvent.keyboard("look");
    const said = vi.spyOn(toastManager, "add");
    let give!: (file: File) => void;
    const taken = attachFileToDraft(THREAD_ID, () => new Promise((resolve) => (give = resolve)));
    await userEvent.keyboard("{Enter}");
    expect(at.startTurn).not.toHaveBeenCalled();
    expect(at.server.takeToasts()).toMatchObject([
      { Title: "Still bringing attached context into this message." },
    ]);
    give(new File(["a"], "a.png", { type: "image/png" }));
    expect([await taken, said.mock.calls]).toEqual([true, []]);
    expect(at.files).toEqual(["a.png"]);
    await settled();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(at.startTurn).toHaveBeenCalledOnce());
  });

  it("frees the send when the file can't be read, or no message box takes it", async () => {
    const at = await mount();
    at.editor.focus();
    await userEvent.keyboard("look");
    expect(await attachFileToDraft(THREAD_ID, () => Promise.reject(new Error("Gone.")))).toBe(
      false,
    );
    expect(await attachFileToDraft("elsewhere", async () => new File([], "b"))).toBe(false);
    expect(at.files).toEqual([]);
    await settled();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(at.startTurn).toHaveBeenCalledOnce());
  });
});

describe("a comment in a sent message", () => {
  it("is a chip with its card in the text, and a quote is a card below it", async () => {
    const at = await mount({
      text: `see ${chipOf(ONE)} and ${chipOf(QUOTE)}`,
      records: [ONE, QUOTE],
    });
    expect(at.host.querySelector("a[href^=t3-context]")).toBeNull();
    const quote = [...at.host.querySelectorAll<HTMLElement>("button")].find((entry) =>
      entry.textContent?.includes("const a = 1;"),
    )!;
    expect(quote.textContent).toContain("4");
    await userEvent.click(quote);
    await vi.waitFor(() =>
      expect(document.querySelector("[role=dialog]")?.textContent).toContain("const b = 2;"),
    );
    await userEvent.click(quote);
    await vi.waitFor(() => expect(document.querySelector("[role=dialog]")).toBeNull());
    await userEvent.click(at.chip()!);
    await vi.waitFor(() =>
      expect(document.querySelector("[role=dialog]")?.textContent).toContain("Rename this"),
    );
  });

  it("shows a message that is only a quote", async () => {
    const at = await mount({ text: chipOf(QUOTE), records: [QUOTE] });
    expect(at.host.textContent).toContain("const a = 1;");
  });
});
