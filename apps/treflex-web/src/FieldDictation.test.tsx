import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { IRecording } from "./Dictation";
import { TOGGLE_DICTATION_EVENT } from "./composerFocus";
import { draftShown } from "./dictationPresence";
import type { IFieldVoice } from "./FieldDictation";
import { LineNoteDraft } from "./LineNote";
import { featureTree } from "./testing/featureTree";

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

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

function card(text: string) {
  const [phase, setPhase] = createSignal<IRecording["Phase"]>("idle");
  const held = () =>
    phase() === "idle"
      ? null
      : ({ Phase: phase(), Error: null, ErrorAction: null, StartedAt: 0 } as IRecording);
  const voice = {
    owner: () => "card",
    held,
    busy: () => held() !== null && phase() !== "error",
    offered: () => true,
    elsewhere: () => false,
    start: vi.fn<IFieldVoice["start"]>(),
    stop: vi.fn<IFieldVoice["stop"]>(),
    forget: vi.fn<IFieldVoice["forget"]>(),
    submit: vi.fn<IFieldVoice["submit"]>(),
  };
  const on = { comment: vi.fn<(text: string) => void>(), cancel: vi.fn<() => void>() };
  const { Features } = featureTree();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <Features>
        <LineNoteDraft
          rangeLabel="L2"
          text={text}
          onTextChange={() => {}}
          onComment={on.comment}
          onQuote={on.comment}
          onCancel={on.cancel}
          voice={voice}
          submitting={() => ({ Kind: "fileNote", Contents: "one" })}
        />
      </Features>
    ),
    host,
  );
  disposers.push(dispose);
  flush();
  const box = host.querySelector("textarea")!;
  return {
    voice,
    on,
    box,
    dispose,
    to: (next: IRecording["Phase"]) => {
      setPhase(next);
      flush();
    },
    button: (name: string) =>
      [...host.querySelectorAll("button")].find(
        (entry) => entry.textContent.trim() === name || entry.ariaLabel === name,
      ),
    press: (key: string) =>
      box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
  };
}

describe("dictating into a comment card", () => {
  it("starts at the caret, from the mic or from the shortcut while the box has focus", () => {
    const at = card("Rename this");
    window.dispatchEvent(new Event(TOGGLE_DICTATION_EVENT));
    expect(at.voice.start).not.toHaveBeenCalled();
    at.box.focus();
    at.box.setSelectionRange(6, 6);
    window.dispatchEvent(new Event(TOGGLE_DICTATION_EVENT));
    at.button("Start voice input")!.click();
    const caret = { Text: "Rename this", Start: 6, End: 6 };
    expect(at.voice.start.mock.calls).toEqual([[caret], [caret]]);
  });

  it("takes no typing while it records, and sends an empty card once its words are in", () => {
    const at = card("");
    expect(at.button("Comment")!.disabled).toBe(true);
    at.to("preparing");
    expect(at.button("Comment")!.disabled).toBe(true);
    at.to("recording");
    expect(at.box.readOnly).toBe(true);
    at.button("Comment")!.click();
    expect(at.voice.submit).toHaveBeenCalledOnce();
    expect(at.on.comment).not.toHaveBeenCalled();
  });

  it("ends the recording at the first Escape and closes at the second", () => {
    const at = card("half");
    at.to("recording");
    at.press("Escape");
    expect(at.voice.forget).toHaveBeenCalledOnce();
    expect(at.on.cancel).not.toHaveBeenCalled();
    at.to("idle");
    at.press("Escape");
    expect(at.on.cancel).toHaveBeenCalledOnce();
  });

  it("counts as on screen only while it's drawn", () => {
    const at = card("");
    expect(draftShown("card")).toBe(true);
    at.dispose();
    flush();
    expect(draftShown("card")).toBe(false);
  });
});
