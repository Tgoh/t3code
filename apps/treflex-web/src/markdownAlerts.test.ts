import { describe, expect, it } from "vite-plus/test";

import { lexMarkdownFile, markdownHtml } from "./markdownFootnotes";
import { createMarkdownLexer } from "./markdownLexer";

const html = (text: string, Breaks = true) =>
  markdownHtml(
    createMarkdownLexer(false, {
      Host: { References: null, Emoji: true, Breaks, Cwd: "", Repository: "o/r" },
    })(text).Blocks,
  ).replace(/\n/g, "");

const NOTE =
  '<blockquote role="note" data-markdown-alert="note"><p data-markdown-alert-label>Note</p>';

describe("notes", () => {
  it("shows in messages from either side and in files, within lists, quotes and footnotes", () => {
    const text = "> [!NOTE]\n> one\n\n- > [!NOTE]\n  > two\n\n> > [!NOTE]\n> > three";
    const note = "[^1]: > [!NOTE]\n    > four";
    const lexed = [
      ...[true, false].map((fromUser) => createMarkdownLexer(fromUser)(text).Blocks),
      createMarkdownLexer(false, { Inert: true })(text).Blocks,
      lexMarkdownFile(text),
    ];
    for (const blocks of lexed) expect(markdownHtml(blocks).split(NOTE)).toHaveLength(4);
    for (const blocks of [
      createMarkdownLexer(false)(`a[^1]\n\n${note}`).Blocks,
      lexMarkdownFile(`a[^1]\n\n${note}`),
    ])
      expect(markdownHtml(blocks)).toContain(NOTE);
  });

  it("takes the marker off, whether or not a line break breaks the line", () => {
    for (const breaks of [true, false])
      expect(html("> [!NOTE]\n> **Read** this", breaks)).toBe(
        `${NOTE}<p><strong>Read</strong> this</p></blockquote>`,
      );
    expect(html("> [!note]\n>\n> - one")).toBe(`${NOTE}<ul><li>one</li></ul></blockquote>`);
    expect(html("- > [!NOTE]\n  > in a list")).toContain(`${NOTE}<p>in a list</p>`);
  });

  it("leaves a quote whose marker is escaped, unknown or shares its line", () => {
    for (const text of ["> \\[!NOTE]\n> a", "> [!OTHER]\n> a", "> [!NOTE] a", "> [!NOTE]**a**"])
      expect(html(text)).toMatch(/^<blockquote><p>\[!/);
  });
});
