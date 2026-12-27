import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { describe, expect, it } from "vite-plus/test";

import { lexMarkdownFile } from "./markdownFootnotes";
import { withMarkdownTaskChecked } from "./markdownTasks";
import { blockTasks } from "./markdownTokens";

/** Flips the nth task of the file, as the preview addresses it. */
const flip = (text: string, nth: number) => {
  const refs = lexMarkdownFile(maskMarkdownFrontmatter(text)).flatMap((block, Block) =>
    blockTasks(block).map((item, Task) => ({ Block, Task, Checked: item.checked === true })),
  );
  const { Checked, ...ref } = refs[nth]!;
  return withMarkdownTaskChecked(text, ref, !Checked, maskMarkdownFrontmatter);
};

describe("withMarkdownTaskChecked", () => {
  it("changes only the one task, wherever it sits", () => {
    const text = [
      "- [ ] one",
      "- [x] two",
      "  - [ ] nested",
      "",
      "> - [ ] quoted",
      "",
      "1. [ ] numbered",
    ].join("\r\n");
    expect(flip(text, 0)).toBe(text.replace("[ ] one", "[x] one"));
    expect(flip(text, 1)).toBe(text.replace("[x] two", "[ ] two"));
    expect(flip(text, 2)).toBe(text.replace("[ ] nested", "[x] nested"));
    expect(flip(text, 3)).toBe(text.replace("[ ] quoted", "[x] quoted"));
    expect(flip(text, 4)).toBe(text.replace("[ ] numbered", "[x] numbered"));
  });

  it("finds tasks around footnotes, and in a note, which is shown last", () => {
    const text = "Top[^1]\n\n[^1]: Note\n\n    - [ ] noted\n\n- [ ] body\n";
    expect(flip(text, 0)).toBe(text.replace("[ ] body", "[x] body"));
    expect(flip(text, 1)).toBe(text.replace("[ ] noted", "[x] noted"));
  });

  it("tells apart two lists with the same text", () => {
    const text = "# A\n\n- [ ] same\n\n# B\n\n- [ ] same\n";
    expect(flip(text, 1)).toBe("# A\n\n- [ ] same\n\n# B\n\n- [x] same\n");
  });

  it("skips markers that aren't tasks", () => {
    const text = [
      "---",
      "todo: '- [ ] frontmatter'",
      "---",
      "",
      "Label [ ] in prose",
      "2. a list the preview splits from its label",
      "",
      "```md",
      "- [ ] fenced",
      "```",
      "",
      "- [ ] real `[ ]`",
    ].join("\n");
    expect(flip(text, 0)).toBe(text.replace("[ ] real", "[x] real"));
  });

  it("changes nothing when the file no longer holds the task as it was shown", () => {
    const mask = (text: string) => text;
    expect(withMarkdownTaskChecked("- [x] a", { Block: 0, Task: 0 }, true, mask)).toBeNull();
    expect(withMarkdownTaskChecked("no tasks", { Block: 0, Task: 0 }, true, mask)).toBeNull();
  });
});
