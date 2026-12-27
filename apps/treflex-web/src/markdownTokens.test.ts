import type { Token, Tokens } from "marked";
import { describe, expect, it } from "vite-plus/test";

import { markdownHtml } from "./markdownFootnotes";
import { createMarkdownLexer } from "./markdownLexer";
import { blockTokens, containsHtml } from "./markdownTokens";

const shape = (tokens: Token[]) => tokens.map((token) => [token.type, token.raw]);

describe("Codex question fences", () => {
  const reply = "Done.\n\n:::question_for_user{recommend=1}\nShip it?\n:::\n";

  it("hides the fence lines around a reply's closing question", () => {
    const text = createMarkdownLexer(false, { Questions: true })(reply)
      .Blocks.map((token) => token.raw)
      .join("");
    expect(text).not.toContain(":::");
    expect(text).toContain("Ship it?");
  });

  it("leaves them in a file or a user's message", () => {
    expect(createMarkdownLexer(false)(reply).Blocks.at(-1)?.raw).toContain(":::");
    expect(createMarkdownLexer(true, { Questions: true })(reply).Blocks.at(-1)?.raw).toContain(
      ":::",
    );
  });
});

describe("blockTokens", () => {
  it("renders a loose list item's blocks as paragraphs, like stock", () => {
    const [list] = createMarkdownLexer(false)("- a\n\n  b").Blocks as [Tokens.List];
    const item = list.items[0]!;
    expect(shape(blockTokens(item.tokens, item.loose))).toEqual([
      ["paragraph", "a"],
      ["paragraph", "b"],
    ]);
  });

  it("drops a reference definition inside a blockquote", () => {
    const [quote] = createMarkdownLexer(false)("> a\n>\n> [x]: /y").Blocks as [Tokens.Blockquote];
    expect(shape(blockTokens(quote.tokens))).toEqual([["paragraph", "a"]]);
  });

  it("keeps a tight list item's text inline", () => {
    const [list] = createMarkdownLexer(false)("- a\n- b").Blocks as [Tokens.List];
    const item = list.items[0]!;
    expect(shape(blockTokens(item.tokens, item.loose))).toEqual([["text", "a"]]);
  });
});

describe("markdown", () => {
  it("keeps the tokens of unchanged blocks across a delta", () => {
    const lex = createMarkdownLexer(false);
    const first = lex("One para.\n\nTwo\n\n- item");
    const second = lex("One para.\n\nTwo more\n\n- item");
    expect(second.Blocks.map((token) => token.type)).toEqual(["paragraph", "paragraph", "list"]);
    expect(second.Blocks[0]).toBe(first.Blocks[0]);
    expect(second.Blocks[1]).not.toBe(first.Blocks[1]);
    expect(second.Blocks[2]).toBe(first.Blocks[2]);
  });

  it("finds raw HTML anywhere in a block, and only an assistant's block-level HTML spans blocks", () => {
    const lex = createMarkdownLexer(false);
    expect(containsHtml(lex("Press <kbd>x</kbd> now").Blocks[0]!)).toBe(true);
    expect(containsHtml(lex("- a <b>list</b>").Blocks[0]!)).toBe(true);
    expect(containsHtml(lex("| h |\n| - |\n| <i>c</i> |").Blocks[0]!)).toBe(true);
    expect(containsHtml(lex("`<b>` is code").Blocks[0]!)).toBe(false);
    expect(lex("Press <kbd>x</kbd> now").WholeHtml).toBeNull();
    expect(lex("<details>\n\nbody\n\n</details>").WholeHtml).not.toBeNull();
    expect(createMarkdownLexer(true)("<details>\n\nbody\n\n</details>").WholeHtml).toBeNull();
  });

  it("escapes a raw-text tag in an assistant's HTML, so it can't swallow what follows", () => {
    const { Blocks } = createMarkdownLexer(false)("Mention of <style> in prose");
    expect(markdownHtml(Blocks)).toContain("&lt;style&gt;");
  });

  it("starts a numbered list that follows a one-line label directly, whatever its first number", () => {
    const shape = (text: string) =>
      createMarkdownLexer(false)(text).Blocks.map((token) =>
        token.type === "list" ? `list@${(token as Tokens.List).start}` : token.type,
      );
    expect(shape("Intro.\n\n**Today**\n2. Ceiling\n3. Roof tile")).toEqual([
      "paragraph",
      "paragraph",
      "list@2",
    ]);
    expect(shape("**Calls**\n4. Skin check")).toEqual(["paragraph", "list@4"]);
    expect(shape("A sentence that wraps onto\nanother line before\n2024. Not a list")).toEqual([
      "paragraph",
    ]);
    expect(shape("1. One\n2. Two")).toEqual(["list@1"]);
    expect(shape("```\n**Label**\n2. code\n```")).toEqual(["code"]);
  });
});
