import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { fireTimer, settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import Dictation from "./Dictation";
import Environment, { openSearchResult, selectThread } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireHistoryPage, IWireTurnItem } from "./Infrastructure/wire";
import { Expire, threadSynchronized } from "./OpenThread";
import Shell from "./Shell";
import { CONVERSATION_COMMAND_EVENT } from "./shortcuts";
import { type IShowReply, SHOW_REPLY_EVENT } from "./showReply";
import { connect, storedPreferences, streamingConfig } from "./testing/server";
import {
  assistantItem,
  commandItem,
  emptyProjection,
  event,
  localRow,
  run,
  snapshotOf,
  THREAD_ID,
  waitingOnApprovals,
} from "./testing/threadFixture";
import { closeFind, openFind } from "./threadFind";
import { rememberScroll } from "./ThreadSession";
import { EmbeddedThread } from "./ThreadView";
import { TURN_OFFSET } from "./turnSteps";

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
/** Waits for the timeline's resize observer to have answered the last change. */
const painted = async () => {
  flush();
  await frame();
  await frame();
};

const BODY = "The quick brown fox jumps over the lazy dog. ".repeat(12);

const said = (turn: number, extra: object = {}) =>
  ({
    ...commandItem(`said-${turn}`, `run-${turn}`, turn * 1000),
    type: "user_message",
    messageId: `message-said-${turn}`,
    text: `Question ${turn}`,
    inputIntent: "turn_start",
    attachments: [],
    ...extra,
  }) as unknown as IWireTurnItem;
const reply = (turn: number, part: number, text = BODY) =>
  assistantItem(`reply-${turn}-${part}`, `run-${turn}`, turn * 1000 + part, text);

/** One turn for each number, which is how many replies follow that turn's message. */
const turns = (replies: readonly number[]) =>
  replies.flatMap((count, turn) => [
    said(turn),
    ...Array.from({ length: count }, (_, part) => reply(turn, part + 1)),
  ]);

const snapshot = (items: IWireTurnItem[], status = "completed") => {
  const runs = [...new Set(items.map((item) => item.runId!))];
  return snapshotOf(
    {
      ...emptyProjection(),
      runs: runs.map((id, index) =>
        run(id, index + 1, index === runs.length - 1 ? status : "completed"),
      ),
      turnItems: items,
      visibleTurnItems: items.map(localRow),
    },
    1,
  );
};

type IServer = Awaited<ReturnType<typeof connect>>;

/** The timeline's two ways of drawing, which the reader mustn't be able to tell apart. */
const TIMELINES = [
  ["drawing every message", false],
  ["drawing only the messages near the view", true],
] as const;
let light = false;

const open = async (
  settings: object = {},
  historyPage?: (cursor: string) => Promise<IWireHistoryPage>,
  commands: object = {},
) => {
  await page.viewport(1000, 700);
  const server = await connect({
    ...(historyPage === undefined ? {} : { historyPage }),
    address: THREAD_ID,
    commands: { storedClientSettings: () => settings, ...commands },
    preferences: { ...storedPreferences, LightTimeline: light },
  });
  const config = streamingConfig();
  const environment = { ...config.config.environment, platform: { os: "linux", arch: "x64" } };
  await server.sendConfig({ ...config, config: { ...config.config, environment } });
  return server;
};
const send = async (server: IServer, items: IWireTurnItem[], status?: string) => {
  await server.sendThread(snapshot(items, status));
  await server.sendThread({ kind: "synchronized" });
  await settled();
};

