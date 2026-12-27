import { pastedSecretReference } from "@t3tools/client-runtime/secret-request";
import { describe, expect, it } from "vite-plus/test";

import { chipBlocks, type IChipLookup, labelThreadLinks, namedText } from "./chipDocument";

const lookup: IChipLookup = {
  Skill: (name) => (name === "deploy" ? { label: "Deploy", description: null } : null),
  IsKnownModel: (instanceId, model) => instanceId === "codex" && model === "gpt-6",
  HasRecord: (contextId) => contextId === "known",
};

const LINK = "[Fix \\[it\\]](t3-thread://v2/env-1/t-1)";
const SECRET = pastedSecretReference("MY_KEY", `C:\\t3\\secrets\\files\\${"0a".repeat(16)}`);
const kinds = (text: string) =>
  chipBlocks(text, lookup).map((paragraph) =>
    (paragraph.content ?? []).map((node) => (node.type === "text" ? node.text : node.type)),
  );
const written = (text: string, literalLength = 0) =>
  chipBlocks(text, lookup, { literalLength })
    .map((paragraph) =>
      (paragraph.content ?? [])
        .map((node) => node.text ?? node.attrs?.source ?? `$${String(node.attrs?.skillName)}`)
        .join(""),
    )
    .join("\n");

describe("chipBlocks", () => {
  it("makes chips of files, known skills, known models and thread links", () => {
    expect(kinds(`see [a.ts](src/a.ts) $deploy model:codex/gpt-6 ${LINK} end`)).toEqual([
      [
        "see ",
        "composer-mention",
        " ",
        "composer-skill",
        " ",
        "composer-model",
        " ",
        "composer-context-reference",
        " end",
      ],
    ]);
    expect(kinds("$other model:codex/nope x")).toEqual([["$other model:codex/nope x"]]);
    expect(kinds(`use ${SECRET} now`)).toEqual([["use ", "composer-secret", " now"]]);
  });

  it("shows a thread link's label without its escapes", () => {
    expect(chipBlocks(LINK, lookup)[0]!.content![0]!.attrs).toEqual({
      kind: "thread",
      contextId: "t3-thread://v2/env-1/t-1",
      label: "Fix [it]",
      source: LINK,
    });
  });

  it("makes a chip of a context record at hand, and leaves any other as text", () => {
    const at = (id: string) => `[a.ts L4](t3-context://v1/review-comment/${id})`;
    expect(kinds(`${at("known")} ${at("other")}`)).toEqual([
      ["composer-context-reference", ` ${at("other")}`],
    ]);
    expect(written(`${at("known")} ${at("other")}`)).toBe(`${at("known")} ${at("other")}`);
  });

  it("reads back as exactly the text it was given", () => {
    const drafts = [
      `${LINK}${LINK}\n\n${LINK}`,
      `\`\`\`\n${LINK}\n\`\`\`\nafter ${LINK}`,
      `$$x ${LINK} y$$ [a.ts](src/a.ts) `,
      "[page](t3-context://v1/image/abc) and [x](t3-context://v1/thread/treflex-link-0)",
      `[x](t3-context://v1/thread/treflex-link-0) ${LINK}`,
      "[bad](t3-thread://v2/only) [v1](t3-thread://v1/t-1)",
      "@src/a.ts $deploy \n  - x\t",
      `use ${SECRET} now`,
    ];
    for (const draft of drafts) expect(written(draft)).toBe(draft);
    expect(written(`src/a ${LINK}`, 5)).toBe(`src/a ${LINK}`);
  });

  it("gives a thread link in a code block's first line back as itself", () => {
    const [block] = chipBlocks(`\`\`\`${LINK}\n${LINK}\n\`\`\``, lookup, { markdown: true });
    expect(block?.type).toBe("codeBlock");
    expect(JSON.stringify(block)).not.toContain("treflex-link");
  });

  it("leaves a thread link in a code block as text", () => {
    expect(kinds(`\`\`\`\n${LINK}\n\`\`\``)[1]).toEqual([LINK]);
  });
});

describe("namedText", () => {
  it("names files, saved keys and threads, keeps other text, and joins lines", () => {
    expect(namedText(`see [a.ts](src/a.ts) and ${LINK}\nthen $deploy **now** ${SECRET}`)).toBe(
      "see a.ts and Fix [it] then $deploy **now** MY_KEY",
    );
  });
});

describe("labelThreadLinks", () => {
  const title = (threadId: string) => (threadId === "t-1" ? "Fix login" : undefined);

  it("names a bare or web link after its thread, and keeps one already named", () => {
    expect(labelThreadLinks("<t3-thread://v2/env-1/t-1>", title)).toBe(
      "[Fix login](t3-thread://v2/env-1/t-1)",
    );
    expect(labelThreadLinks("https://app.t3.codes/threads/env-1/t-1", title)).toBe(
      "[Fix login](t3-thread://v2/env-1/t-1)",
    );
    expect(labelThreadLinks("https://app.t3.codes/threads/env-1/t-9", title)).toBe(
      "[Thread](t3-thread://v2/env-1/t-9)",
    );
    expect(labelThreadLinks(`a ${LINK} b`, title)).toBe(`a ${LINK} b`);
  });
});
