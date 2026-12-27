import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { held, implementation } from "treflex";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import type { IChecklistStep } from "./checklist";
import { EDIT_QUEUED_EVENT } from "./composerFocus";
import { type IQueueCommand, queueCommandEffect } from "./Infrastructure/commandEffects";
import { delayEffect } from "./Infrastructure/delay";
import { storeDraftEffect } from "./Infrastructure/draftMemory";
import { featureTree, setField } from "./testing/featureTree";
import { type IChecklist, TurnStatus } from "./TurnStatus";

vi.mock("./TimelineRows", () => ({ QueuedMessage: () => null }));
vi.mock("./Composer", () => ({ isAlternate: () => false, MOD_LABEL: "Ctrl" }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);
vi.stubGlobal("matchMedia", () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
}));

Element.prototype.getAnimations = () => [];

const steps = (count: number): IChecklist => ({
  Steps: Array.from(
    { length: count },
    (_, index) => ({ text: `Step ${index}`, status: "pending" }) as unknown as IChecklistStep,
  ),
  Active: 0,
  Done: 0,
});

const queuedRun = { "run-1": { id: "run-1", ordinal: 1, status: "queued" } };

function show(
  initial: IChecklist | null,
  runs: Record<string, unknown>,
  options: {
    messages?: Record<string, unknown>;
    queueCommand?: (command: IQueueCommand) => void;
  } = {},
) {
  const { runtime, Features } = featureTree(
    { Thread: { Runs: runs, Messages: options.messages ?? {} } },
    {
      implementations: [
        held(delayEffect),
        implementation(storeDraftEffect, () => {}),
        implementation(queueCommandEffect, (command) => options.queueCommand?.(command)),
      ],
    },
  );
  const [checklist, setChecklist] = createSignal<IChecklist | null>(initial);
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <Features>
        <TurnStatus state="running" checklist={checklist()} />
      </Features>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const toggle = () => host.querySelector<HTMLButtonElement>("button[aria-haspopup=dialog]");
  return {
    toggle,
    expanded: () => toggle()?.getAttribute("aria-expanded") ?? null,
    press: () => {
      toggle()!.click();
      flush();
    },
    list: (next: IChecklist | null) => {
      setChecklist(next);
      flush();
    },
    runs: async (next: Record<string, unknown>) => {
      await runtime.dispatch(setField, runtime.state.Thread, "Runs", next);
      flush();
    },
  };
}

describe("the turn status popovers", () => {
  it("a to-do list that shortens or ends takes its open popover with it, and the next one starts closed", () => {
    const status = show(steps(12), {});
    for (const gone of [steps(1), null]) {
      status.press();
      expect(status.expanded()).toBe("true");
      status.list(gone);
      expect(status.toggle()).toBeNull();
      status.list(steps(12));
      expect(status.expanded()).toBe("false");
    }
  });

  it("a queue that empties takes its open popover with it, and the next one starts closed", async () => {
    const status = show(null, queuedRun);
    status.press();
    expect(status.expanded()).toBe("true");
    await status.runs({});
    expect(status.toggle()).toBeNull();
    await status.runs(queuedRun);
    expect(status.expanded()).toBe("false");
  });

  it("lists the queue in the order it'll be sent, without the server's own messages, and moves a message", async () => {
    const presses: unknown[] = [];
    const queued = (id: string, ordinal: number, queuePosition?: number) => ({
      id,
      ordinal,
      queuePosition,
      status: "queued",
      userMessageId: `of-${id}`,
    });
    const status = show(
      null,
      { a: queued("a", 1, 3), b: queued("b", 2, 1), c: queued("c", 3, 2), auto: queued("auto", 4) },
      {
        messages: { "of-auto": { id: "of-auto", notification: {} } },
        queueCommand: (command) => void presses.push(command.Operation),
      },
    );
    expect(status.toggle()!.textContent).toContain("3 queued");
    status.press();
    const buttons = (label: string) =>
      Array.from(document.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`));
    expect(buttons("Move up").map((button) => button.disabled)).toEqual([true, false, false]);
    expect(buttons("Move down").map((button) => button.disabled)).toEqual([false, false, true]);
    const press = async (label: string, index: number) => {
      const count = presses.length;
      buttons(label)[index]!.click();
      await vi.waitFor(() => expect(presses).toHaveLength(count + 1));
      await vi.waitFor(() => expect(buttons("Move up")[1]!.disabled).toBe(false));
    };
    await press("Move up", 2);
    await press("Move down", 0);
    await press("Move down", 1);
    expect(presses).toEqual([
      { Kind: "reorder", RunId: "a", BeforeRunId: "c" },
      { Kind: "reorder", RunId: "b", BeforeRunId: "a" },
      { Kind: "reorder", RunId: "c", BeforeRunId: null },
    ]);
    await status.runs({ a: queued("a", 1) });
    expect(buttons("Move up")).toEqual([]);
  });

  it("closing the queue keeps a half-made edit, which the toggle mentions, for when it opens again", async () => {
    const status = show(null, queuedRun);
    const editor = () =>
      document.querySelector<HTMLTextAreaElement>(
        '[aria-label="Edit queued message"]:is(textarea)',
      );
    status.press();
    document.querySelector<HTMLButtonElement>('button[aria-label="Edit queued message"]')!.click();
    flush();
    expect(document.activeElement).toBe(editor());
    editor()!.value = "half";
    editor()!.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    status.press();
    await vi.waitFor(() => expect(editor()).toBeNull());
    status.press();
    expect(editor()?.value).toBe("half");
    expect(status.toggle()!.textContent).toContain("1 queued, editing");
  });

  it("the edit shortcut opens its own thread's queue on the editor, and ending the edit closes it", async () => {
    const status = show(null, queuedRun);
    const ask = (ThreadId: string) => {
      window.dispatchEvent(
        new CustomEvent(EDIT_QUEUED_EVENT, { detail: { ThreadId, RunId: "run-1" } }),
      );
      flush();
    };
    ask("another");
    expect(status.expanded()).toBe("false");
    status.press();
    document.querySelector<HTMLButtonElement>('button[aria-label="Edit queued message"]')!.click();
    flush();
    status.press();
    ask("thread-1");
    const editor = document.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(document.activeElement).toBe(editor);
    editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    flush();
    expect(status.expanded()).toBe("false");
  });
});
