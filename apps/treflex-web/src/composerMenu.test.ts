import type { ServerProviderSkill, ServerProviderSlashCommand } from "@t3tools/contracts";
import { createTestRuntime, settled, implementation } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import {
  applyMenuItem,
  fileItems,
  type IFileSearch,
  type IMenuTrigger,
  menuTrigger,
  searchFiles,
  skillItems,
  slashItems,
} from "./composerMenu";
import { searchEntriesEffect } from "./Infrastructure/commandEffects";
import { delayEffect } from "./Infrastructure/delay";

const skill = (name: string, extra: Partial<ServerProviderSkill> = {}) =>
  ({ name, path: `/skills/${name}`, enabled: true, ...extra }) as ServerProviderSkill;
const command = (name: string, description?: string) =>
  ({ name, ...(description === undefined ? {} : { description }) }) as ServerProviderSlashCommand;

describe("menu triggers", () => {
  it("opens @, / and $ at the caret's word, and leaves #, paths and money alone", () => {
    expect(menuTrigger("look at @src/ma", 15)).toEqual({
      kind: "path",
      query: "src/ma",
      rangeStart: 8,
      rangeEnd: 15,
    });
    expect(menuTrigger("/rev", 4)?.kind).toBe("slash-command");
    expect(menuTrigger("  /rev", 6)).toMatchObject({ kind: "slash-command", rangeStart: 2 });
    expect(menuTrigger("use $deb", 8)).toMatchObject({ kind: "skill", query: "deb" });
    expect(menuTrigger("costs $5", 8)).toBeNull();
    expect(menuTrigger("see /usr/bin", 12)).toBeNull();
    expect(menuTrigger("fix #12", 7)).toBeNull();
    expect(menuTrigger("@a b", 4)).toBeNull();
  });
});

describe("menu items", () => {
  it("lists provider commands only at the start, skills anywhere, best match first", () => {
    const commands = [command("review", "Review the diff"), command("compact")];
    const skills = [skill("debug"), skill("off", { enabled: false })];
    expect(slashItems(commands, skills, "claudeAgent", "", true).map((item) => item.Label)).toEqual(
      ["/model", "/review", "/compact", "/skill:debug"],
    );
    expect(
      slashItems(commands, skills, "claudeAgent", "", false).map((item) => item.Label),
    ).toEqual(["/model", "/skill:debug"]);
    expect(
      slashItems(commands, skills, "claudeAgent", "diff", true).map((item) => item.Label),
    ).toEqual(["/review"]);
    expect(
      slashItems(commands, skills, "claudeAgent", "skill:deb", true).map((item) => item.Insert),
    ).toEqual(["$debug "]);
  });

  it("drops a provider command a skill of the same name shadows", () => {
    expect(
      slashItems([command("debug")], [skill("debug")], "claudeAgent", "", true).map(
        (item) => item.Label,
      ),
    ).toEqual(["/model", "/skill:debug"]);
    expect(
      slashItems([command("debug")], [skill("debug")], "antigravity", "", true).map(
        (item) => item.Label,
      ),
    ).toEqual(["/model", "/debug"]);
  });

  it("lists its own commands ahead of the provider's, and hides the provider's /fork and /clear", () => {
    const provider = [command("clear"), command("fork"), command("review")];
    const listed = (blocked: string | null, clear: boolean) =>
      slashItems(provider, [], "claudeAgent", "", true, true, {
        SideChat: { Blocked: blocked },
        Clear: clear,
      });
    expect(listed(null, true).map((item) => item.Id)).toEqual([
      "builtin:model",
      "builtin:side",
      "builtin:btw",
      "builtin:clear",
      "command:review",
    ]);
    expect(listed(null, false).map((item) => item.Id)).toContain("command:clear");
    expect(listed("Not yet.", true)[1]).toMatchObject({ Description: "Not yet.", Blocked: true });
  });

  it("says where each skill comes from", () => {
    const skills = [skill("a", { scope: "user" }), skill("b", { scope: "project" })];
    expect(skillItems(skills, "").map((item) => item.Source)).toEqual(["personal", "project"]);
  });

  it("hides skills, and Claude's commands that mirror them, when the setting is off", () => {
    expect(
      slashItems(
        [command("debug"), command("review")],
        [skill("debug")],
        "claudeAgent",
        "",
        true,
        false,
      ).map((item) => item.Label),
    ).toEqual(["/model", "/review"]);
    expect(
      slashItems([command("debug")], [skill("debug")], "antigravity", "", true, false).map(
        (item) => item.Label,
      ),
    ).toEqual(["/model"]);
  });

  it("ranks skills by name before description and hides ones the user can't invoke", () => {
    const skills = [
      skill("writer", { description: "Helps debug prose" }),
      skill("debug"),
      skill("agent-only", { userInvocable: false }),
    ];
    expect(skillItems(skills, "deb").map((item) => item.Insert)).toEqual(["$debug ", "$writer "]);
    expect(skillItems(skills, "").map((item) => item.Insert)).toEqual(["$writer ", "$debug "]);
  });

  it("shows a file by name under its folder and inserts a markdown link", () => {
    expect(fileItems([{ path: "src/a (1).ts", kind: "file" }])).toEqual([
      {
        Id: "path:file:src/a (1).ts",
        Kind: "file",
        Label: "a (1).ts",
        Description: "src",
        Insert: "[a (1).ts](src/a%20%281%29.ts) ",
        Path: "src/a (1).ts",
      },
    ]);
    const decomposed = "café/résumé.md";
    expect(fileItems([{ path: decomposed, kind: "file" }])[0]).toMatchObject({
      Label: "résumé.md",
      Description: "café",
    });
  });
});

