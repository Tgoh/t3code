// Follows apps/web/src/components/ComposerPromptEditorTiptap.tsx: its rich text mode with
// `markdown`, else its plain text mode, and its literal text mode for text with no draft key.
import {
  caretTouchesChip,
  ComposerChipSelectionExtension,
  ComposerContextReferenceNode,
  ComposerMentionNode,
  ComposerModelNode,
  ComposerSecretNode,
  composerSkillMeta,
  ComposerSkillNode,
  spacePastedChips,
  stepCaretOverChip,
} from "@t3tools/client-runtime/composer-editor/chips";
import { composerCodeBlockHighlight } from "@t3tools/client-runtime/composer-editor/code-block-highlight";
import {
  languageOfInfoString,
  withInfoStringLanguage,
} from "@t3tools/client-runtime/composer-editor/code-languages";
import {
  restoreComposerDraftEditorState,
  saveComposerDraftEditorState,
} from "@t3tools/client-runtime/composer-editor/draft-history";
import {
  blockUnfocusedHistoryInput,
  ComposerImeSelectAll,
  composerImeSelectAllKey,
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
import {
  type ComposerListEdit,
  listContinuationForEnter,
  listIndentForTab,
  listOutdentForTab,
} from "@t3tools/client-runtime/composer-editor/list-continuation";
import {
  composerMarkdownExtensions,
  handleCodeBlockKey,
  isInCode,
  isInListItem,
  isRichTextFormattingShortcut,
  pasteMarkdown,
  pasteVerbatim,
  splitMarkdownLine,
  surroundSelection,
  textDropTarget,
} from "@t3tools/client-runtime/composer-editor/markdown-editing";
import { pastedPathQueryLength } from "@t3tools/client-runtime/composer-editor/mentions";
import {
  serializeEditorDoc,
  serializeSelection,
  skillChipReplacements,
  stepCaretAcrossStyledEdge,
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
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextClipboardHtml,
} from "@t3tools/shared/composerContextClipboard";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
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
import {
  createEffect,
  createRoot,
  createSignal,
  flush,
  getOwner,
  omit,
  onSettled,
  runWithOwner,
  Show,
  untrack,
} from "solid-js";

import {
  chipBlocks,
  type IChipLookup,
  type IComposerChip,
  type IDocNode,
  labelThreadLinks,
  modelKey,
} from "./chipDocument";
import { codeTokens } from "./codeHighlight";
import type { ICodeTheme } from "./codeThemes";
import {
  CodeLanguagePicker,
  COMPOSER_CODE_BLOCK,
  COMPOSER_CODE_BLOCK_CODE,
  COMPOSER_CODE_BLOCK_HEADER,
  COMPOSER_CODE_BLOCK_PRE,
} from "./ComposerCodeBlock";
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
  /** Formats Markdown as it is typed. The text stays Markdown. */
  markdown: boolean;
  codeTheme: ICodeTheme;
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
   * A person's edit or caret move, never one made through the handle or `value`. `literal` says the
   * caret touches a chip or is in code, whose text must not open a menu.
   */
  onChange: (
    text: string,
    selection: ComposerSelectionRange,
    edited: boolean,
    literal: boolean,
  ) => void;
  /** Returns whether it took the key. */
  onKeyDown: (event: KeyboardEvent) => boolean;
  /** Whether the app has a shortcut on the key, which then wins over formatting. */
  isShortcut: (event: KeyboardEvent) => boolean;
  /** Returns whether it took the paste, or the text to put in instead. */
  onPaste: (event: ClipboardEvent) => boolean | string;
  /** What copied text carries besides itself, as `copiedContext` gives it. */
  copiedContext: (text: string) => string | null;
}

const literalParagraphs = (text: string): IDocNode[] =>
  text.split("\n").map((line) => ({
    type: "paragraph",
    ...(line === "" ? {} : { content: [{ type: "text", text: line }] }),
  }));
const docText = (state: EditorState) => serializeEditorDoc(state.doc).value;
const isLiteral = (state: EditorState) => caretTouchesChip(state) || isInCode(state);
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

const isPlainArrow = (event: KeyboardEvent) =>
  event.key.startsWith("Arrow") &&
  !(event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.isComposing);

const isBackArrow = (view: EditorView, event: KeyboardEvent) =>
  event.key === "ArrowUp" ||
  event.key === (caretLineDirection(view.state) === "rtl" ? "ArrowRight" : "ArrowLeft");

/** Steps the caret over the chip beside it, where the browser's own movement can stop inside. */
function stepOverChip(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
  if (!isPlainArrow(event) || !view.state.selection.empty) return false;
  return stepCaretOverChip(view, isBackArrow(view, event) ? -1 : 1);
}

