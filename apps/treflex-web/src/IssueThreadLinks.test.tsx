import type { IssueDetail } from "@t3tools/contracts";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import Environment from "./Environment";
import type { IWireShellItem } from "./Infrastructure/wire";
import { IssueThreadLinks } from "./IssueThreadLinks";
import { Threadless } from "./PullRequestParts";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { THREAD_ID, thread } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

Element.prototype.getAnimations ??= () => [];
Element.prototype.scrollIntoView ??= () => {};
HTMLDialogElement.prototype.show ??= function show(this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
  this.open = false;
};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= (() => ({ matches: false })) as never;

const REFERENCE = {
  ProjectId: thread().projectId,
  Tracker: "github",
  Host: "github.com",
  Scope: "acme/app",
  Key: "7",
};

const LINK = {
  projectId: thread().projectId,
  tracker: "github",
  host: "github.com",
  scope: "Acme/App",
  key: "7",
  displayKey: "#7",
  title: "Broken",
  url: "https://github.com/acme/app/issues/7",
};

async function shown(threadless: boolean) {
  const sent: { ThreadId: string; Command: { Kind: string } }[] = [];
  const server = await connect({
    address: THREAD_ID,
    commands: {
      delay: () => {},
      threadCommand: (held: (typeof sent)[number]) => void sent.push(held),
      issueLinkedThreads: () => [
        { id: "other", projectId: "p", title: "Other", archivedAt: null, settled: false },
      ],
    } as never,
  });
  const { config, ...rest } = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...rest,
    config: { ...config, environment: { capabilities: { issueLinkedThreads: true } } },
  });
  let sequence = 10;
  const send = async (id: string, title: string, issues: object[]) => {
    await server.sendShell({
      kind: "thread.updated",
      sequence: (sequence += 1),
      location: "active",
      thread: { ...thread(), id, title, archivedAt: null, settledAt: null, issues },
    } as unknown as IWireShellItem);
    await settled();
    flush();
  };
  await send(THREAD_ID, "Open thread", []);
  await send("other", "Other", [LINK]);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <Threadless value={threadless}>
              <IssueThreadLinks reference={REFERENCE} issue={LINK as unknown as IssueDetail} />
            </Threadless>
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
  const settle = async () => {
    flush();
    await settled();
    flush();
  };
  await settle();
  const press = async (name: string) => {
    document.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!.click();
    await settle();
  };
  return { host, press, send, sent, settle };
}

describe("an issue's threads", () => {
  it("links the thread it's shown beside, and unlinks it under another spelling", async () => {
    const app = await shown(false);
    expect(app.host.querySelector('[aria-label="Linked from 1 thread"]')).not.toBeNull();
    await app.press("Link to thread");
    expect(app.sent).toMatchObject([
      { ThreadId: THREAD_ID, Command: { Kind: "linkIssue", DisplayKey: "#7", Title: "Broken" } },
    ]);
    await app.send(THREAD_ID, "Open thread", [LINK]);
    await app.press("Unlink from thread");
    expect(app.sent[1]).toMatchObject({ ThreadId: THREAD_ID, Command: { Kind: "unlinkIssue" } });
  });

  it("asks which thread where none is shown, and won't link one twice", async () => {
    const app = await shown(true);
    await app.press("Link to thread");
    const row = (title: string) =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((held) =>
        held.textContent?.includes(title),
      )!;
    expect(row("Other").getAttribute("aria-disabled")).toBe("true");
    row("Other").click();
    await app.settle();
    expect(app.sent).toEqual([]);
    row("Open thread").click();
    await app.settle();
    expect(app.sent).toMatchObject([{ ThreadId: THREAD_ID, Command: { Kind: "linkIssue" } }]);
  });
});
