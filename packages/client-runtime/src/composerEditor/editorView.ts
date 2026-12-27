// oxlint-disable effecttsgo/global-timers -- ProseMirror DOM handlers, outside an Effect runtime.
import { isMacPlatform } from "@t3tools/shared/keybindingMatching";
import { type Editor, Extension } from "@tiptap/core";
import { AllSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import {
  flatToMarkdown,
  flatToPm,
  markdownToFlat,
  pmToFlat,
  serializedMarkdownOffset,
  serializeEditorDoc,
} from "./richTextDoc.ts";
import type { ComposerSelectionRange } from "./selection.ts";
import { type ComposerChangeKind, groupUndoByChangeKind } from "./undoGrouping.ts";

function isComposingSelectAll(view: EditorView, event: KeyboardEvent) {
  if (!view.editable || !view.composing || event.defaultPrevented || event.repeat) return false;
  if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  const key = event.key.toLowerCase();
  if (key === "a") return true;
  if (event.code !== "KeyA") return false;
  return event.key === "Process" || (event.key.length === 1 && !/^[a-z]$/.test(key));
}

export const composerImeSelectAllKey = new PluginKey("composer-ime-select-all");

// macOS can consume Cmd+A to commit marked text while ProseMirror skips its keymap.
export const ComposerImeSelectAll = Extension.create({
  name: "composer-ime-select-all",
  addProseMirrorPlugins() {
    if (!isMacPlatform(navigator.platform)) return [];
    let preserveAllSelection = false;
    return [
      new Plugin({
        key: composerImeSelectAllKey,
        appendTransaction(transactions, { selection: before }, state) {
          if (!preserveAllSelection) return null;
          if (
            !(before instanceof AllSelection) ||
            transactions.some((tr) => tr.docChanged || tr.getMeta("pointer"))
          ) {
            preserveAllSelection = false;
            return null;
          }
          const { selection: next } = state;
          if (!(next instanceof TextSelection)) return null;
          preserveAllSelection = false;
          // Delayed IME cleanup reads back only text, omitting leading rules included by atStart.
          const range = TextSelection.between(before.$from, before.$to);
          if (next.empty || next.from !== range.from || next.to !== range.to) return null;
          return state.tr.setSelection(new AllSelection(state.doc));
        },
        view(view) {
          const controller = new AbortController();
          const { signal } = controller;
          let generation = 0;
          let pending = false;
          const cancel = ({ type }: Event) => {
            generation++;
            pending = false;
            if (type !== "keyup") preserveAllSelection = false;
          };
          const onKeyDown = (event: KeyboardEvent) => {
            cancel(event);
            pending = isComposingSelectAll(view, event);
          };
          const onCompositionEnd = () => {
            if (!pending) return;
            pending = false;
            const current = generation;
            // ProseMirror queues the final DOM flush in its own compositionend listener.
            queueMicrotask(() => {
              if (current !== generation || signal.aborted || view.isDestroyed) return;
              if (!view.editable || view.composing || !view.hasFocus()) return;
              view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
              preserveAllSelection = view.state.selection instanceof AllSelection;
            });
          };
          for (const type of ["keyup", "blur", "pointerdown", "mousedown", "compositionstart"]) {
            view.dom.addEventListener(type, cancel, { signal });
          }
          view.dom.addEventListener("keydown", onKeyDown, { signal });
          view.dom.addEventListener("compositionend", onCompositionEnd, { signal });
          return { destroy: () => controller.abort() };
        },
      }),
    ];
  },
});

export const ComposerUndoGroupingExtension = Extension.create<
  Record<string, never>,
  { previous: ComposerChangeKind | null }
>({
  name: "composer-undo-grouping",
  addStorage() {
    return { previous: null };
  },
  dispatchTransaction({ transaction, next }) {
    this.storage.previous = groupUndoByChangeKind(transaction, this.storage.previous);
    next(transaction);
  },
});

/** Pausing native caret blink after 15s of rest keeps Chromium's compositor idle when nothing changes. */
export function installSteadyIdleCaret(editor: Editor): (() => void) | undefined {
  if (typeof CSS === "undefined" || !CSS.supports?.("caret-animation", "manual")) return;
  const { view } = editor;
  const controller = new AbortController();
  const idleDelayMs = 15_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let activeUntil = 0;

  const clearIdle = () => {
    clearTimeout(timer);
    timer = undefined;
    view.dom.removeAttribute("data-idle-caret");
  };

  const settle = () => {
    const remaining = activeUntil - performance.now();
    if (remaining > 0) {
      timer = setTimeout(settle, remaining);
      return;
    }
    timer = undefined;
    if (view.hasFocus() && !view.composing) {
      view.dom.setAttribute("data-idle-caret", "");
    }
  };

  const wake = () => {
    activeUntil = performance.now() + idleDelayMs;
    if (timer !== undefined) return;
    view.dom.removeAttribute("data-idle-caret");
    timer = setTimeout(settle, idleDelayMs);
  };

  const onSelectionUpdate = () => {
    if (view.hasFocus()) wake();
  };

  for (const eventType of [
    "focus",
    "keydown",
    "pointerdown",
    "beforeinput",
    "compositionstart",
    "compositionend",
  ]) {
    view.dom.addEventListener(eventType, wake, { signal: controller.signal });
  }
  view.dom.addEventListener("blur", clearIdle, { signal: controller.signal });
  editor.on("selectionUpdate", onSelectionUpdate);
  if (view.hasFocus()) wake();

  return () => {
    controller.abort();
    editor.off("selectionUpdate", onSelectionUpdate);
    clearIdle();
  };
}

/**
 * Chromium shares one document undo stack across inputs, so undoing past another field's edits can
 * fire historyUndo/historyRedo on an unfocused composer.
 */
export function blockUnfocusedHistoryInput(view: EditorView, event: InputEvent): boolean {
  if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return false;
  if (view.hasFocus()) return false;
  event.preventDefault();
  return true;
}

/**
 * Handles every Escape that is not the input method's, since ProseMirror would claim it and hide it
 * from app commands such as stopping a turn. Returns whether the key was an Escape it took.
 */
export function routeComposerEscape(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return false;
  // Some browsers drop isComposing mid-composition; keep that Escape from app commands.
  if (view.composing) {
    event.stopPropagation();
    return true;
  }
  if (view.someProp("handleKeyDown", (handler) => handler(view, event))) event.preventDefault();
  return true;
}

export interface ComposerKeydownIdentity {
  readonly code: string;
  readonly shiftKey: boolean;
}

export function keydownIdentity(event: KeyboardEvent): ComposerKeydownIdentity {
  return { code: event.code, shiftKey: event.key === "Enter" && event.shiftKey };
}

/**
 * On Android and iOS (iPadOS Safari included) ProseMirror replays Enter as a made-up event whose
 * `code` is always "Enter" and that has no modifiers. This restores the real keydown's code (empty
 * for a software keyboard) and Shift, so Shift+Enter stays a newline.
 */
export function restoreReplayedEnter(
  view: EditorView,
  event: KeyboardEvent,
  last: ComposerKeydownIdentity,
): void {
  // A thread pop-out's keys are `KeyboardEvent`s of its own window.
  const editorWindow = view.dom.ownerDocument.defaultView ?? window;
  if (!(event instanceof editorWindow.KeyboardEvent)) Object.assign(event, last);
}

/** The selection as offsets into the serialized Markdown. */
export function markdownSelection(editor: Editor): ComposerSelectionRange {
  const map = serializeEditorDoc(editor.state.doc);
  const { from, to } = editor.state.selection;
  return {
    start: flatToMarkdown(map, pmToFlat(map, from)),
    end: flatToMarkdown(map, pmToFlat(map, to)),
  };
}

/** Placing the caret can show Markdown markers, so place it again in the shown source. */
export function selectMarkdownOffset(
  editor: Editor,
  source: string,
  offset: number,
  end = offset,
): void {
  for (let pass = 0; pass < 2; pass += 1) {
    const map = serializeEditorDoc(editor.state.doc);
    const position = (at: number) =>
      flatToPm(map, markdownToFlat(map, serializedMarkdownOffset(source, map.value, at)));
    const from = position(offset);
    const to = offset === end ? from : position(end);
    const { selection } = editor.state;
    if (pass > 0 && selection.from === from && selection.to === to) return;
    editor.commands.setTextSelection({ from, to });
  }
}

/** Native scrolling follows only real input; explicitly reveal programmatically placed carets. */
export function scrollTiptapCaretIntoView(editor: Editor): void {
  editor.view.dispatch(editor.state.tr.scrollIntoView());
}

/** Scrolls only the editor's own box: a mounting composer must not move the timeline or page. */
export function revealCaretInEditor(editor: Editor): void {
  const scroller = editor.view.dom;
  const caret = editor.view.coordsAtPos(editor.state.selection.head);
  const box = scroller.getBoundingClientRect();
  // Padding can be reserved for controls drawn over the box, such as mobile pending-answer actions.
  const style = getComputedStyle(scroller);
  const bottom = box.bottom - parseFloat(style.paddingBottom);
  const top = box.top + parseFloat(style.paddingTop);
  if (caret.bottom > bottom) scroller.scrollTop += caret.bottom - bottom;
  else if (caret.top < top) scroller.scrollTop -= top - caret.top;
}

function isTextNode(node: ChildNode | null): node is Text {
  return node?.nodeType === 3;
}

// Not `instanceof`: a thread pop-out's nodes are made by another window.
function isElementNode(node: globalThis.Node | null): node is Element {
  return node?.nodeType === 1;
}

function caretLineRect(range: Range, edge: "start" | "end"): DOMRect | null {
  const collapsedRects = Array.from(range.getClientRects()).filter((rect) => rect.height > 0);
  const collapsedRect = edge === "start" ? collapsedRects.at(-1) : collapsedRects[0];
  if (collapsedRect) return collapsedRect;

  const container = range.startContainer;
  const ownerDocument = container.ownerDocument ?? document;
  if (container.nodeType === 3) {
    const textNode = container as Text;
    if (textNode.data.length === 0) return null;
    const probeStart = Math.max(
      0,
      Math.min(
        edge === "start" ? range.startOffset : range.startOffset - 1,
        textNode.data.length - 1,
      ),
    );
    const probeRange = ownerDocument.createRange();
    probeRange.setStart(textNode, probeStart);
    probeRange.setEnd(textNode, probeStart + 1);
    const probeRect = Array.from(probeRange.getClientRects()).find((rect) => rect.height > 0);
    if (probeRect) return probeRect;
    const boundingRect = probeRange.getBoundingClientRect();
    return boundingRect.height > 0 ? boundingRect : null;
  }

  if (!isElementNode(container)) return null;
  const neighbour =
    container.childNodes[Math.max(0, range.startOffset - 1)] ??
    container.childNodes[range.startOffset] ??
    null;
  if (isElementNode(neighbour)) {
    const neighbourRect = neighbour.getBoundingClientRect();
    if (neighbourRect.height > 0) return neighbourRect;
  } else if (isTextNode(neighbour) && neighbour.data.length > 0) {
    const isBeforeCaret = neighbour === container.childNodes[range.startOffset - 1];
    const probeStart = isBeforeCaret ? neighbour.data.length - 1 : 0;
    const probeRange = ownerDocument.createRange();
    probeRange.setStart(neighbour, probeStart);
    probeRange.setEnd(neighbour, probeStart + 1);
    const probeRect = Array.from(probeRange.getClientRects()).find((rect) => rect.height > 0);
    if (probeRect) return probeRect;
  }
  const containerRect = container.getBoundingClientRect();
  return containerRect.height > 0 ? containerRect : null;
}

/** Whether a collapsed caret at `offset` of `value` sits on the first or last line as drawn. */
export function isCaretOnVisualEdge(
  view: EditorView,
  value: string,
  offset: number,
  edge: "start" | "end",
): boolean {
  if (value.length === 0) return true;
  const beyond = edge === "start" ? value.slice(0, offset) : value.slice(offset);
  if (beyond.includes("\n")) return false;
  const rootElement = view.dom;
  const selection = rootElement.ownerDocument.getSelection();
  if (
    !selection ||
    !selection.isCollapsed ||
    selection.rangeCount === 0 ||
    !selection.anchorNode ||
    !rootElement.contains(selection.anchorNode)
  ) {
    return false;
  }
  const caretRect = caretLineRect(selection.getRangeAt(0), edge);
  if (!caretRect) return false;
  const edgeElement =
    edge === "start" ? rootElement.firstElementChild : rootElement.lastElementChild;
  const edgeRect = (edgeElement ?? rootElement).getBoundingClientRect();
  const threshold = caretRect.height / 2;
  return edge === "start"
    ? caretRect.top - edgeRect.top < threshold
    : edgeRect.bottom - caretRect.bottom < threshold;
}