/** Steps between the two caret stops at the edge of formatted text, inside it and outside. */
function stepOverStyledEdge(view: EditorView, event: KeyboardEvent): boolean {
  const { doc, selection } = view.state;
  if (!isPlainArrow(event) || !selection.empty) return false;
  const direction = isBackArrow(view, event) ? -1 : 1;
  if (event.key === "ArrowUp" && selection.from !== TextSelection.atStart(doc).from) return false;
  if (event.key === "ArrowDown" && selection.from !== TextSelection.atEnd(doc).to) return false;
  const step = stepCaretAcrossStyledEdge(view.state, direction);
  if (step === null) return false;
  view.dispatch(step);
  return true;
}

const isSyntaxOrOutside = (contentDOM: HTMLElement, mutation: { type: string; target: Node }) =>
  mutation.type !== "selection" && !contentDOM.contains(mutation.target);

/** A task's checkbox. Tiptap's own calls `view.focus()` when it is pressed; see `focus` below. */
const taskItemView: NodeViewRenderer = ({ node: first, getPos, editor }) => {
  let node = first;
  const dom = document.createElement("li");
  const label = document.createElement("label");
  const checkbox = document.createElement("input");
  const contentDOM = document.createElement("div");
  label.contentEditable = "false";
  checkbox.type = "checkbox";
  label.append(checkbox);
  dom.append(label, contentDOM);
  const show = () => {
    const checked = node.attrs.checked === true;
    dom.dataset.checked = String(checked);
    checkbox.checked = checked;
    checkbox.setAttribute("aria-label", `Task: ${node.firstChild?.textContent ?? ""}`);
  };
  show();
  // Else pressing it would take focus from the text, and a phone's keyboard with it.
  label.addEventListener("mousedown", (event) => event.preventDefault());
  checkbox.addEventListener("change", () => {
    const pos = getPos();
    if (editor.isEditable && pos !== undefined)
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "checked", checkbox.checked));
    show();
  });
  return {
    dom,
    contentDOM,
    stopEvent: (event) => event.target instanceof Node && label.contains(event.target),
    ignoreMutation: (mutation) => isSyntaxOrOutside(contentDOM, mutation),
    update: (next) => {
      if (next.type !== node.type) return false;
      node = next;
      show();
      return true;
    },
  };
};

const leavesTextAsTyped = ({ spec }: Plugin) =>
  !("isInputRules" in spec) &&
  (spec.appendTransaction === undefined || spec.key === composerImeSelectAllKey);

function copySelection(
  view: EditorView,
  event: ClipboardEvent,
  cut: boolean,
  contextOf: IComposerEditorProps["copiedContext"],
): boolean {
  const { from, to, empty } = view.state.selection;
  if (event.clipboardData === null || empty) return false;
  event.preventDefault();
  const text = serializeSelection(view.state.doc, from, to);
  event.clipboardData.setData("text/plain", text);
  const context = contextOf(text);
  if (context !== null) {
    event.clipboardData.setData(COMPOSER_CONTEXT_CLIPBOARD_MIME, context);
    event.clipboardData.setData("text/html", encodeComposerContextClipboardHtml(text, context));
  }
  if (cut) view.dispatch(markAsClipboardEdit(view.state.tr.deleteSelection(), "cut"));
  return true;
}

export function ComposerEditor(props: IComposerEditorProps) {
  const rest = omit(props, "markdown");
  let resume: number | null = null;
  return (
    <Show when={props.markdown ? "markdown" : "plain"} keyed>
      {(mode) => (
        <EditorSurface
          {...rest}
          markdown={mode === "markdown"}
          resumeAt={() => {
            const caret = resume;
            resume = null;
            return caret;
          }}
          onLeave={(caret) => {
            resume = caret;
          }}
        />
      )}
    </Show>
  );
}

