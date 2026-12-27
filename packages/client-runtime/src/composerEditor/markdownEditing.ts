import { resolveEventKeys, type ShortcutEventLike } from "@t3tools/shared/keybindingMatching";
import {
  type AnyExtension,
  type Editor,
  InputRule,
  type JSONContent,
  type NodeViewRenderer,
  wrappingInputRule,
} from "@tiptap/core";
import { newlineInCode, splitBlockKeepMarks } from "@tiptap/pm/commands";
import {
  Fragment,
  type Node as ProseMirrorNode,
  type NodeType,
  type ResolvedPos,
  Slice,
} from "@tiptap/pm/model";
import { type EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import {
  convertCodeFenceOnEnter,
  exitCodeBlockOnClosingFence,
  exitCodeBlockOnTrailingBlankLines,
  indentCodeBlock,
  indentedNewlineInCodeBlock,
  selectionInOneCodeBlock,
} from "./codeBlock.ts";
import { collapseShownMarkdownSource, ComposerMarkdownSourceExtension } from "./markdownSource.ts";
import { collectComposerPromptInlineTokens, selectionTouchesMentionBoundary } from "./mentions.ts";
import { inlineMarkdownUnitMarks, MARKDOWN_SOURCE_MARK } from "./richText.ts";
import {
  ComposerBlockExtensions,
  ComposerBoldExtension,
  ComposerCodeBlockExtension,
  ComposerCodeExtension,
  ComposerItalicExtension,
  ComposerListExtensions,
  ComposerStrikeExtension,
  ComposerTaskItemExtension,
  ComposerTaskListExtension,
  convertBulletItemToTask,
  flatToMarkdown,
  pmToFlat,
  renumberFollowingItems,
  serializeEditorDoc,
  splitOrLiftListItem,
  surroundSelectionWithMark,
} from "./richTextDoc.ts";
import { markAsClipboardEdit } from "./undoGrouping.ts";

/**
 * The mark chords the rich-text composer binds: Mod+B, Mod+I, Mod+E and Mod+Shift+S, plus
 * Mod+Shift+B and Mod+Shift+I, which Tiptap's uppercase Mod-B and Mod-I bindings also claim.
 */
export function isRichTextFormattingShortcut(event: ShortcutEventLike): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return false;
  const keys = resolveEventKeys(event);
  if (event.shiftKey) return keys.has("s") || keys.has("b") || keys.has("i");
  return keys.has("b") || keys.has("i") || keys.has("e");
}

const SURROUND_CLOSE: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "'": "'",
  '"': '"',
  "“": "”",
  "`": "`",
  "<": ">",
  "«": "»",
  "*": "*",
  _: "_",
};

/** Wait for a character after '- ' so task markers reach their input rule before becoming bullets. */
function listMarkerInputRule(find: RegExp, listType: "bulletList" | "orderedList"): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range, match, chain }) => {
      const marker = match.groups?.marker ?? "-";
      const space = match.groups?.space ?? " ";
      const carried = match.groups?.carried ?? "";
      // Nested lists would serialize flat, so accept only top-level paragraphs.
      const $from = state.doc.resolve(range.from);
      if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null;
      const command = chain()
        .deleteRange(range)
        .wrapInList(
          listType,
          listType === "orderedList" ? { start: Number.parseInt(marker, 10) || 1 } : {},
        )
        .updateAttributes("listItem", { marker, space });
      (carried ? command.insertContent(carried) : command).run();
      return undefined;
    },
  });
}

const bulletToTaskInputRule = new InputRule({
  find: /^\[([ xX])\] $/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from);
    const item = $from.node(-1);
    if ($from.parent.type.name !== "paragraph" || item?.type.name !== "listItem") return null;
    if (!["-", "*", "+"].includes((item.attrs as { marker?: string }).marker ?? "")) return null;
    const checked = (match[1] ?? " ").toLowerCase() === "x";
    chain()
      .command(({ tr }) => {
        convertBulletItemToTask(tr, range.from, range.to, checked);
        return true;
      })
      .run();
    return undefined;
  },
});

