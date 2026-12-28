import { setMarkdownTaskChecked } from "@t3tools/shared/markdownTaskEdits";
import type { Token } from "marked";

import { lexMarkdownFile } from "./markdownFootnotes";
import type { IMathReader } from "./markdownMath";
import { blockTasks } from "./markdownTokens";

/** A task, by its block's place in the file and its own place among that block's tasks. */
export interface IMarkdownTaskRef {
  Block: number;
  Task: number;
  /** What read the formulas of the blocks it's counted in, since a formula can be a block. */
  Math?: IMathReader | null;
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
  const read = (source: string) => lexMarkdownFile(mask(source), undefined, task.Math ?? null);
  const blocks = read(text);
  const states = (held: Token[]) =>
    held.map((block) => blockTasks(block).map((item) => item.checked === true));
  const before = states(blocks);
  if (before[task.Block]?.[task.Task] !== !checked) return null;
  const wanted = JSON.stringify(
    before.map((block, blockIndex) =>
      block.map((state, index) =>
        blockIndex === task.Block && index === task.Task ? checked : state,
      ),
    ),
  );
  // Notes are shown last, wherever the file has them.
  const inNotes = blocks[task.Block]?.type === "footnotes";
  const earlierTasks = inNotes ? 0 : before.slice(0, task.Block).flat().length + task.Task;
  for (const marker of [...text.matchAll(MARKER)].slice(earlierTasks)) {
    const next = setMarkdownTaskChecked(text, marker.index, checked);
    if (next !== text && JSON.stringify(states(read(next))) === wanted) return next;
  }
  return null;
}