function show(server: IServer) {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "display:flex;flex-direction:column;width:1000px;height:700px";
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <Shell value={server.environment().Replica.Shell}>
            <Dictation value={server.environment().Local.Dictation}>
              <EmbeddedThread state={server.thread()} />
            </Dictation>
          </Shell>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  let live = true;
  const close = () => {
    if (!live) return;
    live = false;
    dispose();
    host.remove();
  };
  disposers.push(close);
  flush();
  const scroller = host.querySelector<HTMLElement>("[data-timeline]")!;
  const message = (turn: number) =>
    scroller.querySelector<HTMLElement>(`[data-user-message="said-${turn}"]`);
  const place = (element: Element | null) =>
    element === null
      ? null
      : Math.round(element.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
  return {
    scroller,
    close,
    message,
    top: (turn: number) => place(message(turn)),
    fromEnd: () => Math.round(Math.abs(scroller.scrollTop)),
  };
}

/** Follows a link to a reply. */
const follow = (turn: number, part: number) => {
  const id = `reply-${turn}-${part}`;
  const request: IShowReply = {
    ThreadId: THREAD_ID,
    RowId: id,
    MessageId: `message-${id}`,
    Shown: false,
  };
  window.dispatchEvent(new CustomEvent(SHOW_REPLY_EVENT, { detail: request }));
  expect(request.Shown).toBe(true);
};
const reached = (view: ReturnType<typeof show>, turn: number, part: number) =>
  vi.waitFor(() => {
    const row = view.scroller.querySelector(`[data-reply="reply-${turn}-${part}"]`)!;
    const top = row.getBoundingClientRect().top - view.scroller.getBoundingClientRect().top;
    expect(Math.abs(top - TURN_OFFSET)).toBeLessThan(2);
  });

/** Stands in for an image or a code block that takes its height after the row is on screen. */
const growLate = (row: HTMLElement, height = 300) => {
  const late = document.createElement("div");
  late.style.height = `${height}px`;
  row.append(late);
};

const stream = async (server: IServer, turn: number, from: number, count: number) => {
  for (let part = from; part < from + count; part += 1) {
    await server.sendThread({
      kind: "event",
      sequence: part + 10,
      event: event("turn-item.updated", reply(turn, part)),
    } as never);
    await settled();
    await painted();
  }
};

describe.each(TIMELINES)("a thread as it opens, %s", (_name, drawsNear) => {
  beforeEach(() => void (light = drawsNear));

  it("opens at the end, and follows a reply that's still being written", async () => {
    const server = await open();
    await send(server, turns([3, 3, 12]), "running");
    const view = show(server);
    await painted();
    expect(view.fromEnd()).toBe(0);
    const height = view.scroller.scrollHeight;
    await stream(server, 2, 13, 3);
    expect(view.scroller.scrollHeight).toBeGreaterThan(height);
    expect(view.fromEnd()).toBe(0);
  });

  it("opens at the end when its rows come after it's on screen", async () => {
    const server = await open();
    const view = show(server);
    await send(server, turns([3, 3, 12]));
    await painted();
    expect(view.fromEnd()).toBe(0);
  });

  it("sets messages sent one after another close together", async () => {
    const server = await open();
    await send(server, turns([1, 0, 0, 1]));
    const view = show(server);
    await painted();
    const bubble = (turn: number) =>
      view.message(turn)!.querySelector<HTMLElement>("[data-user-message-bubble]")!;
    const corners = (turn: number) => {
      const style = getComputedStyle(bubble(turn));
      return [style.borderTopRightRadius, style.borderBottomRightRadius].map(parseFloat);
    };
    const [round, tight] = [corners(0)[0]!, corners(1)[1]!];
    expect(tight).toBeLessThan(round);
    expect([0, 1, 2, 3].map(corners)).toEqual([
      [round, round],
      [round, tight],
      [tight, tight],
      [tight, round],
    ]);
    const gap = (turn: number) =>
      bubble(turn + 1).getBoundingClientRect().top - bubble(turn).getBoundingClientRect().bottom;
    expect([gap(1), gap(2)]).toEqual([4, 4]);
  });

  it("goes back to a remembered place above the rows it first draws, and holds it", async () => {
    const server = await open();
    await send(server, turns([20, 20, 80]));
    await server.runtime.dispatch(rememberScroll, server.sessionId(), {
      RowId: "said-1",
      EntryId: "message-said-1",
      Offset: -40,
    });
    const view = show(server);
    await painted();
    expect(view.top(1)).toBe(-40);
    growLate(view.message(1)!);
    await painted();
    expect(view.top(1)).toBe(-40);
  });

  it("goes to a reply asked for by a link", async () => {
    const server = await open();
    await send(server, turns([3, 20, 12]));
    const view = show(server);
    await painted();
    follow(1, 4);
    await reached(view, 1, 4);
  });

  it.runIf(drawsNear).each([
    ["its stream closed", false],
    ["kept live by a side chat's approval", true],
  ])("opens at the end when a rewind took the place away, %s", async (_state, live) => {
    const server = await open();
    let sequence = 1;
    const row = (id: string, extra: object) =>
      server.sendShell({
        kind: "thread.updated",
        sequence: (sequence += 1),
        location: "active",
        thread: {
          id,
          projectId: "project-1",
          title: id,
          updatedAt: "2026-01-01T00:00:00.000Z",
          lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
          ...extra,
        },
      } as never);
    if (live) {
      await row("thread-2", {});
      await row(THREAD_ID, {
        pendingRuntimeRequest: { id: "approval-1", kind: "command" },
        lineage: {
          rootThreadId: "thread-2",
          parentThreadId: "thread-2",
          relationshipToParent: null,
          sideChat: true,
        },
      });
    }
    await send(server, turns([20, 20, 20]));
    await server.runtime.dispatch(rememberScroll, server.sessionId(), {
      RowId: "said-1",
      EntryId: "message-said-1",
      Offset: -40,
    });
    await server.runtime.dispatch(selectThread, server.environment(), "thread-2");
    await settled();
    expect(server.runtime.select(threadSynchronized, server.thread())).toBe(live);
    if (live) await send(server, turns([20]));
    await server.runtime.dispatch(selectThread, server.environment(), THREAD_ID);
    await settled();
    const view = show(server);
    if (!live) await send(server, turns([20]));
    await painted();
    expect(view.fromEnd()).toBe(0);
    await send(server, turns([20, 20]));
    await painted();
    expect(view.fromEnd()).toBe(0);
  });

  describe("with earlier messages not loaded", () => {
    const all = () => turns([3, 20, 12, 30]);
    const latest = (items: IWireTurnItem[]) => ({
      ...snapshot(items.slice(-31)),
      historyCursor: "older",
      hasMoreHistory: true,
      latestLocalTurnOrdinal: 9_999,
    });
    const page = (items: IWireTurnItem[], nextCursor: string | null) =>
      ({
        snapshotSequence: 1,
        items: items.map(localRow),
        nextCursor,
        hasMoreHistory: nextCursor !== null,
      }) as unknown as IWireHistoryPage;
    const arrives = async (server: IServer) => {
      await server.sendThread(latest(all()) as never);
      await server.sendThread({ kind: "synchronized" });
      await settled();
    };

    it("loads back to a reply asked for by a link", async () => {
      const server = await open({}, async (cursor) =>
        cursor === "older" ? page(all().slice(25, -31), "oldest") : page(all().slice(0, 25), null),
      );
      await arrives(server);
      const view = show(server);
      await painted();
      expect(view.fromEnd()).toBe(0);
      follow(1, 4);
      await reached(view, 1, 4);
    });

    it.runIf(drawsNear)("goes back to a place whose messages were dropped while away", async () => {
      const server = await open({}, async () => page(all().slice(0, -31), null));
      await send(server, all());
      await server.runtime.dispatch(rememberScroll, server.sessionId(), {
        RowId: "said-1",
        EntryId: "message-said-1",
        Offset: -40,
      });
      await server.runtime.dispatch(selectThread, server.environment(), "thread-2");
      await fireTimer(server.runtime, server.openId(), Expire);
      await settled();
      await server.runtime.dispatch(selectThread, server.environment(), THREAD_ID);
      await settled();
      const view = show(server);
      await arrives(server);
      await vi.waitFor(() => expect(view.top(1)).toBe(-40));
      growLate(view.message(1)!);
      await painted();
      expect(view.top(1)).toBe(-40);
    });

    it.runIf(drawsNear)("stays at the end when they can't load or the reader scrolls", async () => {
      let answer!: (page: IWireHistoryPage) => void;
      let fails = true;
      const server = await open({}, () =>
        fails
          ? Promise.reject(serverFailure("down"))
          : new Promise((resolve) => (answer = resolve)),
      );
      const leaveAndReturn = async () => {
        await send(server, all());
        await server.runtime.dispatch(rememberScroll, server.sessionId(), {
          RowId: "said-1",
          EntryId: "message-said-1",
          Offset: -40,
        });
        await server.runtime.dispatch(selectThread, server.environment(), "thread-2");
        await fireTimer(server.runtime, server.openId(), Expire);
        await settled();
        await server.runtime.dispatch(selectThread, server.environment(), THREAD_ID);
        await settled();
        const view = show(server);
        await arrives(server);
        await painted();
        return view;
      };
      const failed = await leaveAndReturn();
      expect(failed.fromEnd()).toBe(0);
      expect(document.body.textContent).not.toContain("Scroll to end");
      failed.close();

      fails = false;
      const scrolled = await leaveAndReturn();
      expect(document.body.textContent).toContain("Loading earlier messages");
      scrolled.scroller.scrollTop = -300;
      await painted();
      answer(page(all().slice(0, -31), null));
      await settled();
      await painted();
      expect(scrolled.fromEnd()).toBe(300);
      expect(document.body.textContent).not.toContain("Loading earlier messages");
    });
  });
});

describe.each(TIMELINES)("Open threads at your last message, %s", (_name, drawsNear) => {
  beforeEach(() => void (light = drawsNear));
  const ON = { openThreadsAtLastUserMessage: true };

  it("puts the message at the top at once, though the thread's first rows don't reach it", async () => {
    const server = await open(ON);
    await send(server, turns([20, 80]));
    const view = show(server);
    expect(view.top(1)).toBe(TURN_OFFSET);
    await painted();
    expect(view.top(1)).toBe(TURN_OFFSET);
  });

  it("draws earlier rows to reach a message that many notifications came after", async () => {
    const server = await open(ON);
    const notice = (part: number) =>
      ({
        ...reply(1, part),
        id: `notice-${part}`,
        type: "notification",
        source: { kind: "subagent", childThreadId: "child-1", taskIds: [] },
        outcome: "completed",
        summary: `Notice ${part}`,
      }) as unknown as IWireTurnItem;
    await send(server, [
      ...turns([40, 2]),
      ...Array.from({ length: 90 }, (_, at) => notice(at + 3)),
    ]);
    const view = show(server);
    expect(view.top(1)).toBe(TURN_OFFSET);
  });

  it("keeps a message in full view when the message box takes its height from the thread", async () => {
    const server = await open(ON);
    const tops: number[] = [];
    // Steps smaller than the box, so one puts the message where only the box pushes it off the top.
    for (let lines = 1; lines <= 24; lines += 1) {
      await send(server, [...turns([20]), said(1), reply(1, 1, "A line.\n\n".repeat(lines))]);
      const view = show(server);
      await painted();
      tops.push(view.top(1)!);
      view.close();
    }
    expect(tops[0]).toBeGreaterThan(TURN_OFFSET);
    expect(tops.at(-1)).toBe(TURN_OFFSET);
    expect(Math.min(...tops)).toBe(TURN_OFFSET);
  });

  it("does so when the rows come after the thread is on screen", async () => {
    const server = await open(ON);
    const view = show(server);
    await send(server, turns([3, 80]));
    await painted();
    expect(view.top(1)).toBe(TURN_OFFSET);
  });

  it("holds the message there while the reply is written and rows take their height late", async () => {
    const server = await open(ON);
    await send(server, turns([5, 12]), "running");
    const view = show(server);
    await painted();
    await stream(server, 1, 13, 3);
    expect(view.top(1)).toBe(TURN_OFFSET);
    growLate(view.scroller.querySelector<HTMLElement>('[data-reply="reply-1-2"]')!);
    growLate(view.scroller.querySelector<HTMLElement>('[data-reply="reply-0-5"]')!);
    await painted();
    expect(view.top(1)).toBe(TURN_OFFSET);
  });

  it("still starts at the message when an approval waits at the end", async () => {
    const server = await open(ON);
    const waiting = snapshot(turns([5, 12]), "waiting");
    const { runtimeRequests, turnItems } = waitingOnApprovals(["approval-1"]);
    await server.sendThread({
      ...waiting,
      projection: {
        ...waiting.projection,
        runtimeRequests,
        turnItems: [...waiting.projection.turnItems, ...turnItems],
      },
    });
    await server.sendThread({ kind: "synchronized" });
    await settled();
    const view = show(server);
    await painted();
    expect(view.scroller.textContent).toContain("rm -rf build");
    expect(view.top(1)).toBe(TURN_OFFSET);
  });

  it("lets go once the reader scrolls", async () => {
    const server = await open(ON);
    await send(server, turns([5, 12]));
    const view = show(server);
    await painted();
    view.scroller.scrollBy(0, 200);
    await painted();
    expect(view.top(1)).toBe(TURN_OFFSET - 200);
    growLate(view.scroller.querySelector<HTMLElement>('[data-reply="reply-1-12"]')!);
    await painted();
    expect(view.top(1)).toBe(TURN_OFFSET - 200);
  });

  it("holds a message too near the end until its reply carries it to the top, and no further", async () => {
    const server = await open(ON);
    await send(server, [...turns([12]), said(1)], "running");
    const view = show(server);
    await painted();
    expect(view.fromEnd()).toBe(0);
    expect(view.top(1)).toBeGreaterThan(TURN_OFFSET);
    expect(document.body.textContent).not.toContain("Scroll to end");
    await stream(server, 1, 1, 8);
    expect(view.top(1)).toBe(TURN_OFFSET);
    expect(view.fromEnd()).toBeGreaterThan(0);
    expect(document.body.textContent).toContain("Scroll to end");
  });

  it("follows the end again once the reader goes there", async () => {
    const server = await open(ON);
    await send(server, turns([5, 12]), "running");
    const view = show(server);
    await painted();
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent?.includes("Scroll to end"))!
      .click();
    await stream(server, 1, 13, 3);
    expect(view.fromEnd()).toBe(0);
  });

  it("starts at the message when the copy first shown is older than its reply", async () => {
    const server = await open(ON);
    await server.sendThread(snapshot([...turns([12]), said(1)], "running"));
    await settled();
    const view = show(server);
    await painted();
    expect(view.top(1)).toBeGreaterThan(TURN_OFFSET);
    await send(server, turns([12, 8]));
    await painted();
    expect(view.top(1)).toBe(TURN_OFFSET);
  });

  it("moves on to a newer message that the copy first shown didn't have", async () => {
    const server = await open(ON);
    await server.sendThread(snapshot(turns([12, 12])));
    await settled();
    const view = show(server);
    await painted();
    expect(view.top(1)).toBe(TURN_OFFSET);
    await send(server, [...turns([12, 12]), said(2)], "running");
    await painted();
    expect(view.fromEnd()).toBe(0);
    expect(document.body.textContent).not.toContain("Scroll to end");
    await stream(server, 2, 1, 8);
    expect(view.top(2)).toBe(TURN_OFFSET);
  });

  it("opens at the end when the loaded rows hold no message", async () => {
    const server = await open(ON);
    await send(
      server,
      turns([80]).filter((item) => item.type !== "user_message"),
    );
    const view = show(server);
    await painted();
    expect(view.fromEnd()).toBe(0);
  });

  it("counts a message that steered a turn already running", async () => {
    const server = await open(ON);
    const steer = said(1, { id: "said-9", runId: "run-0", inputIntent: "steer" });
    await send(server, [
      ...turns([10]),
      steer,
      ...Array.from({ length: 70 }, (_, part) => ({ ...reply(1, part + 1), runId: "run-0" })),
    ] as IWireTurnItem[]);
    const view = show(server);
    await painted();
    expect(view.top(9)).toBe(TURN_OFFSET);
  });

  it("gives way to a remembered place, and to a link to a reply", async () => {
    const server = await open(ON);
    await send(server, turns([20, 20, 80]));
    await server.runtime.dispatch(rememberScroll, server.sessionId(), {
      RowId: "said-1",
      EntryId: "message-said-1",
      Offset: -40,
    });
    const remembered = show(server);
    await painted();
    expect(remembered.top(1)).toBe(-40);
    remembered.close();

    await server.runtime.dispatch(rememberScroll, server.sessionId(), null);
    const linked = show(server);
    follow(1, 4);
    await reached(linked, 1, 4);
  });

  it("opens the same way each time, when threads are switched before it has settled", async () => {
    const server = await open(ON);
    await send(server, turns([20, 80]));
    for (let visit = 0; visit < 4; visit += 1) show(server).close();
    const view = show(server);
    await painted();
    expect(view.top(1)).toBe(TURN_OFFSET);
    expect(server.session().Scroll).toBeNull();
  });
});

