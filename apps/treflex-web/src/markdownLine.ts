import { Marked, type Token, type Tokens } from "marked";

import { decodeEntities } from "./markdownText";

const parser = new Marked();
/** For a sent message, which shows its HTML and single tildes as they were typed. */
const literalParser = new Marked({
  tokenizer: {
    html: () => undefined,
    tag: () => undefined,
    del: (source) => (source.startsWith("~~") ? false : undefined),
  },
});

const LINE_TOKENS = new Set(["paragraph", "heading", "list_item"]);
const LEAF_TOKENS = new Set(["text", "escape", "codespan", "image"]);

const words = (tokens: readonly Token[]): string => tokens.map(tokenWords).join("");

function tokenWords(token: Token): string {
  if (token.type === "html") return token.raw.replace(/<!--[\s\S]*?(?:-->|$)|<[^>]*>/gu, " ");
  if (token.type === "br" || token.type === "space") return " ";
  if (token.type === "code") return ` ${(token as Tokens.Code).text} `;
  if (token.type === "table") {
    const { header, rows } = token as Tokens.Table;
    return [...header, ...rows.flat()].map((cell) => ` ${words(cell.tokens)}`).join("");
  }
  if (token.type === "list") return words((token as Tokens.List).items);
  const held = token as { tokens?: Token[]; text?: string };
  if (held.tokens !== undefined)
    return `${LINE_TOKENS.has(token.type) ? " " : ""}${words(held.tokens)}`;
  return LEAF_TOKENS.has(token.type) ? (held.text ?? "") : "";
}

/** The words Markdown shows, on one line. */
export const markdownLine = (markdown: string, options: { Literal?: boolean } = {}): string =>
  decodeEntities(words((options.Literal === true ? literalParser : parser).lexer(markdown)))
    .replace(/\s+/gu, " ")
    .trim();
