import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { toastManager } from "../ui/toastStore";
import { type INotificationShow, threadNotifier } from "./notifications";

class FakeNotification {
  static permission = "granted";
  static shown: FakeNotification[] = [];
  closed = false;
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    FakeNotification.shown.push(this);
  }
  addEventListener() {}
  close() {
    this.closed = true;
  }
}

function startNotifier() {
  const controller = new AbortController();
  let methods: Record<string, (ctx: unknown, ...args: never[]) => void> = {};
  threadNotifier(
    {} as never,
    {
      signal: controller.signal,
      emit: async () => {},
      methods: (given: typeof methods) => {
        methods = given;
      },
    } as never,
  );
  return {
    call: (name: string, ...args: unknown[]) => methods[name]!({}, ...(args as never[])),
    stop: () => controller.abort(),
  };
}

const note = (threadId: string): INotificationShow => ({
  ThreadId: threadId,
  Kind: "completion",
  Status: "completion",
  Title: "Thread completed",
  Body: threadId,
  Tag: `tag-${threadId}`,
  InApp: false,
  Viewing: false,
});

describe("system notifications", () => {
  let platform: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    FakeNotification.shown = [];
    vi.stubGlobal("Notification", FakeNotification);
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("give each notification its own tag on Windows, closing the one it replaces", () => {
    const notifier = startNotifier();
    notifier.call("setMode", "notifications", false);
    notifier.call("show", note("t-1"));
    notifier.call("show", note("t-1"));
    const [first, second] = FakeNotification.shown;
    expect(first!.options.tag).not.toBe(second!.options.tag);
    expect(first!.options.tag?.startsWith("tag-t-1")).toBe(true);
    expect([first!.closed, second!.closed]).toEqual([true, false]);
    notifier.stop();
  });

  it("keep the thread's tag elsewhere", () => {
    platform.mockReturnValue("Linux x86_64");
    const notifier = startNotifier();
    notifier.call("setMode", "notifications", false);
    notifier.call("show", note("t-1"));
    expect(FakeNotification.shown[0]!.options.tag).toBe("tag-t-1");
    notifier.stop();
  });

  it("close a thread's notification once it's visited on another client", () => {
    const notifier = startNotifier();
    notifier.call("setMode", "notifications", false);
    notifier.call("show", note("t-1"));
    notifier.call("show", note("t-2"));
    notifier.call("visited", ["t-1"]);
    expect(FakeNotification.shown.map((shown) => shown.closed)).toEqual([true, false]);
    notifier.stop();
  });

  it("close the notifications of threads a project filter hides", () => {
    const notifier = startNotifier();
    notifier.call("setMode", "notifications", false);
    notifier.call("show", note("t-1"));
    notifier.call("show", note("t-2"));
    notifier.call("filtered", ["t-2"]);
    expect(FakeNotification.shown.map((shown) => shown.closed)).toEqual([true, false]);
    notifier.stop();
  });

  it("tell of a review guide away from the app, or in a toast where it isn't on screen", () => {
    const said = vi.spyOn(toastManager, "add");
    const notifier = startNotifier();
    const guide = {
      Reference: { ProjectId: "p-1", Host: "github.com", Repository: "acme/app", Number: 7 },
      Name: "Add a panel",
      Failure: null,
      Tag: "guide-7",
      Shown: true,
    };
    notifier.call("setMode", "notifications", false);
    notifier.call("guide", guide);
    expect(FakeNotification.shown.map(({ title }) => title)).toEqual(["Review guide ready"]);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    notifier.call("guide", guide);
    expect(said).not.toHaveBeenCalled();
    notifier.call("guide", { ...guide, Shown: false, Failure: "No model." });
    expect(said.mock.calls).toMatchObject([
      [{ type: "error", title: "Review guide failed", description: "Add a panel: No model." }],
    ]);
    expect(FakeNotification.shown).toHaveLength(1);
    notifier.stop();
  });
});