function taskInputRule(type: NodeType): InputRule {
  const rule = wrappingInputRule({
    find: /^- \[([ xX])\] $/,
    type,
    getAttributes: (match) => ({ checked: match[1]?.toLowerCase() === "x" }),
  });
  return new InputRule({
    find: rule.find,
    handler: (props) =>
      props.state.doc.resolve(props.range.from).depth === 1 ? rule.handler(props) : null,
  });
}

const blockquoteInputRule = new InputRule({
  find: /^>(\s)$/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from);
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null;
    chain()
      .deleteRange(range)
      .wrapIn("blockquote", { prefix: `>${match[1] ?? " "}` })
      .run();
    return undefined;
  },
});

/** Require a space after *** or ___ to preserve bold typing. Lists and quotes cannot serialize rules. */
const horizontalRuleInputRule = new InputRule({
  find: /^(---|\*\*\*|___)\s?$/,
  handler: ({ state, range, match, chain }) => {
    const source = match[0] ?? "---";
    if (!source.startsWith("---") && !/\s$/.test(source)) return null;
    const $from = state.doc.resolve(range.from);
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null;
    chain()
      .deleteRange(range)
      .setHorizontalRule()
      .command(({ tr }) => {
        const $pos = tr.selection.$from;
        const index = $pos.index(0) - 1;
        if (index < 0) return true;
        const rulePos = $pos.posAtIndex(index, 0);
        const rule = tr.doc.nodeAt(rulePos);
        if (rule?.type.name === "horizontalRule") {
          tr.setNodeMarkup(rulePos, undefined, { ...rule.attrs, source });
        }
        return true;
      })
      .run();
    return undefined;
  },
});

/** Require a space to preserve PR references; lists and quotes cannot serialize headings. */
const headingInputRule = new InputRule({
  find: /^(#{1,6})(\s)$/,
  handler: ({ state, range, match, chain }) => {
    const $from = state.doc.resolve(range.from);
    if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) return null;
    chain()
      .deleteRange(range)
      .setNode("heading", { level: match[1]?.length ?? 1, space: match[2] ?? " " })
      .run();
    return undefined;
  },
});

const BLOCK_INPUT_RULES: Record<string, InputRule[]> = {
  blockquote: [blockquoteInputRule],
  horizontalRule: [horizontalRuleInputRule],
  heading: [headingInputRule],
  bulletList: [
    listMarkerInputRule(/^(?<marker>[*+])(?<space>\s)$/, "bulletList"),
    listMarkerInputRule(/^(?<marker>-)(?<space>[ \t]+)(?<carried>[^\s[])$/, "bulletList"),
  ],
  orderedList: [listMarkerInputRule(/^(?<marker>\d{1,9}[.)])(?<space>\s)$/, "orderedList")],
};

/** Everything that formats Markdown as it is typed. The app draws the code blocks. */
export function composerMarkdownExtensions(views: {
  readonly codeBlock: NodeViewRenderer;
  /** Null for Tiptap's own, which focuses the editor when a checkbox is pressed. */
  readonly taskItem: NodeViewRenderer | null;
  readonly codeBlockHighlight: AnyExtension;
}): AnyExtension[] {
  const { taskItem } = views;
  return [
    ComposerMarkdownSourceExtension,
    ComposerItalicExtension,
    ComposerBoldExtension,
    ComposerStrikeExtension,
    ComposerCodeExtension,
    ComposerCodeBlockExtension.extend({
      addNodeView: () => views.codeBlock,
      // Tiptap's fence rule allows unserializable lists/quotes; use top-level Enter instead.
      addInputRules: () => [],
    }),
    views.codeBlockHighlight,
    ...[...ComposerBlockExtensions, ...ComposerListExtensions].map((extension): AnyExtension => {
      const rules = BLOCK_INPUT_RULES[extension.name];
      return rules === undefined
        ? extension
        : (extension as AnyExtension).extend({ addInputRules: () => rules });
    }),
    ComposerTaskListExtension,
    ComposerTaskItemExtension.extend({
      ...(taskItem === null ? {} : { addNodeView: () => taskItem }),
      addInputRules() {
        return [taskInputRule(this.type), bulletToTaskInputRule];
      },
    }),
  ];
}

function hasAncestor($pos: ResolvedPos, name: string): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.name === name) return true;
  }
  return false;
}

const isInCodeBlock = (state: EditorState): boolean =>
  state.selection.$from.parent.type.spec.code === true;

