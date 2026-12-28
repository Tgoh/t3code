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
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;

interface ISearch {
  Cwd: string;
  Query: string;
  CaseSensitive: boolean;
  WholeWord: boolean;
  UseRegex: boolean;
}

const INDEXING_RETRY_MS = 30_000;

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

const lineAt = (path: string, lineNumber: number, lineContent = "a needle here") => ({
  path,
  lineNumber,
  lineContent,
  matchRanges: [{ start: 2, end: 8 }],
});

/** The palette open on the content search. Each search waits for `answer`, and each retry for `retry`. */
async function search({ thread = true } = {}) {
  const searches: Array<
    ISearch & {
      answer: (
        matches: Array<ReturnType<typeof lineAt>>,
        more?: { Truncated?: boolean; InvalidRegex?: boolean },
      ) => void;
      indexing: () => void;
      fail: () => void;
    }
  > = [];
  const retries: Array<() => void> = [];
  const server = await connect({
    commands: {
      delay: ({ Ms }: { Ms: number }) =>
        Ms === INDEXING_RETRY_MS
          ? new Promise<void>((resolve) => retries.push(resolve))
          : undefined,
      searchThreads: () => ({ Matches: [], Older: null }),
      searchContents: (input: ISearch) =>
        new Promise((resolve, reject) => {
          searches.push({
            ...input,
            answer: (Matches, more) =>
              resolve({ Kind: "found", Matches, Truncated: false, InvalidRegex: false, ...more }),
            indexing: () => resolve({ Kind: "indexing", Message: "Still indexing." }),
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
  const [shown, setShown] = createSignal<IPaletteView | null>("contents");
  const Mounted = () => {
    const navigation = useContext(NavigationContext);
    return (
      <NavigationContext
        value={{ ...navigation, palette: shown, setPalette: (next) => void setShown(next) }}
      >
        <Show when={shown() !== null}>
          <CommandPalette state={server.environment().Replica.Shell} view="contents" />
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
  const rows = () => [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  return {
    searches,
    retries,
    settle,
    shown,
    close: async () => {
      setShown(null);
      await settle();
    },
    text: () => host.textContent,
    status: () => host.querySelector("[aria-live]")?.textContent,
    rows: () =>
      rows().map(
        (row) => `${row.textContent}${row.getAttribute("aria-selected") === "true" ? " *" : ""}`,
      ),
    click: async (index: number) => {
      rows()[index]!.click();
      await settle();
    },
    option: async (label: string) => {
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
      await settle();
    },
    type: async (value: string) => {
      const input = host.querySelector("input")!;
      input.value = value;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await settle();
    },
    press: async (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(event);
      await settle();
    },
    opened: () => {
      const right = server.session(THREAD_ID).Panels.Right;
      return right.Surfaces.at(-1);
    },
  };
}

it("groups the matching lines by file, and opens one at its line only once its query is answered", async () => {
  const at = await search();
  expect(at.text()).toContain("Type to search across your project.");
  await at.type("needle ");
  expect(at.searches).toMatchObject([{ Cwd: "/1", Query: "needle ", UseRegex: false }]);
  expect(at.status()).toContain("Searching…");
  at.searches[0]!.answer([lineAt("src/a.ts", 3), lineAt("src/a.ts", 9), lineAt("b.ts", 1)]);
  await at.settle();
  expect(at.status()).toBe("3 results in 2 files");
  expect(at.rows()).toEqual(["3a needle here *", "9a needle here", "1a needle here"]);

  await at.type("needle h");
  await at.press("Enter");
  await at.click(1);
  expect(at.shown()).toBe("contents");
  expect(at.opened()).toBeUndefined();

  at.searches[1]!.answer([lineAt("src/a.ts", 3), lineAt("src/a.ts", 9)]);
  await at.settle();
  await at.press("ArrowDown");
  await at.press("Enter");
  expect(at.shown()).toBe(null);
  expect(JSON.stringify(at.opened())).toMatch(/src\/a\.ts.*\b9\b/);
});

it("searches again with an option, dropping the lines found without it", async () => {
  const at = await search();
  await at.type("needle");
  at.searches[0]!.answer([lineAt("a.ts", 1)], { Truncated: true });
  await at.settle();
  expect(at.status()).toBe("1+ results in 1 file");
  await at.option("Use regular expression");
  expect(at.rows()).toEqual([]);
  expect(at.searches[1]).toMatchObject({ Query: "needle", UseRegex: true });
  at.searches[1]!.answer([], { InvalidRegex: true });
  await at.settle();
  expect(at.status()).toBe("Invalid regular expression");
  expect(at.text()).not.toContain("No results found.");
});

it("says why a search failed, and searches again for the next query", async () => {
  const at = await search();
  await at.type("needle");
  at.searches[0]!.fail();
  await at.settle();
  expect(at.status()).toBe("The folder is gone.");
  await at.type("needles");
  at.searches[1]!.answer([]);
  await at.settle();
  expect(at.text()).toContain("No results found.");
});

it("asks again while the server indexes the folder, and stops once the palette closes", async () => {
  const at = await search();
  await at.type("needle");
  at.searches[0]!.indexing();
  await expect.poll(at.status).toBe("Still indexing.");
  at.retries[0]!();
  await expect.poll(() => at.searches.length).toBe(2);
  at.searches[1]!.indexing();
  await expect.poll(() => at.retries.length).toBe(2);
  await at.close();
  at.retries[1]!();
  await at.settle();
  expect(at.searches.length).toBe(2);
});

it("doesn't send a query of spaces or one over the server's limit", async () => {
  const at = await search();
  await at.type("  ");
  expect(at.status()).toBeUndefined();
  await at.type("x".repeat(10_000));
  expect(at.status()).toContain("Search is limited to");
  expect(at.searches).toEqual([]);
});

it("asks for a project with no thread on screen, and still goes back on Escape", async () => {
  const at = await search({ thread: false });
  expect(at.text()).toContain("Open a project to search its files.");
  await at.press("Escape");
  expect(at.shown()).toBe("root");
});
