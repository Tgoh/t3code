import { describe, expect, it } from "vite-plus/test";

import {
  dictationTakesEscape,
  pasteToFocusComposer,
  shouldRedirectInputToComposer,
  shouldTypeToFocusComposer,
} from "./composerFocusRedirect";

/** An element that matches the selectors naming its tag or attributes, as `closest` would. */
function element(tag: string, attributes: Record<string, string> = {}) {
  return {
    closest: (selector: string) =>
      selector
        .split(",")
        .some(
          (part) =>
            part === tag ||
            Object.entries(attributes).some(([name, value]) => part === `[${name}="${value}"]`) ||
            (part === "a[href]" && tag === "a" && "href" in attributes) ||
            (part === `${tag}[controls]` && "controls" in attributes),
        )
        ? {}
        : null,
    getAttribute: (name: string) => attributes[name] ?? null,
  };
}

const body = element("body");
const button = element("button");
const link = element("a", { href: "#" });
const threadRow = element("div", { role: "button" });

function keydown(
  key: string,
  path: unknown[] = [body],
  modifiers: Partial<
    Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing", boolean> & {
      keyCode: number;
    }
  > = {},
) {
  return {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    defaultPrevented: false,
    target: path[0],
    composedPath: () => [...path],
    ...modifiers,
  } as unknown as KeyboardEvent;
}

function paste(text: string, files = 0, path: unknown[] = [body]) {
  return {
    defaultPrevented: false,
    target: path[0],
    composedPath: () => [...path],
    clipboardData: { files: { length: files }, getData: () => text },
  } as unknown as ClipboardEvent;
}

const types = (event: KeyboardEvent, covered = false) => shouldTypeToFocusComposer(event, covered);

describe("type-to-focus", () => {
  it("takes a printable key pressed outside any field, shifted or not", () => {
    expect(types(keydown("h"))).toBe(true);
    expect(types(keydown("H", [body], { shiftKey: true }))).toBe(true);
    expect(types(keydown("?"))).toBe(true);
    expect(types(keydown(" "))).toBe(true);
  });

  it("takes a printable key typed on a button or a link", () => {
    for (const target of [button, link, threadRow]) {
      expect(types(keydown("h", [target, body]))).toBe(true);
      expect(types(keydown("H", [target, body], { shiftKey: true }))).toBe(true);
    }
  });

  it("leaves Space and Enter with a focused button or link", () => {
    for (const target of [button, link, threadRow]) {
      expect(types(keydown(" ", [target, body]))).toBe(false);
      expect(types(keydown("Enter", [target, body]))).toBe(false);
    }
  });

  it("leaves keys aimed at fields alone", () => {
    for (const target of [
      element("input"),
      element("textarea"),
      element("div", { contenteditable: "true" }),
      element("div", { role: "textbox" }),
    ]) {
      expect(types(keydown("a", [target, body]))).toBe(false);
    }
  });

  it("leaves keys alone while a layer covers the composer", () => {
    expect(types(keydown("a"), true)).toBe(false);
    expect(types(keydown("a", [button, body]), true)).toBe(false);
  });

  it("leaves keys with modifiers alone", () => {
    for (const target of [body, button]) {
      expect(types(keydown("k", [target, body], { ctrlKey: true }))).toBe(false);
      expect(types(keydown("k", [target, body], { metaKey: true }))).toBe(false);
      expect(types(keydown("k", [target, body], { altKey: true }))).toBe(false);
    }
  });

  it("leaves a key claimed by aria-keyshortcuts unless it's shifted", () => {
    const claimed = element("div", { "aria-keyshortcuts": "J K" });
    expect(types(keydown("j", [claimed, body]))).toBe(false);
    expect(types(keydown("j", [button, claimed, body]))).toBe(false);
    expect(types(keydown("x", [claimed, body]))).toBe(true);
    expect(types(keydown("J", [claimed, body], { shiftKey: true }))).toBe(true);
    const shifted = element("div", { "aria-keyshortcuts": "Shift+J Space" });
    expect(types(keydown("J", [shifted, body], { shiftKey: true }))).toBe(false);
    expect(types(keydown("j", [shifted, body]))).toBe(true);
    expect(types(keydown(" ", [shifted, body]))).toBe(false);
  });

  it("takes a supplementary-plane letter and leaves an IME's keyCode 229 alone", () => {
    expect(types(keydown("𝒳"))).toBe(true);
    expect(types(keydown("a", [body], { keyCode: 229 }))).toBe(false);
  });

  it("leaves keys on media controls alone", () => {
    expect(types(keydown("k", [element("video", { controls: "" }), body]))).toBe(false);
    expect(types(keydown("k", [element("audio", { controls: "" }), body]))).toBe(false);
    expect(types(keydown("k", [element("video"), body]))).toBe(true);
  });

  it("leaves named keys, IME composition, other controls and handled keys alone", () => {
    expect(types(keydown("Enter"))).toBe(false);
    expect(types(keydown("F2"))).toBe(false);
    expect(types(keydown("a", [body], { isComposing: true }))).toBe(false);
    for (const target of [element("div", { role: "menuitem" }), element("div", { role: "tab" })]) {
      expect(types(keydown("a", [target, body]))).toBe(false);
    }
    const handled = keydown("a", [button, body]);
    (handled as { defaultPrevented: boolean }).defaultPrevented = true;
    expect(types(handled)).toBe(false);
  });
});

describe("Escape while dictating", () => {
  const escape = (path: unknown[] = [body], modifiers = {}) => keydown("Escape", path, modifiers);

  it("cancels dictation from the page or the composer", () => {
    expect(dictationTakesEscape(escape(), false, null)).toBe(true);
    expect(dictationTakesEscape(escape([element("textarea"), body]), false, null)).toBe(true);
    expect(dictationTakesEscape(keydown("Enter"), false, null)).toBe(false);
  });

  it("leaves an input method's Escape alone, even one the browser no longer marks", () => {
    expect(dictationTakesEscape(escape([body], { isComposing: true }), false, null)).toBe(false);
    expect(dictationTakesEscape(escape([body], { keyCode: 229 }), false, null)).toBe(false);
    const field = element("textarea");
    expect(dictationTakesEscape(escape([field, body]), false, field)).toBe(false);
  });

  it("lets an open dialog, menu, drawer or find bar close first", () => {
    expect(dictationTakesEscape(escape(), true, null)).toBe(false);
    for (const layer of [
      element("div", { role: "dialog" }),
      element("div", { role: "menu" }),
      element("div", { role: "search" }),
    ]) {
      expect(dictationTakesEscape(escape([layer, body]), false, null)).toBe(false);
    }
  });
});

describe("paste-to-focus", () => {
  it("takes pasted text or files outside any field, and leaves fields and controls alone", () => {
    expect(pasteToFocusComposer(paste("hello"))?.getData("text/plain")).toBe("hello");
    expect(pasteToFocusComposer(paste(""))).toBeNull();
    expect(pasteToFocusComposer(paste("", 1))?.files.length).toBe(1);
    expect(pasteToFocusComposer(paste("hello", 0, [element("input"), body]))).toBeNull();
    expect(shouldRedirectInputToComposer(paste("hello", 0, [button, body]))).toBe(false);
  });

  it("takes an image still on its way, so the composer can say so", () => {
    const unready = {
      ...paste(""),
      clipboardData: {
        files: { length: 0 },
        items: [{ kind: "file", type: "image/png", getAsFile: () => null }],
        getData: () => "",
      },
    } as unknown as ClipboardEvent;
    expect(pasteToFocusComposer(unready)).not.toBeNull();
  });
});
