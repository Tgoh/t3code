import { expect, it } from "vite-plus/test";

import { markdownHtml } from "./markdownFootnotes";
import { createMarkdownLexer } from "./markdownLexer";

const RULE = "─".repeat(41);
const html = (text: string, Insights = true) =>
  markdownHtml(createMarkdownLexer(false, { Insights })(text).Blocks);
const callouts = (text: string) => html(text).split('data-markdown-alert="insight"').length - 1;

it("shows an insight as a callout, with or without backticks", () => {
  for (const mark of ["`", ""]) {
    const text = `Before\n${mark}★ Insight ${RULE}${mark}\n- one\n- **two**\n${mark}${RULE}${mark}\n\nAfter`;
    expect(html(text)).toMatch(
      /<p>Before<\/p>\s*<blockquote[^>]*insight[\s\S]*Insight<\/p><ul>[\s\S]*<strong>two<\/strong>[\s\S]*<\/blockquote>\s*<p>After<\/p>/,
    );
    expect(html(text)).not.toContain("─");
  }
});

it("holds what is still being written, and keeps a rule inside code", () => {
  expect(callouts(`★ Insight ${RULE}\nstill`)).toBe(1);
  expect(html(`★ Insight ${RULE}\n\`\`\`\n${RULE}\n\`\`\`\nin\n${RULE}\nout`)).toMatch(
    /<pre>[\s\S]*─[\s\S]*in[\s\S]*<\/blockquote>[\s\S]*out/,
  );
});

it("reads one beside a footnote, and none in code or outside a reply", () => {
  const text = `★ Insight ${RULE}\nSo[^1]\n${RULE}\n\n[^1]: Note`;
  expect(callouts(text)).toBe(1);
  expect(html(text)).toContain("data-footnotes");
  expect(callouts(`\`\`\`\n★ Insight ${RULE}\nx\n${RULE}\n\`\`\``)).toBe(0);
  expect(html(text, false)).not.toContain("insight");
});