/** Pasted links and completion triggers stay literal in code, including inline code shown as its Markdown source. */
export function isInCode(state: EditorState): boolean {
  if (isInCodeBlock(state)) return true;
  const {
    selection: { $from },
    schema,
  } = state;
  if (schema.marks.code?.isInSet($from.marks())) return true;
  const sourceType = schema.marks[MARKDOWN_SOURCE_MARK];
  if (!sourceType) return false;
  const regions: { from: number; to: number }[] = [];
  $from.parent.forEach((child, offset) => {
    if (!sourceType.isInSet(child.marks)) return;
    const last = regions.at(-1);
    if (last?.to === offset) last.to += child.nodeSize;
    else regions.push({ from: offset, to: offset + child.nodeSize });
  });
  const caret = $from.parentOffset;
  const region = regions.find(({ from, to }) => from <= caret && caret <= to);
  if (!region) return false;
  // Shown source keeps its delimiters as text, so parse it to see whether the caret sits in a code span.
  const units = inlineMarkdownUnitMarks(
    $from.parent.textBetween(region.from, region.to, undefined, "\uFFFC"),
  );
  const at = caret - region.from;
  return Boolean(units[at - 1]?.includes("code") || units[at]?.includes("code"));
}

/** Pastes where Markdown is not parsed, and says whether it did: in a fence, or a line into shown source. */
export function pasteVerbatim(view: EditorView, text: string, carriesContext: boolean): boolean {
  const { selection, schema } = view.state;
  // Paste verbatim inside fences; markdown parsing would split blocks and create unsupported chips.
  const verbatim =
    isInCodeBlock(view.state) ||
    // Shown Markdown source is parsed when the caret leaves, so paste one line into it as text.
    (schema.marks[MARKDOWN_SOURCE_MARK]?.isInSet(selection.$from.marks()) !== undefined &&
      !carriesContext &&
      !text.includes("\n") &&
      collectComposerPromptInlineTokens(`${text}\n`).length === 0);
  if (!verbatim) return false;
  view.dispatch(
    markAsClipboardEdit(
      view.state.tr.insertText(text, selection.from, selection.to),
      "paste",
    ).scrollIntoView(),
  );
  return true;
}

/**
 * Inserts pasted Markdown at the selection. `build` parses it, without block syntax where a block
 * would not serialize. `newLineAt` inserts on a fresh line created at that block boundary, in the
 * same undo step.
 */
export function pasteMarkdown(
  editor: Editor,
  build: (options: { blocks: boolean }) => JSONContent[],
  newLineAt?: number,
): void {
  const { state } = editor;
  const onNewLine = newLineAt !== undefined;
  const $paste = onNewLine ? state.doc.resolve(newLineAt) : state.selection.$from;
  const nested = ["listItem", "taskItem", "blockquote"].some((name) => hasAncestor($paste, name));
  const pastedList =
    !onNewLine &&
    $paste.parentOffset === 0 &&
    $paste.depth >= 3 &&
    ["listItem", "taskItem"].includes($paste.node(-1).type.name)
      ? listToPaste(build({ blocks: true }), $paste.node(-2), $paste.node(-1))
      : undefined;
  const blocks = build({ blocks: !nested });
  const [only] = blocks;
  const content = blocks.length === 1 && only?.type === "paragraph" ? (only.content ?? []) : blocks;
  if (content.length === 0) return;
  editor
    .chain()
    .command(({ tr }) => {
      markAsClipboardEdit(tr, "paste");
      if (onNewLine) {
        tr.insert(newLineAt, tr.doc.type.schema.nodes.paragraph!.create());
        tr.setSelection(TextSelection.create(tr.doc, newLineAt + 1));
      }
      return true;
    })
    // Pasted chips and lines would split shown Markdown, so parse it first.
    .command(collapseShownMarkdownSource)
    .command(({ tr, commands }) => {
      if (pastedList) {
        // Open edges join the first item to the caret's item and the last to the rest of it.
        const $at = tr.selection.$from;
        const listPos = $at.before(-2);
        const list = tr.doc.type.schema.nodeFromJSON(pastedList);
        tr.replaceSelection(Slice.maxOpen(Fragment.from(list)));
        if (list.type.name === "orderedList") {
          // Number pasted items too: a wider marker (`10.`) moves their nested items.
          const marker = String($at.node(-1).attrs.marker);
          renumberFollowingItems(tr, listPos, $at.index(-2), marker);
        }
        return true;
      }
      const nodes = content.map((json) => tr.doc.type.schema.nodeFromJSON(json));
      if (nodes.length < 2 || !nodes.every((node) => node.isBlock)) {
        return commands.insertContent(content);
      }
      // Open paragraph edges join the caret's line and the text after it, as typed lines do.
      const open = (node: ProseMirrorNode) => (node.type.name === "paragraph" ? 1 : 0);
      tr.replaceSelection(new Slice(Fragment.from(nodes), open(nodes[0]!), open(nodes.at(-1)!)));
      return true;
    })
    .command(({ tr }) => {
      // Move after a pasted rule so the next keystroke cannot replace it; add a trailing line
      // if needed.
      const { selection } = tr;
      if (!(selection instanceof NodeSelection) || !selection.node.isBlock) return true;
      if (!tr.doc.resolve(selection.to).nodeAfter?.isTextblock) {
        tr.insert(selection.to, tr.doc.type.schema.nodes.paragraph!.create());
      }
      tr.setSelection(TextSelection.create(tr.doc, selection.to + 1));
      return true;
    })
    .run();
}

