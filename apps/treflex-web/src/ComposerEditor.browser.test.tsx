import { render } from "@solidjs/web";
import { clearAllComposerDraftHistory } from "@t3tools/client-runtime/composer-editor/draft-history-cache";
import type { ComposerSelectionRange } from "@t3tools/client-runtime/composer-editor/selection";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "./index.css";
import { ComposerEditor, type IComposerEditorHandle } from "./ComposerEditor";

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
  clearAllComposerDraftHistory();
});

interface IMountOptions {
  value?: string;
  draftKey?: string | null;
  onKeyDown?: (event: KeyboardEvent) => boolean;
  onPaste?: (event: ClipboardEvent) => boolean;
  width?: number;
}

/** The editor as the composer holds it: each edit comes back as its value. */
function mount(options: IMountOptions = {}) {
  const [draft, setDraft] = createSignal({
    key: options.draftKey === undefined ? "thread-1" : options.draftKey,
    text: options.value ?? "",
  });
  const [readOnly, setReadOnly] = createSignal(false);
  const [disabled, setDisabled] = createSignal(false);
  const changes: { text: string; selection: ComposerSelectionRange; edited: boolean }[] = [];
  const host = document.createElement("div");
  host.style.width = `${options.width ?? 400}px`;
  document.body.append(host);
  let editor!: IComposerEditorHandle;
  const dispose = render(
    () => (
      <ComposerEditor
        ref={(handle) => {
          editor = handle;
        }}
        class=""
        draftKey={draft().key}
        value={draft().text}
        placeholder="Ask anything"
        truncatePlaceholder={false}
        disabled={disabled()}
        readOnly={readOnly()}
        held={false}
        onChange={(text, selection, edited) => {
          changes.push({ text, selection, edited });
          if (edited) setDraft((held) => ({ ...held, text }));
        }}
        onKeyDown={options.onKeyDown ?? (() => false)}
        onPaste={options.onPaste ?? (() => false)}
      />
    ),
    host,
  );
  flush();
  let mounted = true;
  const unmount = () => {
    if (mounted) dispose();
    mounted = false;
  };
  disposers.push(unmount);
  return {
    host,
    editor,
    changes,
    unmount,
    draft: () => {
      flush();
      return draft().text;
    },
    set: (update: () => void) => {
      update();
      flush();
    },
    open: (key: string, text: string) => {
      setDraft({ key, text });
      flush();
    },
    setText: (text: string) => {
      setDraft((held) => ({ ...held, text }));
      flush();
    },
    setReadOnly,
    setDisabled,
  };
}

const caretAt = (editor: IComposerEditorHandle, offset: number) => {
  editor.focus();
  editor.replace(editor.text(), offset);
};

