import { describe, expect, it } from "vite-plus/test";

import type { ToolCallVisibility } from "@t3tools/contracts/settings";

import type { IWireTurnItem } from "./Infrastructure/wire";
import { THREAD_ID } from "./testing/threadFixture";
import {
  entryFacts,
  type IAttempt,
  type ILatestRun,
  type ILayoutRow,
  layoutResponse,
  repeatsAnswer,
  segmentResponses,
} from "./timelineLayout";

const at = (second: number) => `2026-06-20T00:00:${String(second).padStart(2, "0")}.000Z`;

function item(
  type: IWireTurnItem["type"],
  id: string,
  second: number,
  fields: Record<string, unknown> = {},
): IWireTurnItem {
  return {
    id,
    threadId: THREAD_ID,
    runId: "run-1",
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: second,
    status: "completed",
    title: null,
    startedAt: at(second),
    completedAt: at(second),
    updatedAt: at(second),
    type,
    ...fields,
  } as unknown as IWireTurnItem;
}

const user = (id: string, second: number, fields: Record<string, unknown> = {}) =>
  item("user_message", id, second, {
    runId: null,
    messageId: id,
    text: "Do it",
    inputIntent: "new_turn",
    ...fields,
  });
const reply = (id: string, second: number, fields: Record<string, unknown> = {}) =>
  item("assistant_message", id, second, {
    messageId: id,
    text: "Done",
    streaming: false,
    ...fields,
  });
const command = (id: string, second: number, fields: Record<string, unknown> = {}) =>
  item("command_execution", id, second, { input: "git status", exitCode: 0, ...fields });
const thought = (id: string, second: number, text = "Looking") =>
  item("reasoning", id, second, { text });
const checkpoint = (id: string, second: number) =>
  item("checkpoint", id, second, {
    checkpointId: `cp-${id}`,
    files: [{ path: "a.ts", additions: 1, deletions: 0 }],
  });

const settled: ILatestRun = {
  Id: "run-1",
  Status: "completed",
  StartedAt: at(0),
  CompletedAt: at(15),
  TurnEnded: false,
};
const running: ILatestRun = {
  Id: "run-1",
  Status: "running",
  StartedAt: at(0),
  CompletedAt: null,
  TurnEnded: false,
};

function layout(
  items: IWireTurnItem[],
  options: {
    run?: ILatestRun | null;
    working?: boolean;
    runless?: boolean;
    expanded?: string[];
    latest?: boolean;
    visibility?: ToolCallVisibility;
    attempts?: Record<string, IAttempt>;
    requests?: string[];
    hidden?: string[];
    ownAbove?: boolean;
    ownBelow?: boolean;
  } = {},
): ILayoutRow[] {
  return layoutResponse({
    Hidden: new Set(options.hidden),
    Entries: items.flatMap((held) => entryFacts(held, options.attempts?.[held.id] ?? null) ?? []),
    Latest: options.latest ?? true,
    LatestRun: options.run === undefined ? settled : options.run,
    Working: options.working ?? false,
    Runless: options.runless ?? false,
    Expanded: (key) => options.expanded?.includes(key) === true,
    Visibility: options.visibility ?? "showAll",
    AgentRequests: new Set(options.requests),
    OwnAbove: options.ownAbove ?? false,
    OwnBelow: options.ownBelow ?? false,
  });
}

const shape = (rows: ILayoutRow[]) =>
  rows.map((row) => {
    switch (row.Kind) {
      case "item":
        return `${row.Id}${row.Files === undefined ? "" : ` +files ${row.Files}`}${row.Meta ? " +meta" : ""}`;
      case "single":
        return `single ${row.Id}`;
      case "group":
        return `group ${row.Ids.join(",")}`;
      case "subagents":
        return `subagents ${row.Ids.join(",")}${row.More === null ? "" : ` +${row.More.Count} ${row.More.Expanded ? "less" : "more"}`}`;
      case "fold":
        return `${row.Running ? "fold running" : `fold ${row.Label}`}${row.Agents > 0 ? ` +${row.Agents} agents` : ""}`;
      case "meta":
        return `meta ${row.Id}`;
      case "attempt":
        return row.Expanded ? "attempt open" : "attempt";
      case "compaction":
        return `compaction ${row.Id}${row.Age === null ? "" : ` after ${row.Age}`}`;
      case "compacting":
        return row.Pending ? `compacting ${row.Id} pending` : `compacting ${row.Id}`;
    }
  });