describe("drawing only the messages near the view", () => {
  beforeEach(() => void (light = true));
  const long = async (replies: readonly number[] = Array.from({ length: 40 }, () => 4)) => {
    const server = await open();
    await send(server, turns(replies));
    const view = { ...show(server), server };
    await painted();
    view.scroller.focus();
    await userEvent.keyboard("{Home}");
    const { scroller } = view;
    await vi.waitFor(() =>
      expect(scroller.scrollTop).toBeLessThanOrEqual(
        scroller.clientHeight - scroller.scrollHeight + 1,
      ),
    );
    await vi.waitFor(() => expect(view.message(20)).toBeNull());
    return view;
  };
  const drawn = (view: { scroller: HTMLElement }) =>
    [...view.scroller.querySelectorAll<HTMLElement>("[data-user-message]")].map((element) =>
      Number(element.dataset.userMessage!.split("-")[1]),
    );
  /** Every response's box, drawn or not, by its place in the thread. */
  const heights = (view: { scroller: HTMLElement }) =>
    [...view.scroller.querySelectorAll<HTMLElement>("[data-response]")].map((element) =>
      Math.round(element.getBoundingClientRect().height),
    );

  it("leaves out the rest without changing how tall the thread is", async () => {
    const view = await long();
    expect(drawn(view)).toContain(0);
    expect(drawn(view)).toContain(39);
    expect(drawn(view).length).toBeLessThan(15);
    expect(new Set(heights(view).slice(0, -1)).size).toBe(1);
  });

  it("goes to a message, a reply and the next turn where none is drawn", async () => {
    const view = await long();
    follow(20, 2);
    await reached(view, 20, 2);
    window.dispatchEvent(
      new CustomEvent(CONVERSATION_COMMAND_EVENT, { detail: "thread.nextTurn" }),
    );
    // Message 21 shows below the reply, so it's the turn being read.
    await vi.waitFor(() => expect(view.top(22)).toBe(TURN_OFFSET));
  });

  describe("on the way to a far message", () => {
    const COUNT = 60;
    /** Turns of 1 to 9 replies, so that no guess at a height is right. */
    const uneven = async () => {
      const server = await open();
      await send(server, turns(Array.from({ length: COUNT }, (_, turn) => 1 + ((turn * 7) % 9))));
      const view = show(server);
      await painted();
      return view;
    };
    const boxes = (view: { scroller: HTMLElement }) =>
      view.scroller.querySelectorAll("[data-response]");
    const wrongBelow = (
      view: { scroller: HTMLElement },
      turn: number,
      known: Map<string, number>,
    ) =>
      [...view.scroller.querySelectorAll<HTMLElement>("[data-response]")].filter(
        (box) =>
          Number(box.dataset.response!.split("-")[1]) > turn &&
          Math.abs(box.getBoundingClientRect().height - known.get(box.dataset.response!)!) > 1,
      ).length;
    /** Every response's own height, from a view of the same thread that has drawn them all. */
    const known = async () => {
      light = false;
      const view = await uneven();
      view.scroller.focus();
      await userEvent.keyboard("{Home}");
      await vi.waitFor(() => expect(boxes(view).length).toBe(COUNT));
      const held = new Map(
        [...view.scroller.querySelectorAll<HTMLElement>("[data-response]")].map((box) => [
          box.dataset.response!,
          box.getBoundingClientRect().height,
        ]),
      );
      view.close();
      light = true;
      return held;
    };

    it("draws only the rows by it, and measures the rest without moving the reader", async () => {
      const heights = await known();
      const view = await uneven();
      follow(8, 2);
      expect(boxes(view).length).toBeGreaterThan(COUNT - 10);
      expect(drawn(view).length).toBeLessThan(35);
      await reached(view, 8, 2);
      expect(wrongBelow(view, 8, heights)).toBeGreaterThan(0);
      await vi.waitFor(() => {
        const row = view.scroller.querySelector('[data-reply="reply-8-2"]')!;
        const top = row.getBoundingClientRect().top - view.scroller.getBoundingClientRect().top;
        expect(Math.abs(top - TURN_OFFSET)).toBeLessThan(2);
        expect(wrongBelow(view, 8, heights)).toBe(0);
      }, 5000);
    });

    it("stays at the very start on Home as shorter rows than guessed are drawn there", async () => {
      const heights = await known();
      const view = await uneven();
      const { scroller } = view;
      const fromStart = () =>
        Math.round(scroller.scrollHeight - scroller.clientHeight + scroller.scrollTop);
      scroller.focus();
      await userEvent.keyboard("{Home}");
      await vi.waitFor(() => {
        expect(view.message(0)).not.toBeNull();
        expect(wrongBelow(view, -1, heights)).toBe(0);
      }, 5000);
      expect(fromStart()).toBeLessThan(2);
    });

    it("draws rows of another height than guessed without a scroll write while the reader scrolls", async () => {
      const view = await uneven();
      const { scroller } = view;
      follow(8, 2);
      await reached(view, 8, 2);
      const writes = vi.spyOn(scroller, "scrollBy");
      for (let step = 0; step < 45; step += 1) {
        const row = [...scroller.querySelectorAll<HTMLElement>("[data-reply]")].find(
          (element) =>
            element.getBoundingClientRect().top > scroller.getBoundingClientRect().top + 200,
        )!;
        const before = row.getBoundingClientRect().top;
        scroller.scrollTop += 400;
        await frame();
        await frame();
        expect(row.getBoundingClientRect().top).toBeCloseTo(before - 400, 0);
      }
      expect(writes).not.toHaveBeenCalled();
    });
  });

  it("keeps the rows on screen when a report of them being far away comes late", async () => {
    const callbacks: IntersectionObserverCallback[] = [];
    const Real = window.IntersectionObserver;
    vi.stubGlobal(
      "IntersectionObserver",
      class extends Real {
        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          super(callback, options);
          callbacks.push(callback);
        }
      },
    );
    onTestFinished(() => void vi.unstubAllGlobals());
    const view = await long();
    follow(20, 2);
    await reached(view, 20, 2);
    const target = view.scroller.querySelector('[data-response="said-20"]')!;
    const late = { target, isIntersecting: false } as unknown as IntersectionObserverEntry;
    for (const callback of callbacks) callback([late], null!);
    flush();
    expect(view.message(20)).not.toBeNull();
  });

  it("keeps the rows the reader used, and what they hold", async () => {
    const view = await long();
    const control = document.createElement("button");
    view.message(2)!.append(control);
    control.click();
    await userEvent.keyboard("{End}");
    await vi.waitFor(() => expect(view.fromEnd()).toBe(0));
    await vi.waitFor(() => expect(view.message(1)).toBeNull());
    expect(control.isConnected).toBe(true);
  });

  it("measures a message again when the one below it stops being its neighbour", async () => {
    const view = await long(Array.from({ length: 40 }, (_, turn) => (turn === 30 ? 0 : 4)));
    await vi.waitFor(() => expect(view.message(30)).toBeNull());
    const joined = heights(view)[30]!;
    const agents = { createdBy: "agent", creationSource: "mcp" };
    await view.server.sendThread({
      kind: "event",
      sequence: 10,
      event: event("turn-item.updated", said(31, agents)),
    } as never);
    // Its actions go back below it, and the gap to its full size.
    await vi.waitFor(() => expect(heights(view)[30]).toBe(joined + 40));
    expect(view.message(30)).toBeNull();
  });

  it("measures the rows below again when the width changes, without moving the reader", async () => {
    const view = await long();
    follow(20, 2);
    await reached(view, 20, 2);
    await vi.waitFor(() => expect(view.message(1)).toBeNull());
    const [short] = heights(view);
    view.scroller.closest<HTMLElement>("body > div")!.style.width = "420px";
    await painted();
    const row = view.scroller.querySelector('[data-reply="reply-20-2"]')!;
    const top = () => row.getBoundingClientRect().top - view.scroller.getBoundingClientRect().top;
    const before = top();
    expect(heights(view)[30]).toBe(short);
    await vi.waitFor(() => {
      const below = heights(view).slice(20, -1);
      expect(new Set(below).size).toBe(1);
      expect(below[0]).toBeGreaterThan(short!);
    });
    await painted();
    expect(view.message(35)).toBeNull();
    expect(top()).toBeCloseTo(before, 0);
  });
});

