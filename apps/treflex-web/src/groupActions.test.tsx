import { type JSX, render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment, { newThread } from "./Environment";
import { newThreadInGroup, pinThreads, setThreadGroup } from "./groupActions";
import { ThreadMenu } from "./HeaderActions";
import type { IStartTurn, IThreadCommand } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { sidebarLayout } from "./Preferences";
import Shell from "./Shell";
import { configSnapshot, connect, replayProvider, WIRE_SETTINGS } from "./testing/server";
import { type IGroupRequest, ThreadGroupDialog } from "./ThreadGroupDialog";
import { ThreadGroupItems } from "./ThreadGroupItems";
import type { IThreadGroup } from "./threadGroups";
import { send, setDraft } from "./ThreadSession";
import { MenuPopup } from "./ui/Menu";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
window.matchMedia ??= () => ({ matches: false }) as MediaQueryList;
Element.prototype.getAnimations = () => [];
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

const AT = "2026-01-01T00:00:00.000Z";
const BUGS = { id: "g-bugs", name: "Bugs" } as IThreadGroup;
const ICON = { kind: "lucide", name: "bug", color: "red" } as const;

const row = (id: string, group: object | null = null) => ({
  id,
  projectId: "p-1",
  title: id,
  status: "idle",
  archivedAt: null,
  settledOverride: null,
  createdAt: AT,
  updatedAt: AT,
  latestRunId: null,
  activeProviderThreadId: null,
  pendingRuntimeRequest: null,
  modelSelection: { instanceId: "devReplay", model: "showcase" },
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  group,
});

async function setup(threads: object[]) {
  const sent: [string, IThreadCommand][] = [];
  const turns: IStartTurn[] = [];
  const refused = new Set<string>();
  const server = await connect({
    commands: {
      threadCommand: ({ ThreadId: threadId, Command: command }) => {
        if (refused.has(threadId)) throw serverFailure("group changed");
        sent.push([threadId, command]);
      },
      startTurn: (effect: IStartTurn) => void turns.push(effect),
    },
  });
  const turnGroups = (on: boolean) => {
    const snapshot = configSnapshot([replayProvider()], {
      ...WIRE_SETTINGS,
      favorites: [],
      threadGroupsEnabled: on,
    });
    return server.sendConfig({
      ...snapshot,
      config: { ...snapshot.config, environment: { capabilities: {} } },
    });
  };
  await turnGroups(true);
  let sequence = 0;
  const list = async (next: object[]) => {
    sequence += 1;
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: sequence,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/one", archivedAt: null }],
        threads: next,
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    flush();
  };
  await list(threads);
  const show = (view: () => JSX.Element) => {
    const host = document.body.appendChild(document.createElement("div"));
    const dispose = render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <Shell value={server.environment().Replica.Shell}>{view()}</Shell>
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
    return host;
  };
  return { server, sent, turns, refused, turnGroups, list, show };
}

it("only threads outside the group move into it, each from the group it's in now", async () => {
  const { server, sent, refused } = await setup([
    row("t-1"),
    row("t-2", { id: "g-old", name: "Old" }),
    row("t-3", BUGS),
  ]);
  const move = (group: IThreadGroup | null) =>
    server.runtime.dispatch(setThreadGroup, server.envId(), ["t-1", "t-2", "t-3"], group);
  refused.add("t-2");
  expect(await move(BUGS)).toBe(false);
  expect(sent).toEqual([["t-1", { Kind: "group", Group: BUGS, Expected: null }]]);
  expect(server.takeToasts()).toMatchObject([
    { Kind: "error", Title: "Some threads could not be updated", Description: "group changed" },
  ]);
  sent.length = 0;
  refused.clear();
  expect(await move(null)).toBe(true);
  expect(sent.map(([id]) => id)).toEqual(["t-2", "t-3"]);
});

it("pins a group's threads last first, so they land in the order they had", async () => {
  const { server, sent } = await setup([row("t-1", BUGS), row("t-2", BUGS)]);
  await server.runtime.dispatch(pinThreads, server.envId(), ["t-1", "t-2"]);
  expect(sent).toEqual([
    ["t-2", { Kind: "pin" }],
    ["t-1", { Kind: "pin" }],
  ]);
});

it("a new thread in a group is its own draft, and starts in the group as it's named by then", async () => {
  const { server, turns, list, turnGroups } = await setup([row("t-1", BUGS)]);
  const { runtime } = server;
  await runtime.dispatch(newThread, server.envId(), "p-1");
  const plain = server.environment().Local.SelectedThreadId!;
  await runtime.dispatch(newThreadInGroup, server.envId(), "p-1", BUGS);
  const drafted = server.environment().Local.SelectedThreadId!;
  expect(drafted).not.toBe(plain);
  await runtime.dispatch(newThread, server.envId(), "p-1");
  expect(server.environment().Local.SelectedThreadId).toBe(plain);

  await list([row("t-1", { ...BUGS, name: "Defects", icon: ICON })]);
  await runtime.dispatch(setDraft, server.sessionId(drafted), "hello");
  await runtime.dispatch(send, server.sessionId(drafted));
  await settled();
  expect(turns[0]!.NewThread).toMatchObject({
    Group: { id: "g-bugs", name: "Defects", icon: ICON },
  });

  await runtime.dispatch(newThreadInGroup, server.envId(), "p-1", BUGS);
  const second = server.environment().Local.SelectedThreadId!;
  await turnGroups(false);
  await runtime.dispatch(setDraft, server.sessionId(second), "hello");
  await runtime.dispatch(send, server.sessionId(second));
  await settled();
  expect(turns[1]!.NewThread).not.toHaveProperty("Group");
});

it("with thread groups off, the sidebar and the menus show none the server still sends", async () => {
  const { server, turnGroups, show } = await setup([row("t-1", BUGS), row("t-2")]);
  const layout = () => server.runtime.select(sidebarLayout, server.environment());
  const thread = () => server.environment().Replica.Shell.Threads["t-1"]!;
  show(() => (
    <MenuPopup anchor={{ X: 0, Y: 0 }} onClose={() => {}}>
      <ThreadGroupItems threads={[thread()]} onChoose={() => {}} />
    </MenuPopup>
  ));
  const items = () =>
    [...document.querySelectorAll("[role=menuitem]")].map((item) => item.textContent);
  expect(Object.keys(layout().Groups!.Headings)).toEqual(["folder:p-1:g-bugs"]);
  expect(items()).toEqual(["Move to group…", "Remove from group"]);
  await turnGroups(false);
  flush();
  expect(layout().Groups).toBeNull();
  expect(layout().Visible.every((held) => held.group == null)).toBe(true);
  expect(items()).toEqual([]);
});

it("the dialog joins a group by its name, and stays open to retry a thread that didn't move", async () => {
  const { sent, refused, show } = await setup([row("t-1"), row("t-2"), row("t-3", BUGS)]);
  let closed = 0;
  const request: IGroupRequest = { Kind: "add", Ids: ["t-1", "t-2"] };
  show(() => <ThreadGroupDialog request={request} onClose={() => (closed += 1)} />);
  const input = document.querySelector<HTMLInputElement>('[aria-label="Group name"]')!;
  const submit = () => document.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
  };
  expect(submit().disabled).toBe(true);
  type("Later");
  expect(submit().textContent).toBe("Create group");
  type("bugs");
  expect(submit().textContent).toBe("Add to group");

  refused.add("t-2");
  submit().click();
  await settled();
  flush();
  expect(sent).toEqual([["t-1", { Kind: "group", Group: BUGS, Expected: null }]]);
  expect(closed).toBe(0);
  expect(submit().disabled).toBe(false);
  refused.clear();
  submit().click();
  await settled();
  expect(closed).toBe(1);
});