describe("inserting a pick", () => {
  it("replaces the token, swallows one following space, and puts the caret after", () => {
    const text = "see @ma rest";
    const trigger = menuTrigger(text, 7) as IMenuTrigger;
    expect(applyMenuItem(text, trigger, "[main.ts](main.ts) ")).toEqual({
      Text: "see [main.ts](main.ts) rest",
      Cursor: 23,
    });
    const slash = menuTrigger("/re", 3) as IMenuTrigger;
    expect(applyMenuItem("/re", slash, "/review ")).toEqual({ Text: "/review ", Cursor: 8 });
  });
});

describe("searchFiles", () => {
  it("sends only the query typed last, and again only when the query or root changes", async () => {
    const waits: Array<() => void> = [];
    const sent: Array<[string, string]> = [];
    const runtime = createTestRuntime<IFileSearch>(
      { $Id: "Files", Query: null, Root: null, Entries: [] },
      {
        implementations: [
          implementation(delayEffect, () => new Promise<void>((resolve) => waits.push(resolve))),
          implementation(searchEntriesEffect, (effect: { Cwd: string; Query: string }) => {
            sent.push([effect.Cwd, effect.Query]);
            return { Entries: [{ path: `${effect.Query}.ts`, kind: "file" }], Truncated: false };
          }),
        ],
      },
    );
    const search = async (root: string | null, ...queries: string[]) => {
      for (const query of queries)
        void runtime.dispatch(searchFiles, runtime.state, "env-1", root, query);
      await settled();
      for (const wake of waits.splice(0)) wake();
      await settled();
    };
    await search("/root", "a", "ab");
    expect(sent).toEqual([["/root", "ab"]]);
    expect(runtime.state).toMatchObject({ Query: "ab", Entries: [{ path: "ab.ts" }] });

    await search("/root", "ab");
    await search("/root/wt", "ab");
    expect(sent).toEqual([
      ["/root", "ab"],
      ["/root/wt", "ab"],
    ]);

    await search(null, "c");
    expect(sent).toHaveLength(2);
    expect(runtime.state).toMatchObject({ Query: "c", Entries: [] });
  });
});