describe.each(TIMELINES)("a thread stopped by a usage limit, %s", (_name, drawsNear) => {
  beforeEach(() => void (light = drawsNear));
  const LAST = 39;
  const later = Array.from({ length: 40 }, (_, part) => ({
    ...reply(LAST, part + 10),
    runId: null,
    type: "notification",
    source: { kind: "subagent", childThreadId: "child-1", taskIds: [] },
    outcome: "completed",
    summary: BODY,
  })) as unknown as IWireTurnItem[];
  const stopped = async (after: IWireTurnItem[] = []) => {
    const Match = { EntryId: `reply-${LAST}-5`, Occurrence: 0 };
    const server = await open({}, undefined, {
      searchThread: () => ({
        Total: 1,
        Index: 0,
        Match,
        Entries: [{ EntryId: Match.EntryId, First: 0, Count: 1 }],
      }),
    });
    const { config, ...rest } = streamingConfig();
    await server.sendConfig({ ...rest, config: { ...config, threadFind: true } });
    await server.sendShell({
      kind: "thread.updated",
      sequence: 2,
      location: "active",
      thread: {
        id: THREAD_ID,
        projectId: "project-1",
        title: "Stopped",
        updatedAt: "2026-01-01T00:00:00.000Z",
        latestRunId: `run-${LAST}`,
        lineage: { rootThreadId: THREAD_ID, parentThreadId: null, relationshipToParent: null },
      },
    } as never);
    const providerTurnId = "turn-1";
    const limit = [
      { ...reply(LAST, 5, "You've hit your session limit"), providerTurnId },
      {
        ...commandItem("limit-error", `run-${LAST}`, LAST * 1000 + 6),
        type: "error",
        status: "failed",
        failure: { class: "usage_limit", message: "Limit reached", code: null, retryable: null },
        providerTurnId,
      },
    ] as unknown as IWireTurnItem[];
    const items = [...turns(Array.from({ length: LAST + 1 }, () => 4)), ...limit];
    const held = snapshot(items, "failed") as unknown as {
      projection: { turnItems: unknown[]; visibleTurnItems: unknown[] };
    };
    held.projection.turnItems.push(...after);
    held.projection.visibleTurnItems.push(...after.map(localRow));
    await server.sendThread(held as never);
    await server.sendThread({ kind: "synchronized" });
    await settled();
    const view = show(server);
    await painted();
    const limitRow = () => view.scroller.querySelector(`[data-reply="reply-${LAST}-5"]`);
    const box = () => view.scroller.querySelector<HTMLElement>(`[data-response="said-${LAST}"]`)!;
    const height = () => box().getBoundingClientRect().height;
    const find = async (on: boolean) => {
      if (on) await server.runtime.dispatch(openFind, server.sessionId(), "light");
      else await server.runtime.dispatch(closeFind, server.sessionId());
      await settled();
      await painted();
    };
    return { ...view, server, limitRow, height, find };
  };

  it("leaves out what the banner says, but not from a search or a link to it", async () => {
    const view = await stopped();
    expect(document.querySelector('[data-notice="limit-recovery"]')).not.toBeNull();
    expect(view.limitRow()).toBeNull();
    expect(view.scroller.textContent).not.toContain("Limit reached");
    await view.find(true);
    expect(view.limitRow()).not.toBeNull();
    expect(view.scroller.textContent).toContain("Limit reached");
    await view.find(false);
    expect(view.limitRow()).toBeNull();
    follow(LAST, 5);
    await vi.waitFor(() => expect(view.limitRow()).not.toBeNull());
  });

  it("goes to one of them that a search result names", async () => {
    const view = await stopped(later);
    view.scroller.focus();
    await userEvent.keyboard("{Home}");
    await vi.waitFor(() => expect(view.fromEnd()).toBeGreaterThan(10_000));
    await view.server.runtime.dispatch(openSearchResult, view.server.envId(), THREAD_ID, {
      Query: "session limit",
      Start: { EntryId: `reply-${LAST}-5`, Occurrence: 0 },
    });
    await vi.waitFor(() => {
      const row = view.limitRow()?.getBoundingClientRect();
      const seen = view.scroller.getBoundingClientRect();
      expect(row?.top).toBeGreaterThanOrEqual(seen.top);
      expect(row?.bottom).toBeLessThanOrEqual(seen.bottom);
    });
  });

  it.runIf(drawsNear)("measures the response again when they come and go undrawn", async () => {
    const view = await stopped(later);
    follow(LAST, 2);
    await reached(view, LAST, 2);
    const without = view.height();
    view.scroller.focus();
    await userEvent.keyboard("{Home}");
    await vi.waitFor(() => expect(view.message(LAST)).toBeNull());
    await view.find(true);
    await vi.waitFor(() => expect(view.height()).toBeGreaterThan(without + 20));
    expect(view.message(LAST)).toBeNull();
    await view.find(false);
    await vi.waitFor(() => expect(view.height()).toBeCloseTo(without, 0));
    expect(view.message(LAST)).toBeNull();
  });
});

