import type { ServerProviderSkill } from "@t3tools/contracts";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { Extension, Node } from "@tiptap/core";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import { isProviderSkillUserInvocable } from "../providerSkills.ts";
import { collectComposerPromptInlineTokens } from "./mentions.ts";
import {
  flatToMarkdown,
  type IsKnownModel,
  pmToFlat,
  serializeEditorDoc,
  type SkillMeta,
} from "./richTextDoc.ts";
import { markAsCompositionReplace } from "./undoGrouping.ts";

export const ComposerMentionNode = Node.create({
  name: "composer-mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      path: { default: "" },
      source: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-composer-mention]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-composer-mention": "", ...HTMLAttributes }];
  },
});

export const ComposerSkillNode = Node.create({
  name: "composer-skill",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      skillName: { default: "" },
      skillLabel: { default: "" },
      skillDescription: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-composer-skill]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-composer-skill": "", ...HTMLAttributes }];
  },
});

/** `model:<instance>/<model>` from the `@` menu; `source` is the exact prompt text. */
export const ComposerModelNode = Node.create({
  name: "composer-model",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      instanceId: { default: "" },
      model: { default: "" },
      source: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-composer-model]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-composer-model": "", ...HTMLAttributes }];
  },
});

export const ComposerSecretNode = Node.create({
  name: "composer-secret",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { name: { default: "" }, source: { default: "" } };
  },
  renderHTML({ node }) {
    return ["span", {}, node.attrs.source];
  },
});

export const ComposerContextReferenceNode = Node.create({
  name: "composer-context-reference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      kind: { default: "" },
      contextId: { default: "" },
      label: { default: "" },
      source: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-composer-context-reference]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-composer-context-reference": "", ...HTMLAttributes }];
  },
});

/** Chip presentation for `$name`, or null when the provider does not offer it to users. */
export function composerSkillMeta(
  skills: ReadonlyArray<ServerProviderSkill>,
  name: string,
): SkillMeta | null {
  const skill = skills.find(
    (candidate) => candidate.name === name && isProviderSkillUserInvocable(candidate),
  );
  if (!skill) return null;
  const shortDescription = skill.shortDescription?.trim();
  return {
    label: formatProviderSkillDisplayName(skill),
    description: shortDescription || skill.description?.trim() || null,
  };
}

const ChipSelectionPluginKey = new PluginKey<DecorationSet>("composer-chip-range-selection");

/** Highlights chips inside a text selection; their node views draw no native highlight. */
export const ComposerChipSelectionExtension = Extension.create({
  name: "composer-chip-range-selection",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: ChipSelectionPluginKey,
        state: {
          init: (_, state) => chipSelectionDecorations(state),
          apply: (tr, old, _, state) =>
            tr.docChanged || tr.selectionSet ? chipSelectionDecorations(state) : old,
        },
        props: {
          decorations: (state) => ChipSelectionPluginKey.getState(state),
          handleDOMEvents: {
            // Chrome's IME skips deleting a range bounded by a user-select: none chip.
            compositionstart: (view) => {
              if (ChipSelectionPluginKey.getState(view.state)?.find().length) {
                view.dispatch(markAsCompositionReplace(view.state.tr.deleteSelection()));
              }
              return false;
            },
          },
        },
      }),
    ];
  },
});

function chipSelectionDecorations({ doc, selection }: EditorState): DecorationSet {
  if (selection.empty) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (!node.type.name.startsWith("composer-")) return true;
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, { class: "composer-chip-range-selected" }),
    );
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/** Moves an empty selection across the chip beside it, where native movement can stop inside. */
export function stepCaretOverChip(view: EditorView, direction: 1 | -1): boolean {
  const { $from } = view.state.selection;
  const adjacent = direction === -1 ? $from.nodeBefore : $from.nodeAfter;
  if (!adjacent?.type.name.startsWith("composer-")) return false;
  view.dispatch(
    view.state.tr
      .setSelection(TextSelection.create(view.state.doc, $from.pos + direction * adjacent.nodeSize))
      .scrollIntoView(),
  );
  return true;
}

/** Whether the caret touches a chip, whose source text must not open a suggestion menu. */
export function caretTouchesChip({ selection: { $from } }: EditorState): boolean {
  return [$from.nodeBefore, $from.nodeAfter].some(
    (node) => node?.isInline && node.isAtom && !node.isText && node.type.name !== "hardBreak",
  );
}

/** Puts a space after a chip that ends pasted text, and before one that would touch a word. */
export function spacePastedChips(
  view: EditorView,
  text: string,
  options: {
    readonly skillLabelFor: (name: string) => SkillMeta | null;
    readonly isKnownModel: IsKnownModel;
    readonly onNewLine: boolean;
  },
): string {
  const tokens = collectComposerPromptInlineTokens(`${text}\n`);
  const isChip = (token: (typeof tokens)[number] | undefined) =>
    token?.type === "secret" ||
    token?.type === "mention" ||
    (token?.type === "skill" && options.skillLabelFor(token.value) !== null) ||
    (token?.type === "model" && options.isKnownModel(token.instanceId, token.model));
  let spaced = text;
  const lastToken = tokens.at(-1);
  if (isChip(lastToken) && lastToken?.end === text.length) spaced += " ";
  if (!options.onNewLine && isChip(tokens[0]) && tokens[0]?.start === 0) {
    const map = serializeEditorDoc(view.state.doc);
    const offset = flatToMarkdown(map, pmToFlat(map, view.state.selection.from));
    if (offset > 0 && !/\s/.test(map.value[offset - 1]!)) spaced = ` ${spaced}`;
  }
  return spaced;
}