describe("the timeline's turn folds", () => {
  const turn = [
    user("u", 0),
    thought("t", 1),
    command("c1", 2),
    command("c2", 3),
    reply("a1", 4),
    command("c3", 5),
    reply("a2", 6),
    checkpoint("cp", 7),
  ];

  it("folds a settled turn's work where it happened, keeping every reply and the changed files", () => {
    expect(shape(layout(turn))).toEqual([
      "u",
      "fold Worked for 15s",
      "a1",
      "fold Continued for 2s",
      "a2 +files cp +meta",
    ]);
  });

  it("puts the turn's time on its first fold, even when the turn opens with a reply", () => {
    const opened = [user("u", 0), reply("a1", 1), command("c1", 2), reply("a2", 4)];
    expect(shape(layout(opened))).toEqual(["u", "a1", "fold Worked for 15s", "a2 +meta"]);
  });

  it("keeps the changed files under the reply when its actions move below later work", () => {
    const trailing = [...turn.slice(0, 7), command("c4", 7), checkpoint("cp", 8)];
    expect(shape(layout(trailing)).slice(-2)).toEqual([
      "a2 +files cp +meta",
      "fold Continued for 1s",
    ]);
    expect(shape(layout(trailing, { expanded: ["fold:run-1:c4"] })).slice(-4)).toEqual([
      "a2 +files cp",
      "fold Continued for 1s",
      "single c4",
      "meta a2",
    ]);
  });

  it("shows a run's changed files as their own row when the run has no reply", () => {
    expect(shape(layout([user("u", 0), command("c", 1), checkpoint("cp", 2)]))).toEqual([
      "u",
      "fold Worked for 15s",
      "cp",
    ]);
  });

  it("keeps a rendered page out of the fold", () => {
    const page = item("dynamic_tool", "page", 3, {
      toolName: "mcp__t3-code__html_render",
      input: {},
      output: {
        structuredContent: { htmlRender: { attachmentId: "a", title: "Chart", height: 400 } },
      },
    });
    expect(shape(layout([user("u", 0), command("c", 1), page, reply("a", 9)]))).toEqual([
      "u",
      "fold Worked for 15s",
      "page",
      "a +meta",
    ]);
  });

  it("leaves out workspace preparation and a withdrawn reply, so a reply after only those gets no fold", () => {
    const preparation = command("prep", 1, { input: "Preparing workspace" });
    expect(shape(layout([user("u", 0), preparation, reply("a", 9)]))).toEqual(["u", "a +meta"]);
    const withdrawn = reply("w", 1, { text: "", status: "cancelled" });
    expect(shape(layout([user("u", 0), withdrawn, reply("a", 9)]))).toEqual(["u", "a +meta"]);
    const deferred = {
      ...preparation,
      deferredWork: { cursor: "c", itemCount: 1, lastOrdinal: 1 },
    };
    expect(shape(layout([user("u", 0), deferred as IWireTurnItem, reply("a", 9)]))).toEqual([
      "u",
      "fold Worked for 15s",
      "a +meta",
    ]);
  });

  it("times a turn that isn't the latest run from its rows", () => {
    expect(shape(layout(turn, { run: null }))[1]).toBe("fold Worked for 6s");
    // Background work spawned it once the turn settled, so it adds no turn time.
    const late = item("subagent", "sub", 30, { childThreadId: "child", title: "Helper" });
    expect(entryFacts(late)).not.toBeNull();
    expect(shape(layout([...turn, late], { run: null }))[1]).toBe("fold Worked for 6s");
  });

  it("opens into work groups and a lone tool as its own row", () => {
    expect(shape(layout(turn, { expanded: ["fold:run-1"] }))).toEqual([
      "u",
      "fold Worked for 15s",
      "group t,c1,c2",
      "a1",
      "fold Continued for 2s",
      "a2 +files cp +meta",
    ]);
    expect(shape(layout(turn, { expanded: ["fold:run-1:c3"] })).slice(-3)).toEqual([
      "fold Continued for 2s",
      "single c3",
      "a2 +files cp +meta",
    ]);
  });

  it("leaves a failed run, an interrupted one and a streaming one unfolded", () => {
    const failed = [
      ...turn.slice(0, 4),
      item("error", "e", 4, {
        status: "failed",
        failure: { class: "provider", message: "Boom" },
      }),
    ];
    expect(shape(layout(failed, { run: { ...settled, Status: "failed" } }))).toEqual([
      "u",
      "t",
      "c1",
      "c2",
      "e",
    ]);
    const stopped = [
      ...turn.slice(0, 3),
      item("run_interrupt_result", "i", 3, { message: "Stopped" }),
    ];
    expect(shape(layout(stopped))).toEqual(["u", "group t,c1", "i"]);
    const streaming = [...turn.slice(0, 3), reply("a", 3, { streaming: true })];
    expect(shape(layout(streaming))).toEqual(["u", "group t,c1", "a +meta"]);
  });

  it("keeps a usage-limited run's work grouped while its failure is hidden", () => {
    const limited = [
      ...turn.slice(0, 3),
      reply("said", 3),
      reply("limit", 4),
      item("error", "e", 5, {
        status: "failed",
        failure: { class: "usage_limit", message: "Limit reached" },
      }),
    ];
    const run = { ...settled, Status: "failed" };
    const hidden = ["limit", "e"];
    expect(shape(layout(limited, { run })).slice(0, 3)).toEqual(["u", "group t,c1", "said"]);
    expect(shape(layout(limited, { run, hidden }))).toEqual(["u", "group t,c1", "said +meta"]);
  });

  it("puts back-to-back subagents of one provider turn in one row", () => {
    const subagent = (id: string, second: number, turn: string) =>
      item("subagent", id, second, { providerTurnId: turn, subagentId: id, driver: "codex" });
    const launched = [
      user("u", 0),
      subagent("s1", 1, "p1"),
      subagent("s2", 2, "p1"),
      subagent("s3", 3, "p2"),
      command("c", 4),
      subagent("s4", 5, "p2"),
      reply("a", 9),
    ];
    expect(shape(layout(launched, { expanded: ["fold:run-1"] }))).toEqual([
      "u",
      "fold Worked for 15s",
      "subagents s1,s2",
      "subagents s3 +1 more",
      "single c",
      "a +meta",
    ]);
  });

  describe("inline subagents", () => {
    const subagent = (id: string, second: number, fields: Record<string, unknown> = {}) =>
      item("subagent", id, second, {
        providerTurnId: "p1",
        subagentId: id,
        driver: "codex",
        childThreadId: `child-${id}`,
        ...fields,
      });
    const five = [
      user("u", 0),
      ...[1, 2, 3, 4, 5].map((second) => subagent(`s${second}`, second)),
      reply("a", 9),
    ];

    it("shows a run's first three subagents, then how many more", () => {
      expect(shape(layout(five, { expanded: ["fold:run-1"] }))).toEqual([
        "u",
        "fold Worked for 15s",
        "subagents s1,s2,s3 +2 more",
        "a +meta",
      ]);
      expect(shape(layout(five, { expanded: ["fold:run-1", "agents:run-1"] }))).toEqual([
        "u",
        "fold Worked for 15s",
        "subagents s1,s2,s3,s4,s5 +2 less",
        "a +meta",
      ]);
    });

    it("lists running subagents before settled ones", () => {
      const mixed = [
        ...five.slice(0, 4),
        subagent("s4", 4, { status: "running" }),
        subagent("s5", 5, { status: "running" }),
        five[6]!,
      ];
      expect(shape(layout(mixed))).toEqual(["u", "subagents s1,s4,s5 +2 more", "a +meta"]);
    });

    it("always shows failed, waiting and request-pending subagents", () => {
      const pinned = [
        ...five.slice(0, 4),
        subagent("s4", 4, { status: "failed" }),
        subagent("s5", 5, { status: "waiting" }),
        subagent("s6", 6),
        five[6]!,
      ];
      expect(shape(layout(pinned, { requests: ["child-s3"] }))).toEqual([
        "u",
        "subagents s1,s2,s3,s4,s5,s6",
        "a +meta",
      ]);
    });

    it("keeps a failed or request-pending subagent out of its run's fold", () => {
      const pinned = [
        ...five.slice(0, 3),
        subagent("s3", 3),
        subagent("s4", 4, { status: "failed" }),
        five[5]!,
        five[6]!,
      ];
      expect(shape(layout(pinned, { requests: ["child-s3"] }))).toEqual([
        "u",
        "fold Worked for 15s",
        "subagents s3,s4",
        "fold Continued for 5s",
        "a +meta",
      ]);
    });

    it("counts a run's live subagents on its fold, a linked thread once", () => {
      const remoteChild = { environmentId: "env-2", threadId: "there", label: "Laptop" };
      const live = [
        user("u", 0),
        command("c", 1),
        subagent("s1", 2, { status: "running" }),
        subagent("s2", 3, { status: "running", childThreadId: null, remoteChild }),
        subagent("s3", 4, { status: "running", childThreadId: null, remoteChild }),
        subagent("s4", 5),
      ];
      expect(shape(layout(live, { run: running, working: true }))[1]).toBe(
        "fold running +2 agents",
      );
    });
  });

  it("keeps a pending steer after the running work until the provider places it", () => {
    const work = [
      user("u", 0),
      command("c1", 1, { status: "running" }),
      command("c2", 3, { status: "running" }),
    ];
    const steer = user("s", 2, { runId: "run-1", inputIntent: "steer", status: "pending" });
    const live = { run: running, working: true, expanded: ["fold:run-1"] };
    expect(shape(layout([...work.slice(0, 2), steer, work[2]!], live))).toEqual([
      ...shape(layout(work, live)),
      "s",
    ]);
    const placed = { ...steer, status: "completed" } as IWireTurnItem;
    expect(shape(layout([...work.slice(0, 2), placed, work[2]!], live))).not.toEqual([
      ...shape(layout(work, live)),
      "s",
    ]);
  });

  it("says when the user stopped the latest run", () => {
    const rows = layout(turn.slice(0, 5), { run: { ...settled, Status: "interrupted" } });
    expect(shape(rows)[1]).toBe("fold You stopped after 15s");
  });

  it("folds the work after a steer under its own row", () => {
    const steered = [
      user("u", 0),
      command("c1", 1),
      user("s", 2, { runId: "run-1", inputIntent: "steer" }),
      command("c2", 3),
      reply("a", 9),
    ];
    expect(shape(layout(steered, { run: null }))).toEqual([
      "u",
      "fold Worked for 9s",
      "s",
      "fold Continued for 7s",
      "a +meta",
    ]);
  });

  it("keeps the reply before a steer, running or settled, so the steer doesn't move", () => {
    const steered = [
      user("u", 0),
      command("c1", 1),
      reply("a1", 2),
      user("s", 3, { runId: "run-1", inputIntent: "steer" }),
      command("c2", 4),
      reply("a2", 9),
    ];
    const settledShape = ["u", "fold Worked for 15s", "a1", "s", "fold Continued for 6s", "a2"];
    expect(shape(layout(steered))).toEqual([...settledShape.slice(0, -1), "a2 +meta"]);
    expect(shape(layout(steered, { run: running, working: true }))).toEqual([
      "u",
      "fold running",
      ...settledShape.slice(2),
    ]);
  });

  it("labels the first of the person's steers in a row, and one after anything else", () => {
    const steer = (id: string, second: number, fields: Record<string, unknown> = {}) =>
      user(id, second, { runId: "run-1", inputIntent: "steer", ...fields });
    const rows = layout([
      user("u", 0),
      steer("s1", 1),
      steer("s2", 2),
      steer("s3", 3),
      steer("agent", 4, { createdBy: "agent", creationSource: "mcp" }),
      steer("s4", 5),
      reply("a", 6),
      steer("s5", 7),
      reply("b", 8),
    ]);
    const continuing = rows.flatMap((row) =>
      row.Kind === "item" && row.ContinuesSteer === true ? [row.Id] : [],
    );
    expect(continuing).toEqual(["s2", "s3"]);
  });

  it("joins the person's messages that sit right by each other, and nobody else's", () => {
    const steer = (id: string, second: number, fields: Record<string, unknown> = {}) =>
      user(id, second, { runId: "run-1", inputIntent: "steer", ...fields });
    const joins = (rows: ILayoutRow[]) =>
      rows.flatMap((row) =>
        row.Kind !== "item" || !(row.JoinsAbove || row.JoinsBelow)
          ? []
          : [`${row.JoinsAbove ? "^" : ""}${row.Id}${row.JoinsBelow ? "v" : ""}`],
      );
    const items = [
      steer("s1", 1),
      steer("s2", 2),
      steer("agent", 3, { createdBy: "agent", creationSource: "mcp" }),
      steer("s3", 4),
      reply("a", 5),
      steer("s4", 6),
    ];
    expect(joins(layout(items))).toEqual(["s1v", "^s2"]);
    expect(joins(layout(items, { hidden: ["agent"] }))).toEqual(["s1v", "^s2v", "^s3"]);
    expect(joins(layout(items, { ownAbove: true, ownBelow: true }))).toEqual([
      "^s1v",
      "^s2",
      "s4v",
    ]);
    expect(joins(layout([user("u", 0)], { ownAbove: true, ownBelow: true }))).toEqual(["^uv"]);
  });
});

