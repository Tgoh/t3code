import { setMarkdownTaskChecked } from "@t3tools/shared/markdownTaskEdits";
import type { Token, Tokens } from "marked";

import { createMarkdownLexer } from "./markdownTokens";

/** The task items of one block, in reading order. */
export function blockTasks(token: Token): Tokens.ListItem[] {
  const held = token as { tokens?: Token[]; items?: Tokens.ListItem[] };
  return [
    ...(held.items ?? []).flatMap((item) => [...(item.task ? [item] : []), ...blockTasks(item)]),
    ...(held.tokens ?? []).flatMap(blockTasks),
  ];
}

/** A task, by its block's place in the file and its own place among that block's tasks. */
export interface IMarkdownTaskRef {
  Block: number;
  Task: number;
}

const MARKER = /\[[ xX]\]/g;

/**
 * The text with one task checked or unchecked, or null when its marker can't be told for certain.
 * Tokens carry no offsets, and the lexer edits its source, so each marker is tried until reading the
 * text again shows that task changed and no other. `mask` hides what the preview doesn't render, and
 * must keep offsets.
 */
export function withMarkdownTaskChecked(
  text: string,
  task: IMarkdownTaskRef,
  checked: boolean,
  mask: (text: string) => string,
): string | null {
  const lex = createMarkdownLexer(false);
  const states = (source: string) =>
    lex(mask(source)).Blocks.map((block) => blockTasks(block).map((item) => item.checked === true));
  const before = states(text);
  if (before[task.Block]?.[task.Task] !== !checked) return null;
  const wanted = JSON.stringify(
    before.map((block, blockIndex) =>
      block.map((state, index) =>
        blockIndex === task.Block && index === task.Task ? checked : state,
      ),
    ),
  );
  const earlierTasks = before.slice(0, task.Block).flat().length + task.Task;
  for (const marker of [...text.matchAll(MARKER)].slice(earlierTasks)) {
    const next = setMarkdownTaskChecked(text, marker.index, checked);
    if (next !== text && JSON.stringify(states(next)) === wanted) return next;
  }
  return null;
}
