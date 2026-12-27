import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import { Composer } from "./Composer";
import { attachFileToDraft } from "./ComposerAttachments";
import Dictation from "./Dictation";
import Environment from "./Environment";
import { FolderCatalog } from "./FolderCatalog";
import { composerCaretImpl } from "./Infrastructure/composerRequests";
import OpenThread from "./OpenThread";
import { chipOf, commentOn } from "./testing/comments";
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

async function mount(message?: { text: string; records: unknown[] }) {
  // At the runner's phone width the box starts collapsed, and its editor can't take focus.
  await page.viewport(1000, 700);
  const startTurn = vi.fn();
  const files: string[] = [];
  const server = await connect({
    commands: { startTurn, composerCaret: composerCaretImpl.fn as never },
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
            attachments: [],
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
    await userEvent.keyboard("fix now{ArrowLeft}{ArrowLeft}{ArrowLeft}");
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