describe.each(TIMELINES)("the timeline's scroll keys, %s", (_name, drawsNear) => {
  beforeEach(() => void (light = drawsNear));
  const long = async () => {
    const server = await open();
    await send(server, turns(Array.from({ length: 40 }, () => 4)));
    const view = show(server);
    await painted();
    view.scroller.focus();
    return view;
  };
  const still = (view: { fromEnd: () => number }, from: number) =>
    vi.waitFor(() => expect(view.fromEnd()).toBe(from));

  it("reaches the start on Home and the end on End, though rows change height on the way", async () => {
    const view = await long();
    expect(view.message(0)).toBeNull();
    await userEvent.keyboard("{Home}");
    await frame();
    growLate(view.scroller.querySelector<HTMLElement>('[data-reply="reply-38-1"]')!);
    const { scroller } = view;
    await vi.waitFor(() =>
      expect(scroller.scrollTop).toBeCloseTo(scroller.clientHeight - scroller.scrollHeight, 0),
    );
    expect(view.message(0)).not.toBeNull();
    await userEvent.keyboard("{End}");
    await frame();
    growLate(view.scroller.querySelector<HTMLElement>('[data-reply="reply-1-1"]')!);
    await still(view, 0);
  });

  it("pages as far as the browser does, each press adding a whole page", async () => {
    const view = await long();
    const page = Math.floor(view.scroller.clientHeight * 0.875);
    await userEvent.keyboard("{PageUp}{PageUp}{PageUp}");
    await still(view, 3 * page);
    await userEvent.keyboard("{PageDown}");
    await still(view, 2 * page);
  });

  it("leaves a key alone when a row's own block scrolls for it, or a modifier is held", async () => {
    const view = await long();
    const block = document.createElement("div");
    block.tabIndex = -1;
    block.style.cssText = "height:100px;overflow-y:auto";
    block.append(document.createElement("div"));
    (block.firstChild as HTMLElement).style.height = "1000px";
    view.message(39)!.append(block);
    block.focus({ preventScroll: true });
    await painted();
    const pressed = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      block.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(pressed({ key: "PageDown" })).toBe(false);
    expect(pressed({ key: "PageUp", shiftKey: true })).toBe(false);
    expect(pressed({ key: "PageUp" })).toBe(true);
  });
});
