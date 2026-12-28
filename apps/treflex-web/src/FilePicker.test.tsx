import { render } from "@solidjs/web";
import { createSignal, flush, Show, useContext } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished } from "vite-plus/test";

import { CommandPalette } from "./CommandPalette";
import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { type IPaletteView, NavigationContext } from "./navigation";
import { surfaceId } from "./RightPanel";
import { connect } from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";

HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.show ??= HTMLDialogElement.prototype.showModal;
HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
  this.open = false;
};
Element.prototype.getAnimations ??= () => [];
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

type ISearch = { Cwd: string; Query: string; Kind?: string };

const shell = {
  kind: "snapshot",
  snapshot: {
    snapshotSequence: 1,
    projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
    threads: [
      {
        id: THREAD_ID,
        projectId: "project-1",
        updatedAt: "2026-01-01T00:00:00.000Z",
        title: "Thread",
        status: "idle",
        archivedAt: null,
        latestRunId: null,
        activeProviderThreadId: null,
        pendingRuntimeRequest: null,
        modelSelection: { instanceId: "devReplay", model: "showcase" },
        lineage: { rootThreadId: THREAD_ID, parentThreadId: null, relationshipToParent: null },
      },
    ],
    archivedThreads: [],
  },
} as unknown as IWireShellItem;

/** The palette open at `view`, over a thread or over none. Each search waits for `answer`. */
async function palette(view: IPaletteView, { thread = true } = {}) {
  const searches: Array<ISearch & { answer: (...paths: string[]) => void; fail: () => void }> = [];
  const server = await connect({
    commands: {
      delay: () => {},
      searchThreads: () => ({ Matches: [], Older: null }),
      searchEntries: ({ Cwd, Query, Kind }: ISearch) =>
        new Promise((resolve, reject) => {
          searches.push({
            Cwd,
            Query,
            ...(Kind === undefined ? {} : { Kind }),
            answer: (...paths) =>
              resolve({ Entries: paths.map((path) => ({ path, kind: "file" })), Truncated: false }),
            fail: () => reject(serverFailure("The folder is gone.")),
          });
        }),
      readProjectFile: () => ({ Kind: "text", Contents: "", ByteLength: 0, Truncated: false }),
    },
  });
  await server.sendShell(shell);
  if (thread) {
    await server.open();
    await server.sendThread(snapshotOf(emptyProjection(), 1));
  }
  const [shown, setShown] = createSignal<IPaletteView | null>(view);
  const Mounted = () => {
    const navigation = useContext(NavigationContext);
    return (
      <NavigationContext
        value={{ ...navigation, palette: shown, setPalette: (next) => void setShown(next) }}
      >
        <Show when={shown() !== null}>
          <CommandPalette state={server.environment().Replica.Shell} view={view} />
        </Show>
      </NavigationContext>
    );
  };
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <Mounted />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const settle = async () => {
    await settled();
    flush();
  };
  await settle();
  const input = () => host.querySelector("input")!;
  const rows = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
  return {
    searches,
    settle,
    input,
    shown,
    text: () => host.textContent,
    rows: () =>
      rows().map(
        (row) =>
          `${row.querySelector(".truncate")!.textContent}${row.dataset["active"] === undefined ? "" : " *"}`,
      ),
    click: async (index: number) => {
      rows()[index]!.click();
      await settle();
    },
    type: async (value: string) => {
      input().value = value;
      input().dispatchEvent(new InputEvent("input", { bubbles: true }));
      await settle();
    },
    press: async (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(event);
      await settle();
    },
    tabs: () => server.session(THREAD_ID).Panels.Right.Surfaces.map(surfaceId),
  };
}

it("lists the project's files, and opens nothing found for an earlier query while a search runs", async () => {
  const at = await palette("files");
  expect(at.searches).toMatchObject([{ Cwd: "/1", Query: "", Kind: "file" }]);
  expect(at.text()).toContain("Indexing workspace files…");
  at.searches[0]!.answer("src/alpha.ts", "src/beta.ts");
  await at.settle();
  expect(at.rows()).toEqual(["alpha.ts *", "beta.ts"]);

  await at.type("de");
  await at.press("Enter");
  await at.click(0);
  expect(at.shown()).toBe("files");
  expect(at.tabs()).toEqual([]);

  at.searches[1]!.answer("src/delta.ts", "src/dense.ts");
  await at.settle();
  await at.press("ArrowDown");
  expect(at.rows()).toEqual(["delta.ts", "dense.ts *"]);
  await at.press("Enter");
  expect(at.shown()).toBe(null);
  expect(at.tabs()).toEqual([expect.stringContaining("src/dense.ts")]);
});

it("says why a search failed, and searches again for the next query", async () => {
  const at = await palette("files");
  at.searches[0]!.fail();
  await at.settle();
  expect(at.text()).toContain("The folder is gone.");
  await at.type("a");
  at.searches[1]!.answer();
  await at.settle();
  expect(at.text()).toContain("No matching files.");
});

it("goes from the commands to the files and back to the query that was typed", async () => {
  const at = await palette("root");
  await at.type("go to file");
  await at.press("Enter");
  expect(at.shown()).toBe("files");
  expect(document.activeElement).toBe(at.input());
  await at.press("Escape");
  expect(at.shown()).toBe("root");
  expect(at.input().value).toBe("go to file");
  expect(document.activeElement).toBe(at.input());
});

it("asks for a project with no thread on screen, and still goes back on Escape", async () => {
  const at = await palette("files", { thread: false });
  expect(at.text()).toContain("Open a project to search its files.");
  expect(at.searches).toEqual([]);
  await at.press("Escape");
  expect(at.shown()).toBe("root");
});
