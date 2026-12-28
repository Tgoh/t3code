import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { PRESS_GUARD_MS } from "./ChildThreadApprovals";
import { installDevHook } from "./devHook";
import Environment from "./Environment";
import { GuestPendingMessages } from "./GuestPendingMessages";
import { openGuestShare } from "./guestShare";
import { GuestShareDialogHost, GuestShareIndicator } from "./GuestShareControls";
import { ThreadMenu } from "./HeaderActions";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import type { IAnswer } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import OpenThread from "./OpenThread";
import { configSnapshot, connect, replayProvider, WIRE_SETTINGS } from "./testing/server";
import { emptyProjection, snapshotOf, thread, THREAD_ID } from "./testing/threadFixture";

const LINK = "MADE-UP LINK";
const NOW = 1_000_000;

let resized: () => void = () => {};
vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(callback: () => void) {
      resized = callback;
    }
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
HTMLDialogElement.prototype.show ??= HTMLDialogElement.prototype.showModal;
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

const waiting = (id: string, text: string) => ({
  id,
  text,
  status: "pending",
  submittedAt: "2026-01-01T00:00:00.000Z",
});

const shareOf = (messages: object[] = [], guestName: string | null = "Ada") => ({
  id: "share-1",
  host: "host.example",
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: "2026-01-02T00:00:00.000Z",
  guestName,
  messages,
});