describe("a compaction", () => {
  const compactPrompt = user("u", 0, { runId: "run-1", text: "/compact", attachments: [] });
  const compaction = item("compaction", "k", 1, { beforeTokenCount: 64_800, afterTokenCount: 1 });

  it("stands in for its bare /compact prompt once the provider reports it", () => {
    expect(shape(layout([compactPrompt, compaction]))).toEqual(["compaction k"]);
  });

  it("shows a divider for the prompt until then, which owns a running turn's status", () => {
    expect(shape(layout([compactPrompt]))).toEqual(["compacting u"]);
    expect(shape(layout([compactPrompt], { run: running, working: true }))).toEqual([
      "compacting u pending",
    ]);
    expect(shape(layout([compactPrompt, compaction], { run: running, working: true }))).toEqual([
      "compaction k",
    ]);
  });

  it("keeps a prompt that carries a file", () => {
    const withFile = user("u", 0, {
      runId: "run-1",
      text: "/compact",
      attachments: [{ id: "file" }],
    });
    expect(shape(layout([withFile, compaction]))).toEqual(["u", "compaction k"]);
  });

  it("names the idle time from the answered resume question, which it stands in for", () => {
    const question =
      "This session is 2h 5m old and uses 64,800 tokens. Compact it before continuing?";
    const answered = item("user_input_request", "q", 1, {
      questions: [],
      questionAnswer: {
        requestId: "r",
        questionTextById: { q1: question },
        answers: { q1: "Compact and continue" },
      },
    });
    const later = item("compaction", "k", 2, { beforeTokenCount: 64_800, afterTokenCount: 1 });
    expect(shape(layout([user("u", 0), answered, later, reply("a", 3)]))).toEqual([
      "u",
      "compaction k after 2h 5m",
      "a +meta",
    ]);
  });

  it("replaces a compaction with the next one in its run, unless the first failed", () => {
    const retry = item("compaction", "k2", 2, { beforeTokenCount: 64_800, afterTokenCount: 1 });
    expect(shape(layout([compactPrompt, compaction, retry]))).toEqual(["compaction k2"]);
    const failed = item("compaction", "k", 1, { status: "failed", summary: "Too large" });
    expect(shape(layout([compactPrompt, failed, retry]))).toEqual([
      "compaction k",
      "compaction k2",
    ]);
    const otherRun = { ...retry, runId: "run-2" } as IWireTurnItem;
    expect(shape(layout([compactPrompt, compaction, otherRun]))).toEqual([
      "compaction k",
      "compaction k2",
    ]);
  });

  it("drops the stop notice of a compaction that ran, whose divider says it stopped", () => {
    const stopped = item("run_interrupt_result", "i", 2, { message: "Stopped" });
    expect(shape(layout([compactPrompt, compaction, stopped]))).toEqual(["compaction k"]);
  });
});

