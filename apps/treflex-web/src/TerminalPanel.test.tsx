import { render } from "@solidjs/web";
import type { KeybindingCommand } from "@t3tools/contracts";
import { flush, Show } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import Environment, { panelShortcuts } from "./Environment";
import type { IWireShellItem } from "./Infrastructure/wire";
import { surfaceId, terminalOf } from "./RightPanel";
import { RightPanelTabs } from "./RightPanelTabs";
import { type ITerminalOwner, runPanelShortcut } from "./shortcuts";
import { openTerminal } from "./Terminal";
import { TerminalPanel, TerminalTab } from "./TerminalPanel";
import { connect } from "./testing/server";
import { emptyProjection, snapshotOf } from "./testing/threadFixture";
import ThreadSession, { openDiff, openTerminalTab } from "./ThreadSession";

Element.prototype.getAnimations = () => [];

const disposers: (() => void)[] = [];
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.show = function show() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** The drawer open on `term-1`, and the panel holding the diff and two terminal tabs. */
async function mount(settings: Record<string, unknown> | null = null) {
  const ended: string[] = [];
  const server = await connect({
    commands: {
      branchDiff: () => ({ Diff: "", HeadRef: null, BaseRef: null, Truncated: false }),
      storedClientSettings: () => settings,
      closeTerminal: (effect: { TerminalId: string }) => void ended.push(effect.TerminalId),
    } as never,
  });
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
  await server.sendThread(
    snapshotOf({ ...projection, thread: { ...projection.thread, projectId: "p-1" } } as never, 1),
  );
  await server.runtime.dispatch(openTerminal, server.terminalId());
  await server.runtime.dispatch(openDiff, server.sessionId(), null, null);
  await server.runtime.dispatch(openTerminalTab, server.sessionId());
  await server.runtime.dispatch(openTerminalTab, server.sessionId());
  await settled();
  const right = () => server.session().Panels.Right;
  disposers.push(
    render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <ThreadSession value={server.session()}>
              <TerminalPanel state={server.session().Terminal} />
              <RightPanelTabs actions={[]} sheet={false} onAdd={() => {}} />
              <Show when={terminalOf(right())} keyed>
                {(state) => <TerminalTab state={state} onNew={() => {}} />}
              </Show>
            </ThreadSession>
          </Environment>
        </TreflexProvider>
      ),
      document.body.appendChild(document.createElement("div")),
    ),
  );
  flush();
  const settle = async () => {
    flush();
    await settled();
    flush();
  };
  const tab = (id: string) =>
    document.querySelector<HTMLElement>(`[data-tab-id="terminal:${id}"]`)!;
  const press = async (name: string) => {
    [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')]
      .find((held) => held.textContent?.trim() === name)!
      .click();
    await settle();
  };
  return {
    ended,
    press,
    tabs: () => right().Surfaces.map(surfaceId),
    question: () =>
      document.querySelector('[role="alertdialog"], dialog')?.querySelector("h2")?.textContent ??
      null,
    middleClick: async (id: string) => {
      tab(id).dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
      await settle();
    },
    fromMenu: async (id: string, item: string) => {
      tab(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      await settle();
      await press(item);
    },
    shortcut: async (command: KeybindingCommand, owner: ITerminalOwner | null) => {
      runPanelShortcut(
        command,
        server.runtime.select(panelShortcuts, server.environment()),
        (action, target, ...args) => server.runtime.dispatch(action, target as never, ...args),
        owner,
      );
      await settle();
    },
  };
}

type IMounted = Awaited<ReturnType<typeof mount>>;

const WAYS: [string, (held: IMounted) => Promise<void>, string, string[]][] = [
  ["a middle click", (held) => held.middleClick("term-2"), 'Close terminal "Terminal 2"?', ["2"]],
  [
    "the tab's menu",
    (held) => held.fromMenu("term-2", "Close"),
    'Close terminal "Terminal 2"?',
    ["2"],
  ],
  [
    "Close others",
    (held) => held.fromMenu("term-3", "Close others"),
    'Close terminal "Terminal 2"?',
    ["2"],
  ],
  ["Close all", (held) => held.fromMenu("term-3", "Close all"), "Close 2 terminals?", ["2", "3"]],
  [
    "the close tab shortcut",
    (held) => held.shortcut("rightPanel.close", null),
    'Close terminal "Terminal 3"?',
    ["3"],
  ],
  [
    "the close terminal shortcut in a tab",
    (held) => held.shortcut("terminal.close", "right-panel"),
    'Close terminal "Terminal 3"?',
    ["3"],
  ],
  [
    "the close terminal shortcut in the drawer",
    (held) => held.shortcut("terminal.close", "drawer"),
    'Close terminal "Terminal 1"?',
    ["1"],
  ],
];

describe("closing a terminal", () => {
  it.each(WAYS)(
    "%s asks first, and Cancel leaves everything open",
    async (_name, close, question, ids) => {
      const held = await mount();
      const before = held.tabs();
      await close(held);
      expect(held.question()).toBe(question);
      expect(held.ended).toEqual([]);
      await held.press("Cancel");
      expect(held.tabs()).toEqual(before);
      expect(held.ended).toEqual([]);
      await close(held);
      await held.press("Confirm");
      expect(held.ended.toSorted()).toEqual(ids.map((id) => `term-${id}`));
    },
  );

  it.each(WAYS)("%s closes at once with the setting off", async (_name, close, _question, ids) => {
    const held = await mount({ confirmTerminalClose: false });
    await close(held);
    expect(held.question()).toBeNull();
    expect(held.ended.toSorted()).toEqual(ids.map((id) => `term-${id}`));
  });

  it("doesn't ask for tabs without a terminal", async () => {
    const held = await mount();
    await held.fromMenu("term-2", "Close");
    await held.press("Confirm");
    await held.fromMenu("term-3", "Close");
    await held.press("Confirm");
    expect(held.tabs()).toEqual(["diff"]);
    await held.shortcut("rightPanel.close", null);
    expect(held.question()).toBeNull();
    expect(held.tabs()).toEqual([]);
  });
});
