import { render } from "@solidjs/web";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { flush } from "solid-js";
import { action, fireResource, settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import { ComposerContext, pressStripControl } from "./ComposerContext";
import Environment, { newThread } from "./Environment";
import type { IWireShellItem } from "./Infrastructure/wire";
import { connect } from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import ThreadSession, { type IThreadSession, send, setDraft } from "./ThreadSession";

const PROJECT = { id: "project-1", title: "One", workspaceRoot: "/repo" };

Element.prototype.getAnimations = () => [];
let touch = false;
beforeEach(() => {
  touch = false;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: touch && query.includes("coarse"),
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function strip({
  started = false,
  persists = false,
  isRepo = true,
}: { started?: boolean; persists?: boolean; isRepo?: boolean } = {}) {
  let answer!: () => void;
  const server = await connect({
    ...(started ? { address: THREAD_ID } : {}),
    commands: {
      storedClientSettings: () => ({
        ...DEFAULT_CLIENT_SETTINGS,
        persistComposerContextStrip: persists,
      }),
      listBranches: () => ({ Refs: [], NextCursor: null, Total: 0 }),
      unapprovedLayout: () => [],
      startTurn: () => new Promise<void>((resolve) => (answer = resolve)),
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: { snapshotSequence: 1, projects: [PROJECT], threads: [] },
  } as unknown as IWireShellItem);
  const refName = isRepo ? "work" : null;
  const projection = emptyProjection();
  if (started)
    await server.sendThread(
      snapshotOf({ ...projection, thread: { ...projection.thread, branch: refName } }, 1),
    );
  else await server.runtime.dispatch(newThread, server.envId(), "project-1");
  await settled();
  const threadId = server.environment().Local.SelectedThreadId!;
  const session = () => server.session(threadId);
  await fireResource(server.runtime, session().Details!, "Details/Status", {
    WorkingTree: "a",
    BranchChanges: null,
    IsRepo: isRepo,
    RefName: refName,
  });
  await settled();

  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={session()}>
            <textarea data-composer-editor="" />
            <ComposerContext
              running={false}
              onPress={() => {}}
              onLeave={() => {}}
              focusPrompt={() => host.querySelector("textarea")!.focus()}
              permissions={<button aria-label="Permissions" />}
            />
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const control = (name: string) =>
    host.querySelector<HTMLElement>(`[data-composer-context] [aria-label^="${name}"]`);
  return {
    server,
    session,
    control,
    prompt: host.querySelector("textarea")!,
    shown: () =>
      [...host.querySelectorAll("[data-composer-context] [aria-label]")].map((node) =>
        node.getAttribute("aria-label"),
      ),
    pickNewWorktree: async () => {
      const trigger = control("Workspace")!;
      trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      trigger.click();
      flush();
      const item = [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find(
        (held) => held.textContent === "New worktree",
      )!;
      item.focus();
      item.click();
      await settled();
      flush();
    },
    answer: () => answer(),
  };
}

it("a new thread offers its workspace and branch beside the permissions", async () => {
  expect((await strip()).shown()).toEqual([
    "Workspace: Current checkout",
    "Branch: work",
    "Permissions",
  ]);
});

it("a new thread outside a repository offers only the permissions", async () => {
  expect((await strip({ isRepo: false })).shown()).toEqual(["Permissions"]);
});

it("a started thread shows the strip only with the setting on, and without the permissions", async () => {
  expect((await strip({ started: true })).shown()).toEqual([]);
  expect((await strip({ started: true, persists: true })).shown()).toEqual([
    "Workspace: Local checkout",
    "Branch: work",
  ]);
  expect((await strip({ started: true, persists: true, isRepo: false })).shown()).toEqual([]);
});

it("locks both controls while the first message is sent", async () => {
  const at = await strip();
  await at.server.runtime.dispatch(setDraft, at.session(), "go");
  const sending = at.server.runtime.dispatch(send, at.session());
  await vi.waitFor(() => {
    flush();
    expect((at.control("Branch") as HTMLButtonElement).disabled).toBe(true);
  });
  expect(at.control("Workspace")!.tagName).toBe("DIV");
  at.answer();
  await sending;
});

it("locks the workspace, not the branch, while several models are chosen", async () => {
  const at = await strip();
  const models = ["one", "two"].map((model) => ({ instanceId: "codex", model }) as never);
  await at.server.runtime.dispatch(
    action(function* choose(draft: IThreadSession) {
      draft.SeveralModels = models;
    }),
    at.session(),
  );
  flush();
  const locked = at.control("Workspace")!;
  expect([locked.tagName, locked.getAttribute("aria-label"), locked.dataset.tip]).toEqual([
    "DIV",
    "Workspace: New worktree",
    "Each model starts in its own worktree.",
  ]);
  expect((at.control("Branch") as HTMLButtonElement).disabled).toBe(false);
});

it("the shortcuts open the strip's menus, and leave a locked one alone", async () => {
  Element.prototype.checkVisibility = () => true;
  const at = await strip();
  const closePopups = vi.fn();
  const press = (command: "composer.workspace" | "composer.branch") => {
    pressStripControl(document.body, command, closePopups);
    flush();
  };
  press("composer.workspace");
  await vi.waitFor(() =>
    expect(document.querySelectorAll("[role=menuitemradio]").length).toBeGreaterThan(0),
  );
  press("composer.branch");
  await vi.waitFor(() => expect(document.querySelector("[role=listbox]")).not.toBeNull());
  expect(closePopups).toHaveBeenCalledTimes(2);
  at.prompt.focus();
  flush();

  await at.server.runtime.dispatch(setDraft, at.session(), "go");
  const sending = at.server.runtime.dispatch(send, at.session());
  await vi.waitFor(() => {
    flush();
    expect(at.control("Workspace")!.tagName).toBe("DIV");
  });
  press("composer.workspace");
  press("composer.branch");
  expect(closePopups).toHaveBeenCalledTimes(2);
  at.answer();
  await sending;
});

it("a pick puts the caret back in the prompt with a mouse", async () => {
  const at = await strip();
  await at.pickNewWorktree();
  expect(at.control("Workspace")!.getAttribute("aria-label")).toBe("Workspace: New worktree");
  expect(document.activeElement).toBe(at.prompt);
});

it("a pick on a touch screen focuses the prompt only if it was being typed in", async () => {
  touch = true;
  const idle = await strip();
  await idle.pickNewWorktree();
  expect(document.activeElement).not.toBe(idle.prompt);

  const typing = await strip();
  typing.prompt.focus();
  await typing.pickNewWorktree();
  expect(document.activeElement).toBe(typing.prompt);
});