describe("a message that repeats an answer", () => {
  const question = item("user_input_request", "q", 1, {
    questions: [],
    questionAnswer: { requestId: "r", answers: {} },
  });
  const answer = (fields: Record<string, unknown> = {}) =>
    user("m", 3, { runId: "run-1", messageId: "async-answer:r", inputIntent: "steer", ...fields });
  const repeats = (message: IWireTurnItem, asked: IWireTurnItem | null, responseIds = ["q", "m"]) =>
    repeatsAnswer(
      message,
      (id) => (id === "q" ? (asked ?? undefined) : id === "m" ? message : undefined),
      responseIds,
      () => ["q", "m"],
    );

  it("is hidden beside its answered question, in this response or an earlier one", () => {
    expect(repeats(answer(), question)).toBe(true);
    expect(repeats(answer(), question, ["m"])).toBe(true);
  });

  it("shows when it started a later run, its question isn't here, or it's an ordinary steer", () => {
    expect(repeats(answer({ runId: "run-2" }), question)).toBe(false);
    expect(repeats(answer(), null)).toBe(false);
    expect(repeats(answer(), item("user_input_request", "q", 1, { questions: [] }))).toBe(false);
    expect(repeats(answer({ messageId: "m" }), question)).toBe(false);
  });
});

describe("the tool calls in chat setting", () => {
  const failed = command("c2", 3, { status: "failed", exitCode: 1 });
  const turn = [user("u", 0), thought("t", 1), command("c1", 2), failed, reply("a", 4)];

  it("hides successful tool calls, or all of them, before the turn folds", () => {
    const open = { expanded: ["fold:run-1"] };
    expect(shape(layout(turn, open))).toEqual([
      "u",
      "fold Worked for 15s",
      "group t,c1,c2",
      "a +meta",
    ]);
    expect(shape(layout(turn, { ...open, visibility: "hideSuccessful" }))).toEqual([
      "u",
      "fold Worked for 15s",
      "group t,c2",
      "a +meta",
    ]);
    expect(shape(layout(turn, { ...open, visibility: "hideAll" }))).toEqual([
      "u",
      "fold Worked for 15s",
      "single t",
      "a +meta",
    ]);
  });

  it("in zen shows only prompts, replies and what needs you, with no folds", () => {
    const error = item("error", "e", 5, {
      status: "failed",
      parentItemId: "c2",
      failure: { class: "provider", message: "Boom" },
    });
    const zen = [user("u", 0), command("c1", 1), reply("a1", 2), error, reply("a2", 6)];
    expect(shape(layout(zen, { visibility: "zen" }))).toEqual(["u", "a1", "e", "a2 +meta"]);
  });

  it("in zen holds back the running turn's replies until its provider turn ends", () => {
    const live = [user("u", 0), command("c1", 1), reply("a", 2)];
    expect(shape(layout(live, { visibility: "zen", run: running, working: true }))).toEqual(["u"]);
    const waiting = { ...running, TurnEnded: true };
    expect(shape(layout(live, { visibility: "zen", run: waiting, working: true }))).toEqual([
      "u",
      "a",
    ]);
  });
});

