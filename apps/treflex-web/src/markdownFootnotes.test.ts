import type { Token } from "marked";
import { describe, expect, it } from "vite-plus/test";

import type { IFootnoteRef } from "./markdownFileTokens";
import { everyToken, lexMarkdownFile, markdownHtml } from "./markdownFootnotes";

const html = (text: string) => markdownHtml(lexMarkdownFile(text)).replace(/\n/g, "");
const refs = (blocks: Token[]) =>
  [...everyToken(blocks)].flatMap((token) => {
    if (token.type !== "footnoteRef") return [];
    const { Number, Occurrence } = token as unknown as IFootnoteRef;
    return [[Number, Occurrence]];
  });

describe("lexMarkdownFile", () => {
  it("numbers notes by first reference and lists them last, wherever they're defined", () => {
    const blocks = lexMarkdownFile(
      ["One[^b] two[^a] again[^B].", "[^a]: First", "[^b]: Second", "", "After."].join("\n"),
    );
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "paragraph", "footnotes"]);
    expect(refs(blocks)).toEqual([
      [1, 1],
      [2, 1],
      [1, 2],
    ]);
    const markup = markdownHtml(blocks);
    expect(markup.indexOf("Second")).toBeLessThan(markup.indexOf("First"));
    expect(markup).toContain('href="#user-content-fnref-1-2"');
  });

  it("keeps an indented block in its note, and text after a blank line out of it", () => {
    const blocks = lexMarkdownFile(
      "See[^1].\n\n[^1]: Note\ncarried on\n\n    ```js\n    code()\n    ```\n\nOutside.",
    );
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "paragraph", "footnotes"]);
    expect(markdownHtml([blocks[2]!])).toMatch(/Note\ncarried on[\s\S]*language-js[\s\S]*code\(\)/);
  });

  it("lists a note that only another note refers to, and leaves out one nothing refers to", () => {
    const markup = html("Body[^1].\n\n[^1]: Uses[^2]\n[^2]: Inner\n[^3]: Unused");
    expect(markup).toContain('id="user-content-fn-2"');
    expect(markup).not.toContain("Unused");
  });

  it("leaves a reference to no note, and one in code, as text", () => {
    expect(html("A[^nope] `[^1]` B[^1]\n\n[^1]: Yes")).toContain(
      "A[^nope] <code>[^1]</code> B<sup>",
    );
  });
});