async function setup({ on = true, share = null as object | null } = {}) {
  const sent: IThreadCommand[] = [];
  const asked: string[] = [];
  const answer: { Next: IAnswer<string> } = { Next: { Data: LINK, Error: null } };
  const server = await connect({
    commands: {
      threadCommand: ({ Command: command }) => {
        if (command.Kind !== "visit") sent.push(command);
      },
      createGuestLink: ({ ThreadId: threadId }) => {
        asked.push(threadId);
        return answer.Next;
      },
    },
  });
  installDevHook(server.runtime);
  const turn = async (enabled: boolean) => {
    const snapshot = configSnapshot([replayProvider()], {
      ...WIRE_SETTINGS,
      favorites: [],
      guestSharingEnabled: enabled,
    });
    await server.sendConfig({
      ...snapshot,
      config: { ...snapshot.config, environment: { capabilities: {} } },
    });
    flush();
  };
  await turn(on);
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/1" }],
      threads: [{ ...thread(), status: "completed", latestRunId: null }],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await server.open();
  let sequence = 0;
  const show = async (guestShare: object | null) => {
    sequence += 1;
    const projection = emptyProjection();
    await server.sendThread(
      snapshotOf(
        { ...projection, thread: { ...projection.thread, guestShare } } as typeof projection,
        sequence,
      ),
    );
    await settled();
    flush();
  };
  await show(share);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <OpenThread value={server.thread()}>
            <ThreadMenu threadId={THREAD_ID} items={[]} ref={() => {}} />
            <GuestShareIndicator />
            <GuestPendingMessages parts={() => [host]} />
            <GuestShareDialogHost />
          </OpenThread>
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
  const button = (label: string) =>
    [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find(
      (held) => (held.getAttribute("aria-label") ?? held.textContent) === label,
    );
  const press = async (label: string) => {
    button(label)!.click();
    await settled();
    flush();
  };
  const field = () => document.querySelector<HTMLInputElement>("[aria-label='Guest link']");
  return { server, sent, asked, answer, turn, show, host, button, press, field };
}

it("shows nothing and asks for nothing while the Labs switch is off", async () => {
  const at = await setup({ on: false });
  expect(at.host.textContent).toBe("");
  await at.press("Thread actions");
  expect(at.button("Share with guest")).toBeUndefined();
  openGuestShare(THREAD_ID);
  flush();
  expect(document.querySelector("dialog")).toBeNull();
  expect(at.asked).toEqual([]);

  await at.turn(true);
  expect(at.button("Share with guest")).toBeDefined();
});

it("leaves a share made before the switch went off to be answered and stopped", async () => {
  const at = await setup({ on: false, share: shareOf([waiting("m-1", "Hello")]) });
  expect(at.host.textContent).toContain("Hello");
  await at.press("Stop sharing");
  expect(at.sent).toEqual([{ Kind: "stopGuestShare" }]);
  await at.press("Thread actions");
  expect(at.button("Share with guest")).toBeUndefined();
});

it("says what a guest gets before making a link, and why the server refused one", async () => {
  const at = await setup();
  at.answer.Next = { Data: null, Error: "Guest links need a running T3 Connect tunnel." };
  await at.press("Thread actions");
  await at.press("Share with guest");
  expect(at.asked).toEqual([]);
  const dialog = document.querySelector("dialog")!;
  expect(dialog.textContent).toContain("including command output");
  expect(dialog.textContent).toContain("attached files and images");
  expect(dialog.textContent).not.toContain("ends");
  expect(dialog.textContent).toContain("24 hours");
  await at.press("Create link");
  expect(at.asked).toEqual([THREAD_ID]);
  expect(dialog.querySelector("[role=alert]")!.textContent).toBe(
    "Guest links need a running T3 Connect tunnel.",
  );
  expect(at.field()).toBeNull();
  expect(at.server.takeToasts()).toEqual([]);
});

it("keeps the link in the open dialog alone", async () => {
  const logged = vi.spyOn(console, "log");
  const at = await setup();
  openGuestShare(THREAD_ID);
  flush();
  await at.press("Create link");
  expect(at.field()!.value).toBe(LINK);
  expect(at.field()!.hasAttribute("data-broadcast-field")).toBe(true);

  const hook = (window as unknown as { __treflex: { state(): unknown; log(): object[] } })
    .__treflex;
  const log = JSON.stringify(hook.log());
  expect(log).toContain("createGuestLink");
  expect(log).not.toContain(LINK);
  expect(JSON.stringify(hook.state())).not.toContain(LINK);
  expect(JSON.stringify({ ...localStorage })).not.toContain(LINK);
  expect(JSON.stringify(at.server.takeToasts())).not.toContain(LINK);
  expect(JSON.stringify(logged.mock.calls)).not.toContain(LINK);

  await at.press("Done");
  openGuestShare(THREAD_ID);
  flush();
  expect(at.field()).toBeNull();
  expect(at.button("Create link")).toBeDefined();
});

it("stops sharing from the header", async () => {
  const at = await setup({ share: shareOf([], null) });
  expect(at.host.textContent).toContain("Guest link active");
  await at.show(shareOf());
  expect(at.host.textContent).toContain("Ada is a guest");
  await at.press("Stop sharing");
  expect(at.sent).toEqual([{ Kind: "stopGuestShare" }]);
  await at.show(null);
  expect(at.button("Stop sharing")).toBeUndefined();
});

it("shows a guest's words as plain text", async () => {
  const text = "<img src=x onerror=alert(1)> ![pic](https://host.example/a.png) **bold**\nline two";
  const at = await setup({ share: shareOf([waiting("m-1", text)], "<b>Ada</b>") });
  const row = at.host.querySelector("ol li")!;
  expect(row.textContent).toContain(text);
  expect(row.textContent).toContain("<b>Ada</b>");
  expect(row.querySelector("img, b, strong, a")).toBeNull();
});

it("ignores a press on a message that has just appeared or moved", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(NOW);
  onTestFinished(() => clock.mockRestore());
  let top = 100;
  const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    return (
      this.matches("[data-guest-actions]")
        ? { top, bottom: top + 24, height: 24 }
        : { top: 0, bottom: 1_000, height: 1_000 }
    ) as DOMRect;
  });
  onTestFinished(() => rect.mockRestore());
  const at = await setup({ share: shareOf([waiting("m-1", "Hello")]) });
  const send = () => at.press("Send message from Ada");
  await send();
  clock.mockReturnValue(NOW + PRESS_GUARD_MS - 1);
  await send();
  expect(at.sent, "just appeared").toEqual([]);

  clock.mockReturnValue(NOW + PRESS_GUARD_MS);
  top = 160;
  resized();
  await send();
  await at.press("Dismiss message from Ada");
  expect(at.sent, "just moved").toEqual([]);

  top = 165;
  clock.mockReturnValue(NOW + 2 * PRESS_GUARD_MS);
  resized();
  await send();
  expect(at.sent, "still under the pointer").toEqual([
    { Kind: "sendGuestMessage", MessageId: "m-1" },
  ]);

  await at.show(shareOf([{ ...waiting("m-1", "Hello"), status: "sent" }, waiting("m-2", "Next")]));
  await send();
  expect(at.sent, "the next message in its place").toHaveLength(1);
  clock.mockReturnValue(NOW + 3 * PRESS_GUARD_MS);
  await at.press("Dismiss message from Ada");
  expect(at.sent.at(-1)).toEqual({ Kind: "dismissGuestMessage", MessageId: "m-2" });
});
