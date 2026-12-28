import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished } from "vite-plus/test";

import Environment, { newThread } from "./Environment";
import type { IProjectCommand } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireProject, IWireShellItem } from "./Infrastructure/wire";
import { folderDot, FolderHeader, ProjectMenu } from "./ProjectFolder";
import Shell from "./Shell";
import { connect } from "./testing/server";
import { setDraft } from "./ThreadSession";
import { toastManager } from "./ui/toastStore";

Element.prototype.getAnimations = () => [];

const PROJECT = { id: "p-1", title: "One-off", workspaceRoot: "/code/one-off", archivedAt: null };

async function setup() {
  const sent: IProjectCommand["Kind"][] = [];
  const answers = { refuse: false };
  const server = await connect({
    commands: {
      projectCommand: async ({ Command: command }) => {
        if (answers.refuse) throw serverFailure("busy");
        sent.push(command.Kind);
        await server.sendShell({
          kind: "project.updated",
          sequence: sent.length + 1,
          project: {
            ...PROJECT,
            archivedAt: command.Kind === "archive" ? "2026-01-01T00:00:00.000Z" : null,
          },
        } as unknown as IWireShellItem);
      },
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: { snapshotSequence: 1, projects: [PROJECT], threads: [], archivedThreads: [] },
  } as unknown as IWireShellItem);
  onTestFinished(() => {
    for (const { id } of toastManager.toasts) toastManager.remove(id);
  });
  const project = () => server.environment().Replica.Shell.Projects["p-1"] as IWireProject;
  const pick = async (label: string) => {
    const host = document.body.appendChild(document.createElement("div"));
    const nothing = () => {};
    const dispose = render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <ProjectMenu
              project={project()}
              x={0}
              y={0}
              onRename={nothing}
              onRemove={nothing}
              onHide={nothing}
              onClose={nothing}
            />
          </Environment>
        </TreflexProvider>
      ),
      host,
    );
    flush();
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
      (held) => held.textContent?.trim() === label,
    );
    item?.click();
    dispose();
    host.remove();
    expect(item, `the ${label} item`).toBeDefined();
    await settled();
  };
  const toasts = () => toastManager.toasts.filter((toast) => toast.transitionStatus !== "ending");
  return { server, sent, answers, project, pick, toasts };
}

it("a folder marks an archived project, and its actions button opens the menu under the row", async () => {
  const { server, project, pick } = await setup();
  const opened: [number, number][] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const nothing = () => {};
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <Shell value={server.environment().Replica.Shell}>
            <FolderHeader
              folder={{ ProjectId: "p-1", Project: project(), Threads: [] }}
              open
              renaming={false}
              draggable={false}
              onToggle={nothing}
              onMenu={(x, y) => opened.push([x, y])}
              onRenamed={nothing}
              onDragStart={nothing}
            />
          </Shell>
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
  const archived = () => host.querySelector('[role=img][aria-label="Archived"]');
  expect(archived()).toBeNull();
  await pick("Archive project");
  flush();
  expect(archived()).not.toBeNull();

  const header = host.querySelector("[data-folder-header]")!;
  header.getBoundingClientRect = () => new DOMRect(8, 200, 240, 28);
  const button = host.querySelector('[aria-label="Project actions"]')!;
  const click = (init: MouseEventInit) =>
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init }));
  click({ detail: 0 });
  click({ detail: 1, clientX: 230, clientY: 214 });
  expect(opened).toEqual([
    [8, 228],
    [230, 214],
  ]);
});

it("a closed folder's dot shows the thread that matters most", () => {
  expect(folderDot(["done", "working", "failed", "approval"])).toBe("attention");
  expect(folderDot(["done", "working", "failed"])).toBe("failed");
  expect(folderDot(["done", "ready", "waiting"])).toBe("working");
  expect(folderDot(["ready", "done"])).toBe("unread");
  expect(folderDot(["ready"])).toBeNull();
});

it("archiving a project from its menu offers an Undo, and keeps its open new-thread draft", async () => {
  const { server, sent, project, pick, toasts } = await setup();
  await server.runtime.dispatch(newThread, server.envId(), "p-1");
  const draftId = server.environment().Local.SelectedThreadId!;
  await server.runtime.dispatch(setDraft, server.sessionId(draftId), "half a thought");
  await pick("Archive project");
  expect(project().archivedAt).not.toBeNull();
  expect(server.environment().Local.SelectedThreadId).toBe(draftId);
  expect(server.session(draftId).Draft).toBe("half a thought");
  expect(toasts().map((toast) => toast.title)).toEqual(["Archived One-off"]);
  toasts()[0]!.actionProps!.onClick!(new MouseEvent("click"));
  await settled();
  expect(sent).toEqual(["archive", "unarchive"]);
  expect(project().archivedAt).toBeNull();
  expect(toasts()).toEqual([]);
});

it("unarchiving from the menu takes away the Undo", async () => {
  const { sent, pick, toasts } = await setup();
  await pick("Archive project");
  await pick("Unarchive project");
  expect(sent).toEqual(["archive", "unarchive"]);
  expect(toasts()).toEqual([]);
});

it("a refused archive says so and offers no Undo", async () => {
  const { server, answers, project, pick, toasts } = await setup();
  answers.refuse = true;
  await pick("Archive project");
  expect(server.takeToasts()).toEqual([
    { Kind: "error", Title: "Failed to archive project", Description: "busy" },
  ]);
  expect(toasts()).toEqual([]);
  expect(project().archivedAt).toBeNull();
});
