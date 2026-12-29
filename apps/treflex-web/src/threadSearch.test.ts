import { MessageId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { IWireThreadShell } from "./Infrastructure/wire";
import { reconcile } from "./rows";
import {
  findForMatch,
  groupResults,
  type IThreadSearchMatch,
  liveScope,
  rankMessages,
  scopeThreads,
  searchThreads,
} from "./threadSearch";

const NOW = Date.parse("2026-06-01T00:00:00.000Z");

const shell = (id: string, title: string, projectId = "p1", extra: object = {}): IWireThreadShell =>
  ({
    id,
    title,
    projectId,
    branch: null,
    createdAt: "2026-05-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
    latestUserMessageAt: null,
    archivedAt: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    ...extra,
  }) as never;

const match = (threadId: string, extra: object = {}): IThreadSearchMatch =>
  ({
    threadId,
    projectId: "p1",
    environmentId: "env",
    source: "user",
    snippet: `about ${threadId}`,
    messageCreatedAt: null,
    ...extra,
  }) as never;

const titles = (results: { Thread: IWireThreadShell }[]) =>
  results.map((held) => held.Thread.title);

describe("searchThreads", () => {
  const threads = [
    shell("t1", "Fix the login page"),
    shell("t2", "Logging cleanup"),
    shell("t3", "Unrelated work"),
    shell("t4", "Another unrelated"),
  ];

  it("ranks title matches, then threads listed only for their messages, in message order", () => {
    const results = searchThreads({
      threads,
      environmentId: "env",
      query: "login",
      messages: [match("t4"), match("t1"), match("t3")],
      messageOrder: ["t4", "t1", "t3"],
      now: NOW,
    });
    expect(titles(results)).toEqual(["Fix the login page", "Another unrelated", "Unrelated work"]);
    expect(results[0]!.Match).toBeNull();
    expect(results[0]!.Ranges.length).toBeGreaterThan(0);
    expect(results[1]!.Match?.snippet).toBe("about t4");
  });

  it("matches threads by project name, and lists the leading message match above them", () => {
    const projects: Record<string, string> = { p1: "Payments", p2: "Other" };
    const held = [
      shell("a", "Refund flow"),
      shell("b", "Webhook retries"),
      shell("c", "Docs", "p2"),
    ];
    const search = (lead: string | null) =>
      searchThreads({
        threads: held,
        environmentId: "env",
        query: "payments",
        messages: [match("c")],
        messageOrder: ["c"],
        lead,
        projectTitleOf: (projectId) => projects[projectId] ?? null,
        now: NOW,
      });
    expect(titles(search(null))).toEqual(["Refund flow", "Webhook retries", "Docs"]);
    expect(titles(search("c"))).toEqual(["Docs", "Refund flow", "Webhook retries"]);
    expect(search("c")[0]!.Match?.snippet).toBe("about c");
  });

  it("leads with the best word match outside the open thread", () => {
    const held = [shell("a", "Refund flow"), shell("b", "Webhook retries")];
    const order = (openThreadId: string | null) =>
      rankMessages({
        threads: held,
        environmentId: "env",
        query: "payments",
        matches: [
          match("a", { matchedText: "payments", quality: 1 }),
          match("b", { matchedText: "payments", quality: 1 }),
        ],
        shown: null,
        now: NOW,
        openThreadId,
      }).lead;
    expect(order(null)).toBe("a");
    expect(order("a")).toBe("b");
  });

  it("caps title matches at 50 and leaves out departed handoff copies and delegated tasks", () => {
    const many = Array.from({ length: 60 }, (_, index) => shell(`m${index}`, `Login ${index}`));
    const departed = shell("d", "Login handoff", "p1", { handoff: { state: "departed" } });
    const delegated = shell("g", "Login task", "p1", {
      delegatedFrom: { environmentId: "e", threadId: "x", title: "x" },
    });
    const results = searchThreads({
      threads: [...many, departed, delegated],
      environmentId: "env",
      query: "login",
      messages: [],
      messageOrder: [],
      now: NOW,
    });
    expect(results).toHaveLength(50);
    expect(results.some((held) => held.Thread.id === "d" || held.Thread.id === "g")).toBe(false);
  });

  it("matches a linked issue added to a row in place", () => {
    const row = shell("i1", "Some work");
    const search = () =>
      searchThreads({
        threads: [row],
        environmentId: "env",
        query: "#12",
        messages: [],
        messageOrder: [],
        now: NOW,
      });
    expect(search()).toEqual([]);
    reconcile(row, {
      ...row,
      issues: [{ displayKey: "#12", title: "Bug", scope: "o/r", url: "https://x/o/r/issues/12" }],
    } as never);
    expect(titles(search())).toEqual(["Some work"]);
  });

  it("matches a row renamed in place by its new title", () => {
    const row = shell("r1", "Old name");
    const search = (query: string) =>
      searchThreads({
        threads: [row],
        environmentId: "env",
        query,
        messages: [],
        messageOrder: [],
        now: NOW,
      });
    expect(titles(search("old"))).toEqual(["Old name"]);
    reconcile(row, { ...row, title: "Fresh title" });
    expect(titles(search("fresh"))).toEqual(["Fresh title"]);
    expect(search("old")).toEqual([]);
  });

  it("matches nothing for a blank query and leaves out message rows for unlisted threads", () => {
    expect(
      searchThreads({
        threads,
        environmentId: "env",
        query: "  ",
        messages: [],
        messageOrder: [],
        now: NOW,
      }),
    ).toEqual([]);
    const results = searchThreads({
      threads,
      environmentId: "env",
      query: "zzzz",
      messages: [match("gone")],
      messageOrder: ["gone"],
      now: NOW,
    });
    expect(results).toEqual([]);
  });
});

describe("rankMessages", () => {
  it("puts whole-word matches first and keeps shown rows in place when late ones arrive", () => {
    const threads = [shell("a", "A"), shell("b", "B"), shell("c", "C")];
    const first = rankMessages({
      threads,
      environmentId: "env",
      query: "deploy",
      matches: [match("a", { quality: 0.3 }), match("b", { quality: 1 })],
      shown: null,
      now: NOW,
    });
    expect(first.keys).toEqual(["b", "a"]);
    const later = rankMessages({
      threads,
      environmentId: "env",
      query: "deploy",
      matches: [
        match("a", { quality: 0.3 }),
        match("b", { quality: 1 }),
        match("c", { quality: 1 }),
      ],
      shown: first,
      now: NOW,
    });
    expect(later.keys.slice(0, 2)).toEqual(["b", "a"]);
    expect(later.keys).toContain("c");
  });

  it("leads with the first match a caller's own rule allows, as the palette's", () => {
    const rank = (canLead: (match: IThreadSearchMatch) => boolean) =>
      rankMessages({
        threads: [shell("a", "A"), shell("b", "B")],
        environmentId: "env",
        query: "deploy",
        matches: [match("a", { quality: 1 }), match("b", { quality: 1.3 })],
        shown: null,
        now: NOW,
        canLead,
      }).lead;
    expect(rank(() => true)).toBe("b");
    expect(rank((held) => held.threadId !== "b")).toBe("a");
    expect(rank(() => false)).toBeNull();
  });

  it("drops matches for threads this client doesn't list", () => {
    const ranked = rankMessages({
      threads: [shell("a", "A")],
      environmentId: "env",
      query: "deploy",
      matches: [match("a"), match("missing")],
      shown: null,
      now: NOW,
    });
    expect(ranked.keys).toEqual(["a"]);
  });
});

describe("groupResults", () => {
  const result = (thread: IWireThreadShell) => ({ Thread: thread, Ranges: [], Match: null });

  it("groups by project in folder order, ranked within each, and lists the rest after", () => {
    const results = [
      result(shell("1", "Feature", "p2")),
      result(shell("2", "Other", "p1")),
      result(shell("3", " main ", "p2")),
      result(shell("4", "Stray", "p9")),
    ];
    const groups = groupResults(results, ["p1", "p2", "p3"]);
    expect(groups.map((group) => group.ProjectId)).toEqual(["p1", "p2", "p9"]);
    expect(titles(groups[1]!.Results)).toEqual(["Feature", " main "]);
  });

  it("keeps the ranked order as one list when the sidebar isn't grouped", () => {
    const results = [result(shell("1", "B", "p2")), result(shell("2", "A", "p1"))];
    expect(groupResults(results, null)).toEqual([{ ProjectId: null, Results: results }]);
    expect(groupResults([], null)).toEqual([]);
  });
});

describe("project scope", () => {
  const threads = [shell("1", "One", "p1"), shell("2", "Two", "p2"), shell("3", "Three", "p3")];

  it("keeps chosen projects and the selected thread, and an empty scope keeps everything", () => {
    expect(scopeThreads(threads, new Set(["p1"]), "3").map((thread) => thread.id)).toEqual([
      "1",
      "3",
    ]);
    expect(scopeThreads(threads, new Set(), null)).toHaveLength(3);
  });

  it.each([
    [
      "the query as the snippet has it",
      { snippet: "Do deploy Café." },
      "deploy cafe",
      "deploy Café",
    ],
    [
      "a word, where the snippet joins paragraphs",
      { snippet: "The alpha bravo", quality: 1.1 },
      "alpha bravo",
      "alpha",
    ],
    ["the longest word the snippet has", { snippet: "Fix the sidebar…" }, "fix sidebar", "sidebar"],
  ])("finds %s", (_, match, query, wanted) => {
    expect(findForMatch(match, query)).toEqual({ Query: wanted, Start: null });
  });

  it("starts at the snippet's hit, which the message can hold earlier too", () => {
    const messageId = MessageId.make("message-1");
    const snippet = "…offer décafé, then café with dessert.";
    expect(findForMatch({ snippet, messageId }, "cafe")).toEqual({
      Query: "café",
      Start: {
        EntryId: messageId,
        Occurrence: 0,
        Near: { Before: "…offer décafé, then ", After: " with dessert." },
      },
    });
  });

  it("reads a scope whose projects are gone or hidden as every project", () => {
    const scope = new Set(["p1", "gone"]);
    expect([...liveScope(scope, new Set(["p1", "p2"]))]).toEqual(["p1"]);
    expect(liveScope(new Set(["gone"]), new Set(["p1"])).size).toBe(0);
    const held = new Set(["p1"]);
    expect(liveScope(held, new Set(["p1"]))).toBe(held);
  });
});
