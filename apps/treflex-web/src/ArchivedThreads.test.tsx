import { render } from "@solidjs/web";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { archivedGroups, ArchivedThreads, searchArchive } from "./ArchivedThreads";
import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireArchivedShell } from "./Infrastructure/settings";
import { openView } from "./Settings";
import { connect } from "./testing/server";

const thread = (id: string, projectId: string, title: string, archivedAt: string) => ({
  id,
  projectId,
  title,
  archivedAt,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: archivedAt,
});

const ARCHIVE = {
  projects: [
    { id: "p-1", title: "Website", workspaceRoot: "C:/work/site" },
    { id: "p-2", title: "Billing", workspaceRoot: "C:/work/invoices" },
  ],
  threads: [
    thread("t-1", "p-1", "Fix the header", "2026-02-01T00:00:00.000Z"),
    thread("t-2", "p-1", "Résumé upload", "2026-02-03T00:00:00.000Z"),
    thread("t-3", "p-2", "Round the totals", "2026-02-02T00:00:00.000Z"),
    thread("t-4", "p-2", "Send receipts", "2026-02-02T00:00:00.000Z"),
  ],
} as unknown as IWireArchivedShell;

describe("the archive's search", () => {
  const groups = archivedGroups(ARCHIVE, {});
  const found = (query: string) =>
    searchArchive(groups, query, "env").flatMap((group) => group.Threads.map(({ id }) => id));

  it("keeps the archive's order, newest first and then by id", () => {
    expect(found("")).toEqual(["t-2", "t-1", "t-4", "t-3"]);
  });

  it("matches titles without their accents, and with a typo when nothing else does", () => {
    expect(found("resume")).toEqual(["t-2"]);
    expect(found("reciepts")).toEqual(["t-4"]);
    expect(found("xyzzy")).toEqual([]);
  });

  it("keeps every thread of a project its name or folder matches", () => {
    expect(found("website")).toEqual(["t-2", "t-1"]);
    expect(found("invoices")).toEqual(["t-4", "t-3"]);
  });
});

describe("the Archive page", () => {
  beforeEach(() => {
    Element.prototype.getAnimations = () => [];
    Element.prototype.scrollIntoView = () => {};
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
  afterEach(() => vi.unstubAllGlobals());

  async function opened(threadCommand: () => unknown) {
    const sent: unknown[] = [];
    const server = await connect({
      commands: {
        storedClientSettings: () => ({ confirmThreadDelete: false }),
        archivedShell: () => ARCHIVE,
        threadCommand: (effect: { ThreadId: string; Command: { Kind: string } }) => {
          sent.push([effect.ThreadId, effect.Command.Kind]);
          return threadCommand();
        },
      },
    });
    await server.runtime.dispatch(openView, server.envId(), {
      Kind: "settings",
      Page: "archived",
    });
    await settled();
    const host = document.body.appendChild(document.createElement("div"));
    const dispose = render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <ArchivedThreads state={server.environment().Local.ArchivePage!} />
          </Environment>
        </TreflexProvider>
      ),
      host,
    );
    onTestFinished(() => {
      dispose();
      host.remove();
    });
    await settled();
    const button = (label: string) =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const menuItem = (label: string) =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (item) => item.textContent?.trim() === label,
      );
    const rightClick = async (label: string) => {
      button(label).dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
      );
      await settled();
    };
    return { server, sent, button, menuItem, rightClick };
  }

  it("a row's right-click menu runs its actions, and says why one failed", async () => {
    const app = await opened(() => {
      throw serverFailure("The thread is busy.");
    });
    await app.rightClick("Unarchive Fix the header");
    app.menuItem("Unarchive")!.click();
    await settled();
    expect(app.sent).toEqual([["t-1", "unarchive"]]);
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Failed to unarchive thread", Description: "The thread is busy." },
    ]);
    await app.rightClick("Unarchive Fix the header");
    app.menuItem("Delete")!.click();
    await settled();
    expect(app.sent.at(-1)).toEqual(["t-1", "delete"]);
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Failed to delete thread", Description: "The thread is busy." },
    ]);
  });

  it("a row takes one action at a time", async () => {
    let answer = () => {};
    const app = await opened(() => new Promise<void>((resolve) => (answer = resolve)));
    app.button("Unarchive Fix the header").click();
    await settled();
    expect(app.button("Delete Fix the header").disabled).toBe(true);
    expect(app.button("Delete Send receipts").disabled).toBe(false);
    await app.rightClick("Delete Fix the header");
    expect(app.menuItem("Delete")).toBeUndefined();
    answer();
    await settled();
    expect(app.button("Delete Fix the header").disabled).toBe(false);
    expect(app.sent).toEqual([["t-1", "unarchive"]]);
  });
});