it("the thread header's menu moves its thread between groups, only while groups are on", async () => {
  const { sent, turnGroups, show } = await setup([row("t-1", BUGS)]);
  const host = show(() => <ThreadMenu threadId="t-1" items={[]} ref={() => {}} />);
  const button = host.querySelector<HTMLButtonElement>('[aria-label="Thread actions"]')!;
  const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
  const press = (label: string) => {
    button.click();
    flush();
    items()
      .find((item) => item.textContent === label)!
      .click();
    flush();
  };
  press("Move to group…");
  expect(document.querySelector('dialog [aria-label="Group name"]')).not.toBeNull();
  press("Remove from group");
  await settled();
  expect(sent).toEqual([["t-1", { Kind: "group", Group: null, Expected: BUGS }]]);
  await turnGroups(false);
  button.click();
  flush();
  expect(items().map((item) => item.textContent)).not.toContain("Remove from group");
});

it("editing a group changes every thread in it, and can take its icon off", async () => {
  const held = { ...BUGS, icon: ICON };
  const { sent, show } = await setup([row("t-1", held), row("t-2", BUGS), row("t-3")]);
  show(() => (
    <ThreadGroupDialog
      request={{ Kind: "rename", Group: held as IThreadGroup }}
      onClose={() => {}}
    />
  ));
  const name = document.querySelector<HTMLInputElement>("dialog input")!;
  expect(name.value).toBe("Bugs");
  name.value = "Defects";
  name.dispatchEvent(new InputEvent("input", { bubbles: true }));
  [...document.querySelectorAll("button")]
    .find((button) => button.textContent === "Remove icon")!
    .click();
  flush();
  document.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
  await settled();
  const Group = { id: "g-bugs", name: "Defects" };
  expect(sent).toEqual([
    ["t-1", { Kind: "group", Group, Expected: held }],
    ["t-2", { Kind: "group", Group, Expected: BUGS }],
  ]);
});
