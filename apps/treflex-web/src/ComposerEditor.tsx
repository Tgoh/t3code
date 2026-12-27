// Follows apps/web/src/components/ComposerPromptEditorTiptap.tsx in its plain text mode, and in its
// literal text mode for text with no draft key.
import {
  caretTouchesChip,
  ComposerChipSelectionExtension,
  ComposerContextReferenceNode,
  ComposerMentionNode,
  ComposerModelNode,
  composerSkillMeta,
  ComposerSkillNode,
  spacePastedChips,
  stepCaretOverChip,
} from "@t3tools/client-runtime/composer-editor/chips";
import {
  restoreComposerDraftEditorState,
  saveComposerDraftEditorState,
} from "@t3tools/client-runtime/composer-editor/draft-history";
import {
  blockUnfocusedHistoryInput,
  ComposerImeSelectAll,
  ComposerUndoGroupingExtension,
  installSteadyIdleCaret,
  isCaretOnVisualEdge,
  keydownIdentity,
  markdownSelection,
  restoreReplayedEnter,
  revealCaretInEditor,
  routeComposerEscape,
  selectMarkdownOffset,
} from "@t3tools/client-runtime/composer-editor/editor-view";
import { pastedPathQueryLength } from "@t3tools/client-runtime/composer-editor/mentions";
import {
  serializeEditorDoc,
  serializeSelection,
  skillChipReplacements,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";
import type { ComposerSelectionRange } from "@t3tools/client-runtime/composer-editor/selection";
import {
  caretLineDirection,
  ComposerTextDirectionExtension,
} from "@t3tools/client-runtime/composer-editor/text-direction";
import {
  COMPOSER_UNDO_GROUP_DELAY,
  markAsClipboardEdit,
} from "@t3tools/client-runtime/composer-editor/undo-grouping";
import type { ServerProviderSkill } from "@t3tools/contracts";
import { insert, type JSX } from "@solidjs/web";
import { Editor, Extension, type NodeViewRenderer } from "@tiptap/core";
import { Document } from "@tiptap/extension-document";
import { HardBreak } from "@tiptap/extension-hard-break";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Text } from "@tiptap/extension-text";
import { UndoRedo } from "@tiptap/extensions";
import { splitBlockKeepMarks } from "@tiptap/pm/commands";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Fragment, Slice } from "@tiptap/pm/model";
import { EditorState, Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { createEffect, createRoot, flush, getOwner, runWithOwner, Show } from "solid-js";

import {
  chipParagraphs,
  type IChipLookup,
  type IComposerChip,
  type IDocNode,
  labelThreadLinks,
  modelKey,
} from "./chipDocument";
import { cleanupRef } from "./ui/cleanupRef";

export interface IComposerChips {
  /** What `$name` can name. */
  skills: () => readonly ServerProviderSkill[];
  /** The `modelKey` of each model that `model:` can name. */
  models: () => ReadonlySet<string>;
  threadTitle: (threadId: string, environmentId: string) => string | undefined;
  render: (chip: IComposerChip) => JSX.Element;
}

export interface IComposerEditorHandle {
  readonly element: HTMLElement;
  text(): string;
  selection(): ComposerSelectionRange;
  /** Whether a caret, not a selection, is on the first or last line as drawn, wrapping included. */
  caretOnEdge(edge: "start" | "end"): boolean;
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
  /**
   * Whose undo history this is; null for text kept only while it is shown, such as an answer, which
   * shows no chips.
   */
  draftKey: string | null;
  value: string;
  chips: IComposerChips;
  placeholder: string;
  truncatePlaceholder: boolean;
  /** Takes no focus. */
  disabled: boolean;
  /** Keeps focus, and so a phone's keyboard, but refuses edits. */
  readOnly: boolean;
  held: boolean;
  class: string;
  /**
   * A person's edit or caret move, never one made through the handle or `value`. `atChip` says the
   * caret touches a chip, whose text must not open a menu.
   */
  onChange: (
    text: string,
    selection: ComposerSelectionRange,
    edited: boolean,
    atChip: boolean,
  ) => void;
  /** Returns whether it took the key. */
  onKeyDown: (event: KeyboardEvent) => boolean;
  /** Returns whether it took the paste. */
  onPaste: (event: ClipboardEvent) => boolean;
}

const literalParagraphs = (text: string): IDocNode[] =>
  text.split("\n").map((line) => ({
    type: "paragraph",
    ...(line === "" ? {} : { content: [{ type: "text", text: line }] }),
  }));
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

function insertParagraphs(view: EditorView, paragraphs: IDocNode[], pasted: boolean) {
  const { schema, tr } = view.state;
  // Open ends join the first and last lines to the text around the caret.
  tr.replaceSelection(
    new Slice(Fragment.from(paragraphs.map((json) => schema.nodeFromJSON(json))), 1, 1),
  );
  view.dispatch((pasted ? markAsClipboardEdit(tr, "paste") : tr).scrollIntoView());
}

const DRAG_OR_CLIPBOARD = /^(?:drag|drop|copy|cut|paste)/;

/** Steps the caret over the chip beside it, where the browser's own movement can stop inside. */
function stepOverChip(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
  if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.isComposing)
    return false;
  if (!view.state.selection.empty) return false;
  const back = caretLineDirection(view.state) === "rtl" ? "ArrowRight" : "ArrowLeft";
  return stepCaretOverChip(view, event.key === back ? -1 : 1);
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
  let inEffect = false;
  let appliedKey: string | null | undefined;
  let reported = { text: "", start: 0, end: 0 };
  let lastKeydown = { code: "", shiftKey: false };
  const chipOwner = createRoot(() => getOwner());
  let offered: { skills: readonly ServerProviderSkill[]; models: ReadonlySet<string> } = {
    skills: [],
    models: new Set(),
  };
  const lookup: IChipLookup = {
    Skill: (name) => composerSkillMeta(offered.skills, name),
    IsKnownModel: (instanceId, model) => offered.models.has(modelKey(instanceId, model)),
  };

  const docJson = (text: string) => ({
    type: "doc",
    content: appliedKey === null ? literalParagraphs(text) : chipParagraphs(text, lookup),
  });
  const reconcileChips = (staleOnly: boolean) => {
    if (appliedKey === null) return;
    const found = skillChipReplacements(editor.state.doc, lookup.Skill, lookup.IsKnownModel);
    const replacements = staleOnly ? found.filter(({ node }) => node.isText) : found;
    if (replacements.length === 0) return;
    const tr = editor.state.tr.setMeta("addToHistory", false);
    for (const { from, to, node } of replacements) tr.replaceWith(from, to, node);
    editor.view.dispatch(tr);
  };
  const chipView =
    (chipOf: (attrs: Record<string, unknown>) => IComposerChip): NodeViewRenderer =>
    ({ node }) => {
      const dom = document.createElement("span");
      dom.className =
        "composer-chip relative inline-flex min-w-0 max-w-full select-none items-baseline";
      // Taking focus would move the box from under the finger on a phone, and lose the click.
      const keepFocus = (event: Event) => {
        if (event.target instanceof Element && event.target.closest("button") !== null)
          event.preventDefault();
      };
      dom.addEventListener("pointerdown", keepFocus);
      dom.addEventListener("mousedown", keepFocus);
      const dispose = runWithOwner(chipOwner, () =>
        createRoot((stop) => {
          insert(dom, () => props.chips.render(chipOf(node.attrs)));
          return stop;
        }),
      );
      // Scrolling to the caret measures the chip as soon as it is in the document.
      if (!inEffect) flush();
      return {
        dom,
        stopEvent: (event) =>
          !DRAG_OR_CLIPBOARD.test(event.type) &&
          event.target instanceof Element &&
          event.target.closest("button") !== null,
        ignoreMutation: (mutation) => mutation.type !== "selection",
        destroy: () => dispose?.(),
      };
    };
  const paste = (view: EditorView, pasted: string) => {
    const text = pasted.replace(/\r\n?/g, "\n");
    if (appliedKey === null) return insertParagraphs(view, literalParagraphs(text), true);
    const { $from } = view.state.selection;
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\uFFFC");
    const spaced = spacePastedChips(view, labelThreadLinks(text, props.chips.threadTitle), {
      skillLabelFor: lookup.Skill,
      isKnownModel: lookup.IsKnownModel,
      onNewLine: false,
    });
    const paragraphs = chipParagraphs(spaced, lookup, pastedPathQueryLength(before, spaced));
    insertParagraphs(view, paragraphs, true);
  };

  const report = (): boolean => {
    const { start, end } = markdownSelection(editor);
    const next = { text: docText(editor.state), start, end };
    const edited = next.text !== reported.text;
    const moved = start !== reported.start || end !== reported.end;
    reported = next;
    if (applying || (!edited && !moved)) return false;
    props.onChange(next.text, { start, end }, edited, caretTouchesChip(editor.state));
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
    if (appliedKey != null) saveComposerDraftEditorState(appliedKey, editor.state, "plain");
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
              mode: "plain",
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
      reconcileChips(false);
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

  const focus = () => {
    const { view } = editor;
    const held = view.hasFocus();
    // Never `view.focus()`, even after this: it focuses with preventScroll, and iOS obeys the last
    // focus call, so the page would no longer pan up with the keyboard.
    view.dom.focus();
    if (held || !view.hasFocus()) return;
    const anchor = view.domAtPos(view.state.selection.anchor);
    const head = view.domAtPos(view.state.selection.head);
    document.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
  };

  const mount = cleanupRef((host: HTMLDivElement) => {
    editor = new Editor({
      element: host,
      extensions: [
        Document,
        Text,
        HardBreak,
        // Else a Ctrl+click selects, and outlines, the whole line.
        Paragraph.extend({ selectable: false }),
        ComposerMentionNode.extend({
          addNodeView: () => chipView(({ path }) => ({ Kind: "file", Path: String(path) })),
        }),
        ComposerSkillNode.extend({
          addNodeView: () =>
            chipView(({ skillName, skillLabel, skillDescription }) => ({
              Kind: "skill",
              Name: String(skillName),
              Label: String(skillLabel),
              Description: skillDescription as string | null,
            })),
        }),
        ComposerModelNode.extend({
          addNodeView: () =>
            chipView(({ instanceId, model, source }) => ({
              Kind: "model",
              InstanceId: String(instanceId),
              Model: String(model),
              Source: String(source),
            })),
        }),
        ComposerContextReferenceNode.extend({
          addNodeView: () =>
            chipView(({ contextId, label }) => ({
              Kind: "thread",
              Href: String(contextId),
              Label: String(label),
            })),
        }),
        ComposerChipSelectionExtension,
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
            if (text !== "") paste(view, text);
            return true;
          },
        },
        handleKeyDown: (view, event) => {
          if (event.key !== "Enter") return props.onKeyDown(event) || stepOverChip(view, event);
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
          focus();
          paste(view, text);
          return true;
        },
      },
      onTransaction: ({ transaction }) => {
        // Undo can bring back a chip for a skill or model that is no longer offered.
        if (isHistoryTransaction(transaction)) reconcileChips(true);
        report();
      },
    });
    const { view } = editor;
    const stopIdleCaret = installSteadyIdleCaret(editor);
    props.ref({
      element: view.dom,
      text: () => docText(editor.state),
      selection: () => markdownSelection(editor),
      caretOnEdge: (edge) =>
        isCaretOnVisualEdge(view, docText(editor.state), markdownSelection(editor).start, edge),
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
        if (pasted) paste(view, text);
        else insertParagraphs(view, literalParagraphs(text), false);
      },
    });
    return () => {
      saveHistory();
      stopIdleCaret?.();
      editor.destroy();
    };
  });

  createEffect(
    () => ({
      key: props.draftKey,
      text: props.value,
      skills: props.chips.skills(),
      models: props.chips.models(),
    }),
    ({ key, text, skills, models }) => {
      const offers = skills !== offered.skills || models !== offered.models;
      offered = { skills, models };
      const current = docText(editor.state);
      inEffect = true;
      try {
        if (key !== appliedKey) openDraft(key, text);
        else if (text !== current)
          replace(text, caretAfterRewrite(current, markdownSelection(editor).end, text));
        else if (offers) apply(() => reconcileChips(false));
      } finally {
        inEffect = false;
      }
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