describe("a superseded attempt", () => {
  const superseded: IAttempt = { Id: "att-1", Status: "superseded", CompletedAt: at(4) };
  const current: IAttempt = { Id: "att-2", Status: "completed", CompletedAt: null };
  const attempts = (ids: string[], attempt: IAttempt) =>
    Object.fromEntries(ids.map((id) => [id, attempt]));
  const steered = [
    user("u", 0),
    command("c1", 1),
    // Cut off by the steer: it only finished once the attempt was superseded.
    reply("a1", 2, { completedAt: at(5) }),
    user("s", 4, { runId: "run-1", inputIntent: "steer" }),
    command("c2", 5),
    reply("a2", 9),
  ];
  const cutOff = { ...attempts(["c1", "a1"], superseded), ...attempts(["c2", "a2"], current) };

  it("folds the work a steer cut off under its own row", () => {
    const rows = layout(steered, { attempts: cutOff, expanded: ["fold:run-1"] });
    expect(shape(rows)).toEqual([
      "u",
      "fold Worked for 15s",
      "attempt",
      "s",
      "fold Continued for 5s",
      "a2 +meta",
    ]);
    const open = layout(steered, {
      attempts: cutOff,
      expanded: ["fold:run-1", "attempt:att-1"],
    });
    expect(shape(open).slice(2, 5)).toEqual(["attempt open", "single c1", "a1"]);
  });

  it("keeps an attempt whose reply finished before the steer", () => {
    const finished = steered.map((held) => (held.id === "a1" ? reply("a1", 2) : held));
    const rows = layout(finished, { attempts: cutOff, expanded: ["fold:run-1"] });
    expect(shape(rows)).not.toContain("attempt");
    // Work after the finished reply doesn't fold it away with the attempt.
    const thenCut = [...steered.slice(0, 2), reply("a0", 2), command("c0", 3), ...steered.slice(2)];
    const rerun = { ...cutOff, ...attempts(["a0", "c0"], superseded) };
    expect(shape(layout(thenCut, { attempts: rerun }))).toEqual([
      "u",
      "fold Worked for 15s",
      "a0",
      "fold Continued for 1s",
      "a1",
      "s",
      "fold Continued for 5s",
      "a2 +meta",
    ]);
  });
});

