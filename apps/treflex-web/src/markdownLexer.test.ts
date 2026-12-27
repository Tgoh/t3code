import { describe, expect, it } from "vite-plus/test";

import { markdownHtml } from "./markdownFootnotes";
import { createMarkdownLexer } from "./markdownLexer";

describe("footnotes in a message", () => {
  it("never changes a reference as its note streams in, and never shows the note's label", () => {
    const text =
      "Claim[^1] and more[^src].\n\nNext.\n\n[^1]: The first note.\n[^src]: The *second* note.";
    const lex = createMarkdownLexer(false);
    const claims = new Set<unknown>();
    for (let end = 1; end <= text.length; end++) {
      const { Blocks } = lex(text.slice(0, end), true);
      const shown = markdownHtml(Blocks).replace(/<[^>]+>/g, "");
      expect(shown).not.toContain("[^");
      if (end >= text.indexOf("Next")) claims.add(Blocks[0]);
    }
    expect(claims.size).toBe(1);
    expect(lex(text).Blocks[0]).toBe([...claims][0]);
  });

  it("shows a reference as written once the text ends without its note", () => {
    const lex = createMarkdownLexer(false);
    const text = "Claim[^1], not a range [^a-z].";
    expect(markdownHtml(lex(text, true).Blocks)).toMatch(/Claim<sup>.*\[\^a-z\]/);
    expect(markdownHtml(lex(text).Blocks)).toContain(text);
  });

  it("numbers a block again when a reference is written above it", () => {
    const lex = createMarkdownLexer(false);
    const notes = "\n\n[^a]: A\n[^b]: B";
    const before = lex(`Top.\n\nSame[^a].${notes}`).Blocks[1]!;
    const after = lex(`Top[^b].\n\nSame[^a].${notes}`).Blocks[1]!;
    expect(markdownHtml([before])).toContain(">1</a>");
    expect(markdownHtml([after])).toContain(">2</a>");
  });

  it("keeps a sent message's line breaks, and leaves untrusted text alone", () => {
    const text = "One[^1]\ntwo\n\n[^1]: Note";
    const [sent] = createMarkdownLexer(true)(text).Blocks;
    expect(markdownHtml([sent!])).toContain("<br>");
    expect(markdownHtml(createMarkdownLexer(false, { Inert: true })(text).Blocks)).not.toContain(
      "data-footnote",
    );
  });
});
