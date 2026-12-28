import { blankCodexQuestionFences } from "@t3tools/shared/codexQuestionBlocks";
import { Marked, type Token } from "marked";

import { alertTokens } from "./markdownAlerts";
import type { IFootnotes } from "./markdownFileTokens";
import { footnotePlaces, lexWithFootnotes } from "./markdownFootnotes";
import { blockTokens, inertTokens, separateListsFromLabels } from "./markdownTokens";
import { hostTokens, type IHostMarkdown } from "./pullRequestMarkdown";

const assistantParser = new Marked();
const userParser = new Marked({ breaks: true });

/** A footnote label still arriving, or one alone on its line that may yet turn out to define it. */
const PARTIAL_FOOTNOTE = /(?:^|\n) {0,3}\[\^[^\]\s]*\]$|\[\^[^\]\s]*$/;

export interface ILexedMarkdown {
  Blocks: Token[];
  // Set when raw HTML can span blocks, as <details> around markdown does, so the blocks can't be
  // rendered one by one.
  WholeHtml: Token[] | null;
}

// Reuses the token of a block whose source didn't change, so a delta only touches the last block.
export function createMarkdownLexer(
  fromUser: boolean,
  /**
   * `Questions`: the text is an agent's reply, whose Codex question fences are hidden.
   * `Inert`: the text is untrusted, so nothing in it loads or acts.
   * `Host`: the text is from a pull request, written as its host reads it.
   */
  options: { Questions?: boolean; Inert?: boolean; Host?: IHostMarkdown | undefined } = {},
): (text: string, streaming?: boolean) => ILexedMarkdown {
  const questions = !fromUser && options.Questions === true;
  const breaks = options.Host?.Breaks ?? fromUser;
  let held = new Map<string, Token>();
  const lex = (source: string, streaming: boolean) => {
    const text = streaming ? source.replace(PARTIAL_FOOTNOTE, "") : source;
    if (options.Inert !== true && text.includes("[^"))
      return lexWithFootnotes(text, { Breaks: breaks, Pending: streaming });
    return blockTokens(
      (breaks ? userParser : assistantParser).lexer(separateListsFromLabels(text)),
    );
  };
  return (text, streaming = false) => {
    const next = new Map<string, Token>();
    const noted = text.includes("[^");
    const reuse = (token: Token): Token => {
      // The same source has other numbers once a reference is written above it.
      const key = noted ? `${token.raw}\0${footnotePlaces(token)}` : token.raw;
      const reused = held.get(key) ?? token;
      next.set(key, reused);
      return reused;
    };
    const source = alertTokens(lex(questions ? blankCodexQuestionFences(text) : text, streaming));
    const lexed = options.Host === undefined ? source : hostTokens(source, options.Host);
    const blocks = (options.Inert === true ? inertTokens(lexed) : lexed).map((token) => {
      if (token.type !== "footnotes") return reuse(token);
      const notes = token as unknown as IFootnotes;
      const items = notes.items.map((note) => reuse(note as unknown as Token));
      return reuse({ ...token, items } as Token);
    });
    held = next;
    return {
      Blocks: blocks,
      WholeHtml: !fromUser && blocks.some((token) => token.type === "html") ? blocks : null,
    };
  };
}