describe("an agent's move or feedback request", () => {
  it.each(["handoff_request", "feedback_request"] as const)(
    "stands alone and survives a superseded attempt: %s",
    (type) => {
      const asked = item(type, "r", 1);
      const facts = entryFacts(asked, { Id: "att-1", Status: "superseded", CompletedAt: at(4) });
      expect(facts).toMatchObject({ Kind: "event", Persistent: true });
    },
  );
});

describe("a running turn", () => {
  const live = { run: running, working: true };
  const runningCommand = (id: string, second: number) =>
    command(id, second, { status: "running", exitCode: undefined });

  it("shows its fold from the start, before it has any work to hide", () => {
    expect(shape(layout([user("u", 0)], live))).toEqual(["u", "fold running"]);
    expect(shape(layout([user("u", 0), reply("a", 1, { streaming: true })], live))).toEqual([
      "u",
      "fold running",
      "a",
    ]);
  });

  it("hides its work behind folds, running or failed, keeping every reply", () => {
    const failing = command("c2", 3, { status: "failed", exitCode: 1 });
    expect(shape(layout([user("u", 0), command("c1", 1), runningCommand("c3", 2)], live))).toEqual([
      "u",
      "fold running",
    ]);
    const rows = layout(
      [user("u", 0), command("c1", 1), reply("a1", 2), failing, reply("a2", 4)],
      live,
    );
    expect(shape(rows)).toEqual(["u", "fold running", "a1", "fold Continued for 2s", "a2"]);
    const after = layout([user("u", 0), command("c1", 1), reply("a1", 2), failing], live);
    expect(shape(after)).toEqual(["u", "fold running", "a1", "fold Continued for 1s"]);
  });

  it("moves its fold below an opening reply once work follows it", () => {
    expect(shape(layout([user("u", 0), reply("a1", 1)], live))).toEqual([
      "u",
      "fold running",
      "a1",
    ]);
    expect(shape(layout([user("u", 0), reply("a1", 1), command("c1", 2)], live))).toEqual([
      "u",
      "a1",
      "fold running",
    ]);
  });

  it("changes only the fold's label and the reply's actions when it settles", () => {
    const turn = [user("u", 0), command("c1", 1), reply("a", 2)];
    expect(shape(layout(turn, live))).toEqual(["u", "fold running", "a"]);
    expect(shape(layout(turn))).toEqual(["u", "fold Worked for 15s", "a +meta"]);
  });

  it("opens mid-turn to show its work, with a reasoning row that something followed ended", () => {
    const rows = layout(
      [
        user("u", 0),
        item("reasoning", "t", 1, { text: "Hmm", status: "running" }),
        runningCommand("c1", 2),
      ],
      { ...live, expanded: ["fold:run-1"] },
    );
    expect(shape(rows)).toEqual(["u", "fold running", "group t,c1"]);
  });

  it("folds a subagent's work as running though it belongs to no run", () => {
    const work = (status: string, completedAt: string | null) =>
      command("c1", 2, { runId: null, status, completedAt, exitCode: undefined });
    const runless = { run: null, working: true, runless: true };
    expect(shape(layout([user("u", 0)], runless))).toEqual(["u", "fold running"]);
    expect(shape(layout([user("u", 0), work("running", null)], runless))).toEqual([
      "u",
      "fold running",
    ]);
    const stopped = layout([user("u", 0), work("interrupted", at(40))], { run: null });
    expect(shape(stopped)).toEqual(["u", "fold Worked for 40s"]);
  });
});

describe("responses", () => {
  const starts = (id: string) => id.startsWith("u");

  it("splits rows at each prompt", () => {
    const split = segmentResponses(undefined, ["x", "u1", "a", "u2", "b"], starts);
    expect(split.Starts).toEqual(["x", "u1", "u2"]);
    expect(split.Segments).toEqual({ x: ["x"], u1: ["u1", "a"], u2: ["u2", "b"] });
  });

  it("keeps earlier responses' arrays when rows only grow, so only the last is laid out again", () => {
    const first = segmentResponses(undefined, ["u1", "a", "u2", "b"], starts);
    const grown = segmentResponses(first, ["u1", "a", "u2", "b", "c", "u3"], starts);
    expect(grown.Segments.u1).toBe(first.Segments.u1);
    expect(grown.Segments.u2).toEqual(["u2", "b", "c"]);
    expect(grown.Starts).toEqual(["u1", "u2", "u3"]);
    const changed = segmentResponses(grown, ["u0", "u1", "a", "u2", "b", "c", "u3"], starts);
    expect(changed.Starts).toEqual(["u0", "u1", "u2", "u3"]);
  });
});
