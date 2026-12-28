import { describe, expect, it } from "vite-plus/test";

import { markdownHtml } from "./markdownFootnotes";
import { createMarkdownLexer } from "./markdownLexer";

const html = (text: string, Breaks = true) =>
  markdownHtml(
    createMarkdownLexer(false, {
      Host: { References: null, Emoji: true, Breaks, Cwd: "", Repository: "o/r" },
    })(text).Blocks,
  ).replace(/\n/g, "");

const NOTE = '<blockquote data-alert="note"><p data-alert-label>Note</p>';

describe("a host's notes", () => {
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
