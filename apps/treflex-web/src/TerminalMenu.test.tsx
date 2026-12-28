import { render } from "@solidjs/web";
import { AuthTerminalReadScope } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import Environment from "./Environment";
import type { ITerminalView } from "./Infrastructure/terminalSession";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openTerminal, TerminalShell } from "./Terminal";
import { TerminalMenu } from "./TerminalMenu";
import { setField } from "./testing/featureTree";
import { connect } from "./testing/server";
import { commandItem, emptyProjection, snapshotOf } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";
import { toastManager } from "./ui/toastStore";

Element.prototype.getAnimations = () => [];

const disposers: (() => void)[] = [];
beforeEach(() => {
  document.execCommand = () => false;
});
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mount(options: { selected?: string; readOnly?: boolean; asking?: boolean } = {}) {
  const server = await connect();
  await server.open();
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "p-1", title: "One", workspaceRoot: "/root", scripts: [] }],
      threads: [],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  const projection = emptyProjection();
  const question = {
    runtimeRequests: [
      { id: "r-1", kind: "user_input", status: "pending", responseCapability: { type: "live" } },
    ],
    turnItems: [
      {
        ...commandItem("asked", "run-1", 1),
        type: "user_input_request",
        requestId: "r-1",
        questions: [{ id: "q-1", header: "Q", question: "Which?", options: [] }],
      },
    ],
  };
  await server.sendThread(
    snapshotOf(
      {
        ...projection,
        thread: { ...projection.thread, projectId: "p-1" },
        ...(options.asking === true ? question : {}),
      } as never,
      1,
    ),
  );
  await server.runtime.dispatch(openTerminal, server.terminalId());
  if (options.readOnly === true) {
    await server.runtime.dispatch(setField, server.envId(), "Session", {
      authenticated: true,
      permissions: [AuthTerminalReadScope],
    });
  }
  let selected = options.selected ?? "";
  const calls: string[] = [];
  const view = {
    selection: () => (selected === "" ? null : { Text: selected, LineStart: 3, LineEnd: 4 }),
    selectedText: () => selected,
    clearSelection: () => (selected = ""),
    selectAll: () => calls.push("select all"),
    scrollToBottom: () => calls.push("latest"),
    paste: (text: string) => calls.push(`paste ${text}`),
    print: (message: string) => calls.push(message),
    takesMouse: (event: MouseEvent) => event.altKey,
    focus: () => calls.push("focus"),
  } as unknown as ITerminalView;
  const host = document.body.appendChild(document.createElement("div"));
  disposers.push(
    render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <ThreadSession value={server.session()}>
              <TerminalShell value={server.session().Terminal.Shells["term-1"]!}>
                <TerminalMenu host={host} view={view} />
              </TerminalShell>
            </ThreadSession>
          </Environment>
        </TreflexProvider>
      ),
      document.body.appendChild(document.createElement("div")),
    ),
  );
  flush();
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  return {
    server,
    calls,
    host,
    items,
    select: (text: string) => (selected = text),
    selected: () => selected,
    open: (init: MouseEventInit = {}) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, ...init });
      host.dispatchEvent(event);
      flush();
      return event;
    },
    pick: async (name: string) => {
      items()
        .find((item) => item.textContent?.trim() === name)!
        .click();
      flush();
      await settled();
    },
  };
}

const withClipboard = (clipboard: Partial<Clipboard> | undefined) => {
  const { userAgent, platform } = navigator;
  vi.stubGlobal("navigator", {
    userAgent,
    platform,
    ...(clipboard === undefined ? {} : { clipboard }),
  });
};

describe("the terminal's right-click menu", () => {
  it("offers a selection to the chat and the clipboard, and typing only to a session that may", async () => {
    const at = await mount({ readOnly: true });
    expect(at.open().defaultPrevented).toBe(true);
    const rows = () =>
      at
        .items()
        .map((item) => [item.textContent?.trim(), item.getAttribute("aria-disabled") === "true"]);
    expect(rows()).toEqual([
      ["Add to chat", true],
      ["Copy", true],
      ["Paste", true],
      ["Select all", false],
      ["Jump to latest", false],
    ]);
  });

  it("leaves a click to a program that tracks the mouse, without the browser's menu", async () => {
    const at = await mount();
    expect(at.open({ altKey: true }).defaultPrevented).toBe(true);
    expect(at.items()).toEqual([]);
  });

  it("adds what's selected to the message and clears it", async () => {
    const at = await mount({ selected: "$ ls\na.ts" });
    at.open();
    await at.pick("Add to chat");
    expect(at.server.session().Contexts).toMatchObject([
      { label: "Terminal 1 lines 3-4", text: "$ ls\na.ts" },
    ]);
    expect(at.selected()).toBe("");
    expect(at.calls).toEqual(["focus"]);
  });

  it("adds nothing once output has changed what's selected", async () => {
    const at = await mount({ selected: "$ ls" });
    at.open();
    at.select("other");
    await at.pick("Add to chat");
    expect(at.server.session().Contexts).toEqual([]);
    expect(at.selected()).toBe("other");
  });

  it("says why it adds nothing while a question holds the message box", async () => {
    const toast = vi.spyOn(toastManager, "add");
    const at = await mount({ selected: "$ ls", asking: true });
    at.open();
    await at.pick("Add to chat");
    expect(at.server.session().Contexts).toEqual([]);
    expect(toast.mock.calls[0]![0].title).toMatch(/can't be added to a question/);
  });

  it("types the clipboard, unless a newer paste overtook it", async () => {
    let answer!: (text: string) => void;
    withClipboard({ readText: () => new Promise((resolve) => (answer = resolve)) });
    const at = await mount();
    at.open();
    await at.pick("Paste");
    answer("echo hi");
    await vi.waitFor(() => expect(at.calls).toEqual(["paste echo hi", "focus"]));
    at.open();
    await at.pick("Paste");
    at.host.dispatchEvent(new Event("paste"));
    answer("late");
    await settled();
    expect(at.calls).toEqual(["paste echo hi", "focus"]);
  });

  it("says in the terminal when the clipboard is refused, or missing as over plain HTTP", async () => {
    const refuse = () => Promise.reject(new Error("denied"));
    withClipboard({ readText: refuse, writeText: refuse });
    const at = await mount({ selected: "$ ls" });
    at.open();
    await at.pick("Paste");
    await vi.waitFor(() =>
      expect(at.calls).toEqual(["Failed to read terminal input from the clipboard."]),
    );
    at.open();
    await at.pick("Copy");
    await vi.waitFor(() =>
      expect(at.calls.slice(1)).toEqual([
        "Failed to copy terminal selection to the clipboard.",
        "focus",
      ]),
    );
    withClipboard(undefined);
    at.open();
    await at.pick("Paste");
    expect(at.calls.at(-1)).toBe("Clipboard API is unavailable while reading terminal input.");
  });
});
