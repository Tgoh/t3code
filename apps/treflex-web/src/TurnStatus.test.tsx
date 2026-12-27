import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { held, implementation } from "treflex";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import type { IChecklistStep } from "./checklist";
import { EDIT_QUEUED_EVENT } from "./composerFocus";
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

function show(initial: IChecklist | null, runs: Record<string, unknown>) {
  const { runtime, Features } = featureTree(
    { Thread: { Runs: runs, Messages: {} } },
    { implementations: [held(delayEffect), implementation(storeDraftEffect, () => {})] },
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