function EditorSurface(
  props: IComposerEditorProps & {
    /** Where the caret was in the editor this one replaces, if that had focus. */
    resumeAt: () => number | null;
    onLeave: (caret: number | null) => void;
  },
) {
  // An editor's schema can't change, so changing the setting makes another one.
  const markdown = untrack(() => props.markdown);
  let recolor: (() => void) | undefined;
  const historyMode = markdown ? "rich" : "plain";
  let editor!: Editor;
  let everyPlugin: readonly Plugin[] = [];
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

  /** An answer is sent as typed, so it shares the editor but not the formatting. */
  const formats = () => markdown && appliedKey !== null;
  const docJson = (text: string) => {
    if (appliedKey === null) return { type: "doc", content: literalParagraphs(text) };
    const content = chipBlocks(text, lookup, { markdown });
    if (content.at(-1)?.type === "horizontalRule") content.push({ type: "paragraph" });
    return { type: "doc", content };
  };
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
  const codeBlockView: NodeViewRenderer = ({ node, getPos }) => {
    const dom = document.createElement("div");
    const header = document.createElement("div");
    const pre = document.createElement("pre");
    const contentDOM = document.createElement("code");
    dom.className = COMPOSER_CODE_BLOCK;
    dom.dir = "ltr";
    header.className = COMPOSER_CODE_BLOCK_HEADER;
    header.contentEditable = "false";
    pre.className = COMPOSER_CODE_BLOCK_PRE;
    contentDOM.className = COMPOSER_CODE_BLOCK_CODE;
    pre.append(contentDOM);
    dom.append(header, pre);
    const [info, setInfo] = createSignal(String(node.attrs.language ?? ""));
    const choose = (language: string) => {
      const pos = getPos();
      const block = pos === undefined ? null : editor.state.doc.nodeAt(pos);
      if (pos === undefined || block === null) return;
      const next = withInfoStringLanguage(String(block.attrs.language ?? ""), language);
      const tr = editor.state.tr.setNodeAttribute(pos, "language", next);
      editor.view.dispatch(
        tr.setSelection(TextSelection.create(tr.doc, pos + 1 + block.content.size)),
      );
      focus();
    };
    const dispose = runWithOwner(chipOwner, () =>
      createRoot((stop) => {
        insert(header, () => (
          <CodeLanguagePicker
            language={languageOfInfoString(info())}
            disabled={props.disabled || props.readOnly}
            onChange={choose}
          />
        ));
        return stop;
      }),
    );
    if (!inEffect) flush();
    return {
      dom,
      contentDOM,
      stopEvent: (event) => event.target instanceof Node && header.contains(event.target),
      ignoreMutation: (mutation) => isSyntaxOrOutside(contentDOM, mutation),
      update: (next) => {
        if (next.type !== node.type) return false;
        setInfo(String(next.attrs.language ?? ""));
        return true;
      },
      destroy: () => dispose?.(),
    };
  };
  const paste = (view: EditorView, pasted: string, newLineAt?: number) => {
    const text = pasted.replace(/\r\n?/g, "\n");
    if (appliedKey === null) return insertParagraphs(view, literalParagraphs(text), true);
    const onNewLine = newLineAt !== undefined;
    if (!onNewLine && pasteVerbatim(view, text, false)) return;
    const { $from } = view.state.selection;
    const before = onNewLine
      ? ""
      : $from.parent.textBetween(0, $from.parentOffset, undefined, "\uFFFC");
    const linked = isInCode(view.state) ? text : labelThreadLinks(text, props.chips.threadTitle);
    const spaced = spacePastedChips(view, linked, {
      skillLabelFor: lookup.Skill,
      isKnownModel: lookup.IsKnownModel,
      onNewLine,
    });
    const literalLength = pastedPathQueryLength(before, spaced);
    if (!markdown)
      return insertParagraphs(view, chipBlocks(spaced, lookup, { literalLength }), true);
    pasteMarkdown(
      editor,
      ({ blocks }) => chipBlocks(spaced, lookup, { markdown, blocks, literalLength }),
      newLineAt,
    );
    revealCaretInEditor(editor);
  };
  /** Enter, Tab and Shift+Tab in list lines the editor doesn't hold as a list. */
  const editList = (event: KeyboardEvent): boolean => {
    if (event.isComposing) return false;
    const text = docText(editor.state);
    const { start, end } = markdownSelection(editor);
    let edit: ComposerListEdit | null = null;
    if (event.key === "Enter") {
      if (start === end && !isInListItem(editor)) edit = listContinuationForEnter(text, start);
    } else if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey)
      edit = (event.shiftKey ? listOutdentForTab : listIndentForTab)(text, start, end);
    if (edit === null) return false;
    const next = text.slice(0, edit.start) + edit.replacement + text.slice(edit.end);
    const { cursorAfter } = edit;
    replace(next, cursorAfter);
    props.onChange(next, { start: cursorAfter, end: cursorAfter }, true, isLiteral(editor.state));
    return true;
  };

  const report = (): boolean => {
    const { start, end } = markdownSelection(editor);
    const next = { text: docText(editor.state), start, end };
    const edited = next.text !== reported.text;
    const moved = start !== reported.start || end !== reported.end;
    reported = next;
    if (applying || (!edited && !moved)) return false;
    props.onChange(next.text, { start, end }, edited, isLiteral(editor.state));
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
    if (appliedKey != null) saveComposerDraftEditorState(appliedKey, editor.state, historyMode);
  };
  const openDraft = (key: string | null, text: string) =>
    apply(() => {
      saveHistory();
      appliedKey = key;
      const { schema, view } = editor;
      const plugins =
        markdown && key === null ? everyPlugin.filter(leavesTextAsTyped) : everyPlugin;
      const restored =
        key === null
          ? null
          : restoreComposerDraftEditorState({
              draftKey: key,
              mode: historyMode,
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
    class: `composer-tiptap block max-h-52 min-h-[round(up,4.3125rem,1px)] w-full overflow-y-auto px-4 pt-4 pb-2 whitespace-pre-wrap wrap-break-word outline-none data-idle-caret:[caret-animation:manual]`,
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
        ComposerSecretNode.extend({
          addNodeView: () => chipView(({ name }) => ({ Kind: "secret", Name: String(name) })),
        }),
        ComposerContextReferenceNode.extend({
          addNodeView: () =>
            chipView(({ kind, contextId, label }) =>
              parseThreadLinkHref(String(contextId)) === null
                ? {
                    Kind: "context",
                    Of: String(kind),
                    Id: String(contextId),
                    Label: String(label),
                  }
                : { Kind: "thread", Href: String(contextId), Label: String(label) },
            ),
        }),
        ComposerChipSelectionExtension,
        UndoRedo.configure({ newGroupDelay: COMPOSER_UNDO_GROUP_DELAY }),
        ComposerUndoGroupingExtension,
        ComposerTextDirectionExtension,
        ComposerImeSelectAll,
        ReadOnly,
        ...(markdown
          ? composerMarkdownExtensions({
              codeBlock: codeBlockView,
              taskItem: taskItemView,
              codeBlockHighlight: composerCodeBlockHighlight({
                resolveTheme: () => untrack(() => props.codeTheme),
                tokenize: codeTokens,
                subscribeToTheme: (onChange) => {
                  recolor = onChange;
                  return () => {
                    recolor = undefined;
                  };
                },
              }),
            })
          : []),
      ],
      enablePasteRules: false,
      enableInputRules: markdown,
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
            if (routeComposerEscape(view, event)) return true;
            if (!markdown || !isRichTextFormattingShortcut(event)) return false;
            if (props.isShortcut(event)) return true;
            if (formats()) return false;
            event.preventDefault();
            return true;
          },
          copy: (view, event) => copySelection(view, event, false, props.copiedContext),
          cut: (view, event) => copySelection(view, event, true, props.copiedContext),
          paste: (view, event) => {
            if (event.clipboardData === null) return false;
            event.preventDefault();
            const taken = props.onPaste(event);
            if (taken === true) return true;
            const text = taken === false ? readPlainText(event.clipboardData) : taken;
            if (text !== "") paste(view, text);
            return true;
          },
        },
        handleKeyDown: (view, event) => {
          const rich = formats();
          if (rich && stepOverStyledEdge(view, event)) return true;
          if (event.key === "Enter" && (event.isComposing || event.keyCode === 229)) return true;
          const inCodeBlock = rich ? handleCodeBlockKey(view, event) : undefined;
          if (inCodeBlock !== undefined) return inCodeBlock;
          if (event.key === "Enter") restoreReplayedEnter(view, event, lastKeydown);
          if (props.onKeyDown(event) || (rich && editList(event))) return true;
          if (event.key !== "Enter") return stepOverChip(view, event);
          if (rich) return splitMarkdownLine(editor);
          return splitBlockKeepMarks(view.state, (tr) => view.dispatch(tr.scrollIntoView()));
        },
        handleTextInput: (view, from, to, text) =>
          formats() && surroundSelection(view, from, to, text),
        handleDrop: (view, event, _slice, moved) => {
          const data = event.dataTransfer;
          // Files go to the thread's drop target; a drag within the text keeps ProseMirror's move.
          if (moved || view.dragging || data === null || data.files.length > 0) return false;
          const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
          const text = readPlainText(data);
          if (target === null || text === "") return false;
          const drop = formats()
            ? textDropTarget(view.state, target.pos)
            : { pos: target.pos, newLine: false };
          if (drop === null) return false;
          if (!drop.newLine) {
            const at = TextSelection.near(view.state.doc.resolve(drop.pos));
            view.dispatch(view.state.tr.setSelection(at));
          }
          focus();
          paste(view, text, drop.newLine ? drop.pos : undefined);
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
    everyPlugin = editor.state.plugins;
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
        else if (text.includes("\n")) insertParagraphs(view, literalParagraphs(text), false);
        else view.dispatch(view.state.tr.insertText(text).scrollIntoView());
      },
    });
    return () => {
      props.onLeave(view.hasFocus() ? markdownSelection(editor).end : null);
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
  // An effect's first run comes before the editor is in the document, where it can't take focus.
  onSettled(() => {
    const caret = props.resumeAt();
    if (caret === null) return;
    replace(docText(editor.state), caret);
    focus();
  });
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
  createEffect(
    () => props.codeTheme,
    () => recolor?.(),
    { defer: true },
  );

  return (
    <div
      class={`composer-prompt grid grid-cols-[minmax(0,1fr)] font-(family-name:--font-composer,var(--font-sans)) text-(length:--font-size-prompt,0.875rem) leading-relaxed transition-opacity duration-150 data-held:opacity-65 ${props.class}`}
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