/**
 * Several lines pasted at the start of a list item continue its list: a pasted list of the same
 * kind gives its items, and plain lines become one item each. Single lines stay inline edits.
 */
function listToPaste(
  blocks: JSONContent[],
  list: ProseMirrorNode,
  item: ProseMirrorNode,
): JSONContent | undefined {
  const lineItem = (paragraph: JSONContent, index: number): JSONContent => ({
    type: item.type.name,
    attrs:
      index > 0 && item.type.name === "taskItem" ? { ...item.attrs, checked: false } : item.attrs,
    content: [paragraph],
  });
  const [first, ...lines] = blocks;
  let pasted: JSONContent | undefined;
  // Final newlines parse as empty lines after the list; each becomes an item, as after plain lines.
  if (
    first?.type === list.type.name &&
    lines.every((line) => line.type === "paragraph" && !line.content?.length)
  ) {
    const items = indentListItems(first, String(item.attrs.indent ?? "")).content ?? [];
    pasted = { ...first, content: [...items, ...lines.map((line, i) => lineItem(line, i + 1))] };
  } else if (blocks.every((block) => block.type === "paragraph")) {
    pasted = { type: list.type.name, content: blocks.map(lineItem) };
  }
  if (!pasted?.content || pasted.content.length < 2) return undefined;
  if (list.type.name !== "orderedList") return pasted;
  // The first item joins the caret's item; the paste numbers the rest and moves their nested items.
  const [head, ...rest] = pasted.content;
  return {
    ...pasted,
    content: [{ ...head, attrs: { ...head?.attrs, marker: item.attrs.marker } }, ...rest],
  };
}

/** Item indents are absolute source whitespace, so items pasted into a nested list take its indent. */
function indentListItems(node: JSONContent, indent: string): JSONContent {
  if (!indent) return node;
  const isItem = node.type === "listItem" || node.type === "taskItem";
  return {
    ...node,
    ...(isItem ? { attrs: { ...node.attrs, indent: `${indent}${node.attrs?.indent ?? ""}` } } : {}),
    ...(node.content
      ? { content: node.content.map((child) => indentListItems(child, indent)) }
      : {}),
  };
}

/**
 * Where text dropped at `pos` goes: into a line, or onto a new line between blocks. Null leaves the
 * drop to ProseMirror, which adds an item between list items.
 */
export function textDropTarget(
  state: EditorState,
  pos: number,
): { readonly pos: number; readonly newLine: boolean } | null {
  const $target = state.doc.resolve(pos);
  if ($target.parent.inlineContent) return { pos, newLine: false };
  // Between blocks, fill an adjacent empty paragraph (the padding of an empty composer) or start
  // a new line at the drop point; a nearby selection would replace or join a block.
  const isEmptyParagraph = (node: ProseMirrorNode | null) =>
    node?.type.name === "paragraph" && node.content.size === 0;
  if (isEmptyParagraph($target.nodeAfter)) return { pos: pos + 1, newLine: false };
  if (isEmptyParagraph($target.nodeBefore)) return { pos: pos - 1, newLine: false };
  const index = $target.index();
  const paragraph = state.schema.nodes.paragraph!;
  return $target.parent.canReplaceWith(index, index, paragraph) ? { pos, newLine: true } : null;
}

