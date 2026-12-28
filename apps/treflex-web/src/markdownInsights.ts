import type { TokenizerAndRendererExtension } from "marked";

// Follows `insightSource` in apps/web/src/markdown/wordsHast.ts, as one block for marked.

const OPENING = /^( {0,3})(`?)★ Insight[ \t]+─{3,}\2[ \t]*(?:\n|$)/u;
const OPENING_LINE = /\n(?= {0,3}(`?)★ Insight[ \t]+─{3,}\1[ \t]*(?:\n|$))/u;
const CLOSING = /^( {0,3})(`?)─{3,}\2[ \t]*$/u;
const FENCE = /^ {0,3}(`{3,}|~{3,})([^`]*)$/;

// Marked's extensions take no options, so this is set while a text is read.
let reading = false;

/** Runs `read`, in which `insightExtension` finds callouts if `find` is set. */
export function readingInsights<T>(find: boolean, read: () => T): T {
  reading = find;
  try {
    return read();
  } finally {
    reading = false;
  }
}

/** Where a callout's body ends and its text ends: at the closing rule, or with the text. */
function insightEnd(lines: readonly string[], indent: string) {
  let fence: string | null = null;
  for (const [index, line] of lines.entries()) {
    const mark = FENCE.exec(line);
    if (fence !== null) {
      if (mark !== null && mark[1]!.startsWith(fence) && mark[2]!.trim() === "") fence = null;
    } else if (mark !== null) fence = mark[1]!;
    else if (CLOSING.exec(line)?.[1] === indent) return { Body: index, Taken: index + 1 };
  }
  return { Body: lines.length, Taken: lines.length };
}

/** `★ Insight ───`, up to the next `───`, as a quote that shows as a callout. */
export const insightExtension: TokenizerAndRendererExtension = {
  name: "insight",
  level: "block",
  start(text) {
    if (!reading) return undefined;
    const at = text.search(OPENING_LINE);
    return at === -1 ? undefined : at + 1;
  },
  tokenizer(text) {
    const opened = reading ? OPENING.exec(text) : null;
    if (opened === null) return undefined;
    const lines = text.slice(opened[0].length).split("\n");
    const { Body, Taken } = insightEnd(lines, opened[1]!);
    const rest = lines.slice(Taken).join("\n");
    const { top } = this.lexer.state;
    this.lexer.state.top = true;
    const tokens = this.lexer.blockTokens(lines.slice(0, Body).join("\n"), []);
    this.lexer.state.top = top;
    const raw = text.slice(0, text.length - rest.length);
    return { type: "blockquote", raw, text: raw, Alert: "insight", tokens };
  },
};
