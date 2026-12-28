// Follows apps/web/src/components/ComposerPromptEditorTiptap.ios.browser.test.tsx.
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { ComposerEditor, type IComposerEditorHandle } from "./ComposerEditor";

// ProseMirror picks its iOS Enter path when its module is first evaluated, so this file reports
// iPadOS Safari's identity (Mac UA, MacIntel, touch points) before any import runs.
vi.hoisted(() => {
  Object.defineProperties(navigator, {
    platform: { configurable: true, value: "MacIntel" },
    vendor: { configurable: true, value: "Apple Computer, Inc." },
    maxTouchPoints: { configurable: true, value: 5 },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

it.each([
  { keyboard: "a hardware keyboard's Shift+Enter", code: "Enter", shiftKey: true },
  { keyboard: "an on-screen keyboard's Enter", code: "", shiftKey: false },
])("replays $keyboard as it was pressed", ({ code, shiftKey }) => {
  const seen: { code: string; shiftKey: boolean }[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  let editor!: IComposerEditorHandle;
  const dispose = render(
    () => (
      <ComposerEditor
        ref={(handle) => {
          editor = handle;
        }}
        class=""
        markdown={false}
        codeTheme="light"
        isShortcut={() => false}
        draftKey={null}
        value="line one"
        placeholder=""
        truncatePlaceholder={false}
        disabled={false}
        readOnly={false}
        held={false}
        chips={{
          skills: () => [],
          models: () => new Set(),
          threadTitle: () => undefined,
          render: () => null,
        }}
        onChange={() => {}}
        onKeyDown={(event) => {
          if (event.key === "Enter") seen.push({ code: event.code, shiftKey: event.shiftKey });
          return false;
        }}
        onPaste={() => false}
        copiedContext={() => null}
      />
    ),
    host,
  );
  flush();
  editor.focusEnd();
  vi.useFakeTimers();
  const init = { key: "Enter", code, keyCode: 13, shiftKey, bubbles: true, cancelable: true };
  editor.element.dispatchEvent(new KeyboardEvent("keydown", init));
  vi.advanceTimersByTime(200);
  expect(seen).toEqual([{ code, shiftKey }]);
  expect(editor.text()).toBe("line one\n");
  dispose();
});
