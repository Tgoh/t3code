// Follows apps/web/src/components/ComposerPromptEditorTiptap.tsx in its literal text mode.
import {
  restoreComposerDraftEditorState,
  saveComposerDraftEditorState,
} from "@t3tools/client-runtime/composer-editor/draft-history";
import {
  blockUnfocusedHistoryInput,
  ComposerImeSelectAll,
  ComposerUndoGroupingExtension,
  installSteadyIdleCaret,
  keydownIdentity,
  markdownSelection,
  restoreReplayedEnter,
  revealCaretInEditor,
  routeComposerEscape,
  selectMarkdownOffset,
} from "@t3tools/client-runtime/composer-editor/editor-view";
import {
  buildDocJson,
  serializeEditorDoc,
  serializeSelection,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";
import type { ComposerSelectionRange } from "@t3tools/client-runtime/composer-editor/selection";
import { ComposerTextDirectionExtension } from "@t3tools/client-runtime/composer-editor/text-direction";
import {
  COMPOSER_UNDO_GROUP_DELAY,
  markAsClipboardEdit,
} from "@t3tools/client-runtime/composer-editor/undo-grouping";
import { Editor, Extension } from "@tiptap/core";
import { Document } from "@tiptap/extension-document";
import { HardBreak } from "@tiptap/extension-hard-break";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Text } from "@tiptap/extension-text";
import { UndoRedo } from "@tiptap/extensions";
import { splitBlockKeepMarks } from "@tiptap/pm/commands";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice } from "@tiptap/pm/model";
import { EditorState, Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { createEffect, Show } from "solid-js";

import { cleanupRef } from "./ui/cleanupRef";

export interface IComposerEditorHandle {
  readonly element: HTMLElement;
  text(): string;
  selection(): ComposerSelectionRange;
  focused(): boolean;
  focus(): void;
  focusEnd(): void;
  blur(): void;
  /** Rewrites the text without reporting it as typed. */
  replace(text: string, caret: number): void;
  /** Adds text at the end as if it had been typed or pasted there. */
  insertAtEnd(text: string, pasted: boolean): void;
}

interface IComposerEditorProps {
  ref: (handle: IComposerEditorHandle) => void;
  /** Whose undo history this is; null for text kept only while it is shown, such as an answer. */
  draftKey: string | null;
  value: string;
  placeholder: string;
  truncatePlaceholder: boolean;
  /** Takes no focus. */
  disabled: boolean;
  /** Keeps focus, and so a phone's keyboard, but refuses edits. */
  readOnly: boolean;
  held: boolean;
  class: string;
  /** A person's edit or caret move, never one made through the handle or `value`. */
  onChange: (text: string, selection: ComposerSelectionRange, edited: boolean) => void;
  /** Returns whether it took the key. */
  onKeyDown: (event: KeyboardEvent) => boolean;
  /** Returns whether it took the paste. */
  onPaste: (event: ClipboardEvent) => boolean;
}

const NO_SKILLS = () => null;
const docJson = (text: string) =>
  buildDocJson(text, NO_SKILLS, { styling: false, literalText: true });
const docText = (state: EditorState) => serializeEditorDoc(state.doc).value;
const readPlainText = (data: DataTransfer) => data.getData("text/plain").replace(/^\uFEFF/, "");

/** Where the caret goes when the text changes from outside: after what changed. */
function caretAfterRewrite(before: string, caret: number, after: string): number {
  // Words put in at the caret can end like the text before it, so its own place decides first.
  const rest = before.slice(caret);
  if (after.endsWith(rest) && after.startsWith(before.slice(0, caret)))
    return after.length - rest.length;
  const shorter = Math.min(before.length, after.length);
  let kept = 0;
  while (kept < shorter && before.at(-1 - kept) === after.at(-1 - kept)) kept += 1;
  return after.length - kept;
}

function insertText(view: EditorView, text: string, pasted: boolean) {
  const { schema, tr } = view.state;
  const lines = text
    .split(/\r\n?|\n/)
    .map((line) => schema.nodes.paragraph!.create(null, line === "" ? null : schema.text(line)));
  // Open ends join the first and last lines to the text around the caret.
  tr.replaceSelection(new Slice(Fragment.from(lines), 1, 1));
  view.dispatch((pasted ? markAsClipboardEdit(tr, "paste") : tr).scrollIntoView());
}

function copySelection(view: EditorView, event: ClipboardEvent, cut: boolean): boolean {
  const { from, to, empty } = view.state.selection;
  if (event.clipboardData === null || empty) return false;
  event.preventDefault();
  event.clipboardData.setData("text/plain", serializeSelection(view.state.doc, from, to));
  if (cut) view.dispatch(markAsClipboardEdit(view.state.tr.deleteSelection(), "cut"));
  return true;
}

export function ComposerEditor(props: IComposerEditorProps) {
  let editor!: Editor;
  let applying = false;
  let appliedKey: string | null | undefined;
  let reported = { text: "", start: 0, end: 0 };
  let lastKeydown = { code: "", shiftKey: false };

  const report = (): boolean => {
    const { start, end } = markdownSelection(editor);
    const next = { text: docText(editor.state), start, end };
    const edited = next.text !== reported.text;
    const moved = start !== reported.start || end !== reported.end;
    reported = next;
    if (applying || (!edited && !moved)) return false;
    props.onChange(next.text, { start, end }, edited);
    return true;
  };
  const apply = (work: () => void) => {
    applying = true;
    try {
      work();
      report();
    } finally {
      applying = false;
    }
  };
  const replace = (text: string, caret: number) =>
    apply(() => {
      if (docText(editor.state) !== text)
        editor.commands.setContent(docJson(text), { emitUpdate: false });
      selectMarkdownOffset(editor, text, caret);
      revealCaretInEditor(editor);
    });
  const saveHistory = () => {
    if (appliedKey != null) saveComposerDraftEditorState(appliedKey, editor.state, "literal");
  };
  const openDraft = (key: string | null, text: string) =>
    apply(() => {
      saveHistory();
      appliedKey = key;
      const { schema, view } = editor;
      const { plugins } = editor.state;
      const restored =
        key === null
          ? null
          : restoreComposerDraftEditorState({
              draftKey: key,
              mode: "literal",
              expectedValue: text,
              serialize: docText,
              targetSchema: schema,
              targetPlugins: plugins,
            });
      view.updateState(
        restored ?? EditorState.create({ doc: schema.nodeFromJSON(docJson(text)), plugins }),
      );
      // Another draft's edits were grouped last, so the next edit starts its own undo step.
      view.dispatch(closeHistory(editor.state.tr));
      selectMarkdownOffset(editor, text, text.length);
      revealCaretInEditor(editor);
    });

  let shown = { placeholder: "", disabled: false, readOnly: false };
  const attributes = (): Record<string, string> => ({
    class: `composer-tiptap block max-h-52 min-h-[69px] w-full overflow-y-auto px-4 pt-4 pb-2 whitespace-pre-wrap wrap-break-word outline-none data-idle-caret:[caret-animation:manual]`,
    "data-composer-editor": "",
    role: "textbox",
    "aria-multiline": "true",
    "aria-label": shown.placeholder,
    "aria-placeholder": shown.placeholder,
    ...(shown.disabled ? { "aria-disabled": "true" } : {}),
    ...(shown.readOnly ? { "aria-readonly": "true" } : {}),
  });

  const ReadOnly = Extension.create({
    name: "composer-read-only",
    addProseMirrorPlugins: () => [
      new Plugin({
        filterTransaction: (tr) => applying || !shown.readOnly || !tr.docChanged,
      }),
    ],
  });

  const mount = cleanupRef((host: HTMLDivElement) => {
    editor = new Editor({
      element: host,
      extensions: [
        Document,
        Text,
        HardBreak,
        Paragraph,
        UndoRedo.configure({ newGroupDelay: COMPOSER_UNDO_GROUP_DELAY }),
        ComposerUndoGroupingExtension,
        ComposerTextDirectionExtension,
        ComposerImeSelectAll,
        ReadOnly,
      ],
      enablePasteRules: false,
      enableInputRules: false,
      editorProps: {
        attributes,
        // ProseMirror's own scrolls every ancestor and measures them against a visual viewport
        // iOS has panned, which would move the page under an open keyboard.
        handleScrollToSelection: () => {
          revealCaretInEditor(editor);
          return true;
        },
        handleDOMEvents: {
          beforeinput: (view, event) => {
            if (blockUnfocusedHistoryInput(view, event)) return true;
            if (shown.readOnly) event.preventDefault();
            return shown.readOnly;
          },
          keydown: (view, event) => {
            lastKeydown = keydownIdentity(event);
            return routeComposerEscape(view, event);
          },
          copy: (view, event) => copySelection(view, event, false),
          cut: (view, event) => copySelection(view, event, true),
          paste: (view, event) => {
            if (event.clipboardData === null) return false;
            event.preventDefault();
            if (props.onPaste(event)) return true;
            const text = readPlainText(event.clipboardData);
            if (text !== "") insertText(view, text, true);
            return true;
          },
        },
        handleKeyDown: (view, event) => {
          if (event.key !== "Enter") return props.onKeyDown(event);
          if (event.isComposing || event.keyCode === 229) return true;
          restoreReplayedEnter(view, event, lastKeydown);
          if (props.onKeyDown(event)) return true;
          return splitBlockKeepMarks(view.state, (tr) => view.dispatch(tr.scrollIntoView()));
        },
        handleDrop: (view, event, _slice, moved) => {
          const data = event.dataTransfer;
          // Files go to the thread's drop target; a drag within the text keeps ProseMirror's move.
          if (moved || view.dragging || data === null || data.files.length > 0) return false;
          const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
          const text = readPlainText(data);
          if (target === null || text === "") return false;
          const at = TextSelection.near(view.state.doc.resolve(target.pos));
          view.dispatch(view.state.tr.setSelection(at));
          view.focus();
          insertText(view, text, true);
          return true;
        },
      },
      onTransaction: report,
    });
    const { view } = editor;
    const stopIdleCaret = installSteadyIdleCaret(editor);
    const focus = () => {
      const held = view.hasFocus();
      // Never `view.focus()`, even after this: it focuses with preventScroll, and iOS obeys the last
      // focus call, so the page would no longer pan up with the keyboard.
      view.dom.focus();
      if (held || !view.hasFocus()) return;
      const anchor = view.domAtPos(view.state.selection.anchor);
      const head = view.domAtPos(view.state.selection.head);
      document.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
    };
    props.ref({
      element: view.dom,
      text: () => docText(editor.state),
      selection: () => markdownSelection(editor),
      focused: () => document.activeElement === view.dom,
      focus,
      focusEnd: () => {
        const text = docText(editor.state);
        apply(() => selectMarkdownOffset(editor, text, text.length));
        focus();
        revealCaretInEditor(editor);
      },
      blur: () => {
        view.dom.blur();
        // Safari leaves the caret, and with it the keyboard, in an editable element that blurs.
        document.getSelection()?.removeAllRanges();
      },
      replace,
      insertAtEnd: (text, pasted) => {
        const end = TextSelection.atEnd(view.state.doc);
        apply(() => view.dispatch(view.state.tr.setSelection(end)));
        insertText(view, text, pasted);
      },
    });
    return () => {
      saveHistory();
      stopIdleCaret?.();
      editor.destroy();
    };
  });

  createEffect(
    () => ({ key: props.draftKey, text: props.value }),
    ({ key, text }) => {
      const current = docText(editor.state);
      if (key !== appliedKey) openDraft(key, text);
      else if (text !== current)
        replace(text, caretAfterRewrite(current, markdownSelection(editor).end, text));
    },
  );
  createEffect(
    () => ({
      placeholder: props.placeholder,
      disabled: props.disabled,
      readOnly: props.readOnly,
    }),
    (next) => {
      shown = next;
      // Also makes the view read `attributes` again.
      editor.setEditable(!next.disabled, false);
    },
  );

  return (
    <div
      class={`composer-prompt grid grid-cols-[minmax(0,1fr)] text-[14px] leading-relaxed transition-opacity duration-150 data-held:opacity-65 ${props.class}`}
      data-held={props.held ? "" : undefined}
    >
      <div ref={mount} class="col-start-1 row-start-1 min-w-0" />
      <Show when={props.value === ""}>
        <div
          aria-hidden="true"
          class={`pointer-events-none relative col-start-1 row-start-1 px-4 pt-4 pb-2 wrap-break-word text-muted-foreground select-none ${props.truncatePlaceholder ? "truncate" : ""}`}
        >
          {props.placeholder}
        </div>
      </Show>
    </div>
  );
}