/** Tab and Enter in a code block, and Enter after an opening fence. Undefined leaves the key alone. */
export function handleCodeBlockKey(view: EditorView, event: KeyboardEvent): boolean | undefined {
  if (event.metaKey || event.ctrlKey) return undefined;
  const take = () => {
    event.preventDefault();
    event.stopPropagation();
  };
  const inCodeBlock = selectionInOneCodeBlock(view.state);
  if (event.key === "Tab" && inCodeBlock) {
    take();
    return indentCodeBlock(view.state, event.shiftKey ? "out" : "in", (tr) => view.dispatch(tr));
  }
  if (event.key !== "Enter" || event.isComposing) return undefined;
  if (inCodeBlock) {
    take();
    const dispatch = (tr: typeof view.state.tr) => view.dispatch(tr.scrollIntoView());
    return (
      exitCodeBlockOnClosingFence(view.state, dispatch) ||
      exitCodeBlockOnTrailingBlankLines(view) ||
      indentedNewlineInCodeBlock(view.state, dispatch) ||
      newlineInCode(view.state, dispatch)
    );
  }
  if (!convertCodeFenceOnEnter(view.state, (tr) => view.dispatch(tr))) return undefined;
  take();
  return true;
}

export const isInListItem = (editor: Editor): boolean =>
  editor.isActive("taskItem") || editor.isActive("listItem");

/** Enter: the next list item, out of an empty quote line, or a new line. */
export function splitMarkdownLine(editor: Editor): boolean {
  if (isInListItem(editor) && splitOrLiftListItem(editor, collapseShownMarkdownSource)) return true;
  const { $from } = editor.state.selection;
  if (
    hasAncestor($from, "blockquote") &&
    $from.parent.content.size === 0 &&
    editor.commands.lift("blockquote")
  ) {
    return true;
  }
  // Parse shown Markdown first, or the split leaves each half with one delimiter.
  return editor
    .chain()
    .command(collapseShownMarkdownSource)
    .command(({ state, dispatch }) => splitBlockKeepMarks(state, dispatch))
    .scrollIntoView()
    .run();
}

/** Typing an opening bracket, quote or delimiter over selected text wraps it. */
export function surroundSelection(
  view: EditorView,
  from: number,
  to: number,
  text: string,
): boolean {
  if (view.composing || text.length !== 1) return false;
  const closer = SURROUND_CLOSE[text];
  const { selection } = view.state;
  // Compose preedit updates replace a range even without a user selection.
  if (
    !closer ||
    !(selection instanceof TextSelection) ||
    selection.empty ||
    selection.from !== from ||
    selection.to !== to
  ) {
    return false;
  }
  // Do not wrap chips, atoms, or styled text; default replacement preserves marks.
  // Shown Markdown source is plain text, so typed delimiters wrap it.
  let touchesSpecial = false;
  view.state.doc.nodesBetween(from, to, (node) => {
    if (
      (node.isAtom && node.isInline && !node.isText) ||
      (node.isText && node.marks.some((mark) => mark.type.name !== MARKDOWN_SOURCE_MARK))
    ) {
      touchesSpecial = true;
      return false;
    }
    return true;
  });
  if (touchesSpecial) return false;
  if (!selectionInOneCodeBlock(view.state)) {
    const map = serializeEditorDoc(view.state.doc);
    const startMd = flatToMarkdown(map, pmToFlat(map, from));
    const endMd = flatToMarkdown(map, pmToFlat(map, to));
    if (selectionTouchesMentionBoundary(map.value, startMd, endMd)) return false;
  }
  const markTr = surroundSelectionWithMark(view.state, from, to, text);
  if (markTr) {
    view.dispatch(markTr);
    return true;
  }
  const tr = view.state.tr.insertText(closer, to).insertText(text, from);
  tr.setSelection(TextSelection.create(tr.doc, from + text.length, to + text.length));
  view.dispatch(tr);
  return true;
}