function paste(target: Element, text: string) {
  const data = new DataTransfer();
  data.setData("text/plain", text);
  const event = new ClipboardEvent("paste", {
    clipboardData: data,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

const key = (target: Element, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

describe("typing", () => {
  it("reports each edit with the caret's place in the text, across lines", async () => {
    const { editor, changes } = mount({ value: "one\ntwo" });
    editor.focusEnd();
    await userEvent.keyboard("!");
    expect(changes.at(-1)).toEqual({
      text: "one\ntwo!",
      selection: { start: 8, end: 8 },
      edited: true,
    });
    await userEvent.keyboard("{Enter}x");
    expect(changes.at(-1)).toEqual({
      text: "one\ntwo!\nx",
      selection: { start: 10, end: 10 },
      edited: true,
    });
  });

  it("keeps Markdown, blank lines and spaces exactly as typed or drafted", async () => {
    const drafts = [
      "# a\n\n- b\n  - c\n\n```ts\nx  = 1\t\n```\n",
      "\n\n",
      "  lead and trail  ",
      "[f](</a b.ts>) @x $skill **b** `c` \\* &amp; <b>",
    ];
    const { editor, setText } = mount();
    for (const draft of drafts) {
      setText(draft);
      expect(editor.text()).toBe(draft);
    }
    setText("");
    editor.focus();
    await userEvent.keyboard("- a{Enter}**b** 1. ");
    expect(editor.text()).toBe("- a\n**b** 1. ");
  });

  it("shows the placeholder only while empty", async () => {
    const { host, editor } = mount();
    expect(host.textContent).toBe("Ask anything");
    editor.focus();
    await userEvent.keyboard("h");
    expect(host.textContent).toBe("h");
  });

  it("adds text from elsewhere at the end as an edit", () => {
    const { editor, changes } = mount({ value: "ab" });
    caretAt(editor, 0);
    editor.insertAtEnd("c\r\nd", true);
    expect(changes.at(-1)).toEqual({
      text: "abc\nd",
      selection: { start: 5, end: 5 },
      edited: true,
    });
  });
});

describe("positions for voice", () => {
  it.each([
    { value: "first\n\nthird line", offset: 0 },
    { value: "first\n\nthird line", offset: 5 },
    { value: "first\n\nthird line", offset: 6 },
    { value: "first\n\nthird line", offset: 7 },
    { value: "first\n\nthird line", offset: 17 },
    { value: "a 👍 b\né", offset: 5 },
  ])("reads back the caret at $offset of $value", ({ value, offset }) => {
    const { editor } = mount({ value });
    caretAt(editor, offset);
    expect(editor.selection()).toEqual({ start: offset, end: offset });
  });

  it("follows typing before the place where speech goes in", async () => {
    const { editor, changes } = mount({ value: "one\ntwo" });
    caretAt(editor, 3);
    await userEvent.keyboard(" more");
    expect(changes.at(-1)).toEqual({
      text: "one more\ntwo",
      selection: { start: 8, end: 8 },
      edited: true,
    });
  });

  it("reads a selection across lines", async () => {
    const { editor } = mount({ value: "one\ntwo" });
    caretAt(editor, 2);
    await userEvent.keyboard("{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}");
    expect(editor.selection()).toEqual({ start: 2, end: 5 });
  });

  it("puts the caret after words that arrive in the middle", () => {
    const { editor, setText } = mount({ value: "one three" });
    caretAt(editor, 4);
    setText("one two three");
    expect(editor.selection()).toEqual({ start: 8, end: 8 });
    expect(editor.focused()).toBe(true);
  });

  it("refuses edits but keeps focus while the words are being sent", async () => {
    const { editor, set, setReadOnly, setText } = mount({ value: "say" });
    editor.focusEnd();
    set(() => setReadOnly(true));
    await userEvent.keyboard("x{Backspace}{Enter}");
    paste(editor.element, "y");
    expect(editor.text()).toBe("say");
    expect(editor.focused()).toBe(true);
    setText("say this");
    expect(editor.text()).toBe("say this");
    set(() => setReadOnly(false));
    await userEvent.keyboard("!");
    expect(editor.text()).toBe("say this!");
  });
});

describe("keys", () => {
  it("leaves an Escape the composer does not handle unclaimed for app commands", async () => {
    const reached: boolean[] = [];
    const onKeyDown = (event: KeyboardEvent) => reached.push(event.defaultPrevented);
    let claims = false;
    const { editor, host } = mount({ onKeyDown: () => claims });
    host.addEventListener("keydown", onKeyDown);
    editor.focus();
    await userEvent.keyboard("{Escape}");
    claims = true;
    await userEvent.keyboard("{Escape}");
    expect(reached).toEqual([false, true]);
  });

  it("leaves an Escape to the input method while the editor is composing", () => {
    const onKeyDown = vi.fn(() => false);
    const reached = vi.fn();
    const { editor, host } = mount({ onKeyDown });
    host.addEventListener("keydown", reached);
    editor.focus();
    editor.element.dispatchEvent(new CompositionEvent("compositionstart"));
    key(editor.element, { key: "Escape", code: "Escape", keyCode: 27 });
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(reached).not.toHaveBeenCalled();
  });

  it("neither sends nor breaks the line on an Enter that commits composed text", () => {
    const onKeyDown = vi.fn(() => true);
    const { editor } = mount({ value: "あ", onKeyDown });
    editor.focusEnd();
    key(editor.element, { key: "Enter", code: "Enter", keyCode: 229 });
    key(editor.element, { key: "Enter", code: "Enter", keyCode: 13, isComposing: true });
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(editor.text()).toBe("あ");
  });

  it("does not add a line for an Enter the composer took", async () => {
    const { editor } = mount({ value: "go", onKeyDown: (event) => event.key === "Enter" });
    editor.focusEnd();
    await userEvent.keyboard("{Enter}");
    expect(editor.text()).toBe("go");
  });
});

describe("paste, copy and cut", () => {
  it("pastes lines at the caret as text", () => {
    const { editor, draft } = mount({ value: "before after" });
    caretAt(editor, 7);
    expect(paste(editor.element, "foo\r\n\r\n**bar** ").defaultPrevented).toBe(true);
    expect(draft()).toBe("before foo\n\n**bar** after");
    expect(editor.selection()).toEqual({ start: 20, end: 20 });
  });

  it("replaces everything selected", async () => {
    const { editor } = mount({ value: "one\ntwo\nthree" });
    editor.focus();
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    paste(editor.element, "new");
    expect(editor.text()).toBe("new");
  });

  it("inserts nothing for a paste the composer took", () => {
    const { editor } = mount({ value: "a", onPaste: () => true });
    editor.focusEnd();
    expect(paste(editor.element, "big").defaultPrevented).toBe(true);
    expect(editor.text()).toBe("a");
  });

  it("copies and cuts the selected lines as plain text", async () => {
    const { editor } = mount({ value: "one\n\ntwo" });
    editor.focus();
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    const clip = (type: "copy" | "cut") => {
      const clipboardData = new DataTransfer();
      const init = { clipboardData, bubbles: true, cancelable: true };
      editor.element.dispatchEvent(new ClipboardEvent(type, init));
      return clipboardData.getData("text/plain");
    };
    expect(clip("copy")).toBe("one\n\ntwo");
    expect(editor.text()).toBe("one\n\ntwo");
    expect(clip("cut")).toBe("one\n\ntwo");
    expect(editor.text()).toBe("");
  });
});

describe("undo", () => {
  const undo = () => userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
  const redo = () => userEvent.keyboard("{ControlOrMeta>}{Shift>}z{/Shift}{/ControlOrMeta}");

  it("stays with its thread and comes back with it", async () => {
    const { editor, open, draft } = mount();
    editor.focus();
    await userEvent.keyboard("alpha");
    open("thread-2", "");
    await undo();
    expect(editor.text()).toBe("");
    await userEvent.keyboard("beta");
    await undo();
    expect(draft()).toBe("");
    open("thread-1", "alpha");
    await undo();
    expect(draft()).toBe("");
    await redo();
    expect(draft()).toBe("alpha");
  });

  it("survives the composer being taken away and put back", async () => {
    const first = mount();
    first.editor.focus();
    await userEvent.keyboard("alpha");
    await undo();
    first.unmount();
    const second = mount();
    second.editor.focus();
    await redo();
    expect(second.draft()).toBe("alpha");
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
    await undo();
    second.unmount();
    const third = mount({ value: "alpha" });
    expect(third.editor.text()).toBe("alpha");
    third.editor.focus();
    await undo();
    expect(third.draft()).toBe("");
  });

  it("is dropped when the draft changed while away", async () => {
    const first = mount();
    first.editor.focus();
    await userEvent.keyboard("alpha");
    first.unmount();
    const second = mount({ value: "changed" });
    second.editor.focusEnd();
    await undo();
    expect(second.editor.text()).toBe("changed");
  });

  it("ignores the browser's undo meant for another field", () => {
    const { editor } = mount({ value: "a" });
    const event = new InputEvent("beforeinput", {
      inputType: "historyUndo",
      bubbles: true,
      cancelable: true,
    });
    editor.element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe("layout", () => {
  it("grows with its lines to a limit, then scrolls only itself to the caret", () => {
    const { host, editor, setText } = mount();
    const empty = host.offsetHeight;
    setText("one\ntwo\nthree\nfour");
    expect(host.offsetHeight).toBeGreaterThan(empty);
    host.style.cssText += "height:120px;overflow:hidden";
    setText(Array.from({ length: 40 }, (_, line) => `line ${line}`).join("\n"));
    editor.focus();
    host.scrollTop = 0;
    editor.element.scrollTop = 0;
    editor.insertAtEnd("\nlast", false);
    const { element } = editor;
    expect(element.offsetHeight).toBe(208);
    const lastLine = element.lastElementChild!.getBoundingClientRect();
    expect(lastLine.bottom).toBeLessThan(element.getBoundingClientRect().bottom);
    expect(host.scrollTop).toBe(0);
  });

  it("takes no focus while disabled", () => {
    const { editor, set, setDisabled } = mount();
    set(() => setDisabled(true));
    editor.element.focus();
    expect(editor.focused()).toBe(false);
    set(() => setDisabled(false));
    editor.focus();
    expect(editor.focused()).toBe(true);
  });

  it("lets the page scroll to it when it takes focus, with the caret at the end", async () => {
    const { editor, changes } = mount({ value: "one\ntwo" });
    const focus = vi.spyOn(editor.element, "focus");
    editor.focusEnd();
    expect(focus.mock.calls).toEqual([[]]);
    await userEvent.keyboard("!");
    expect(changes.at(-1)?.text).toBe("one\ntwo!");
  });

  it("starts the line after an Arabic one on the right", async () => {
    const { editor } = mount({ value: "مرحبا" });
    editor.focusEnd();
    await userEvent.keyboard("{Enter}");
    expect(getComputedStyle(editor.element.lastElementChild!).direction).toBe("rtl");
  });
});
