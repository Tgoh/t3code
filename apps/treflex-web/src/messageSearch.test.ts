import { createTestRuntime, settled, implementation } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import { type IMessageSearch, searchMessages } from "./messageSearch";
import { searchThreadsEffect } from "./Infrastructure/commandEffects";
import { delayEffect } from "./Infrastructure/delay";

describe("searchMessages", () => {
  it("sends only the query typed last, and nothing for the query it already holds", async () => {
    const waits: Array<() => void> = [];
    const sent: string[] = [];
    const runtime = createTestRuntime<IMessageSearch>(
      { $Id: "Search", Query: "", Scope: [], Matches: [], Failed: false, OlderAsOf: null },
      {
        implementations: [
          implementation(delayEffect, () => new Promise<void>((resolve) => waits.push(resolve))),
          implementation(searchThreadsEffect, (effect: { Query: string }) => {
            sent.push(effect.Query);
            return { Matches: [], Older: null };
          }),
        ],
      },
    );
    void runtime.dispatch(searchMessages, runtime.state, "env-1", "foo");
    void runtime.dispatch(searchMessages, runtime.state, "env-1", "foob");
    await settled();
    for (const wake of waits) wake();
    await settled();
    expect(sent).toEqual(["foob"]);
    expect(runtime.state.Query).toBe("foob");

    void runtime.dispatch(searchMessages, runtime.state, "env-1", "fooba");
    void runtime.dispatch(searchMessages, runtime.state, "env-1", "foob");
    await settled();
    for (const wake of waits) wake();
    await settled();
    expect(sent).toEqual(["foob"]);
    expect(runtime.state.Query).toBe("foob");
  });

  it("sends the project filter's ids, and searches again when only the filter changes", async () => {
    const sent: Array<{ Query: string; ProjectIds?: string[] }> = [];
    const runtime = createTestRuntime<IMessageSearch>(
      { $Id: "Search", Query: "", Scope: [], Matches: [], Failed: false, OlderAsOf: null },
      {
        implementations: [
          implementation(delayEffect, () => {}),
          implementation(
            searchThreadsEffect,
            (effect: { Query: string; ProjectIds?: string[] }) => {
              sent.push({
                Query: effect.Query,
                ...(effect.ProjectIds ? { ProjectIds: effect.ProjectIds } : {}),
              });
              return { Matches: [], Older: null };
            },
          ),
        ],
      },
    );
    await runtime.dispatch(searchMessages, runtime.state, "env-1", "foo", []);
    await runtime.dispatch(searchMessages, runtime.state, "env-1", "foo", ["p-1"]);
    await runtime.dispatch(searchMessages, runtime.state, "env-1", "foo", ["p-1"]);
    expect(sent).toEqual([{ Query: "foo" }, { Query: "foo", ProjectIds: ["p-1"] }]);
    expect(runtime.state).toMatchObject({ Query: "foo", Scope: ["p-1"] });
  });

  it("marks a search the server failed, and clears the mark on the next one that works", async () => {
    let fail = true;
    const runtime = createTestRuntime<IMessageSearch>(
      { $Id: "Search", Query: "", Scope: [], Matches: [], Failed: false, OlderAsOf: null },
      {
        implementations: [
          implementation(delayEffect, () => {}),
          implementation(searchThreadsEffect, () => {
            if (fail) throw serverFailure("down");
            return { Matches: [], Older: null };
          }),
        ],
      },
    );
    await runtime.dispatch(searchMessages, runtime.state, "env-1", "foo");
    expect(runtime.state).toMatchObject({ Query: "foo", Matches: [], Failed: true });
    fail = false;
    await runtime.dispatch(searchMessages, runtime.state, "env-1", "foob");
    expect(runtime.state).toMatchObject({ Query: "foob", Failed: false });
  });

  it("asks for left-out settled threads, and again once a new snapshot dropped them", async () => {
    const sent: unknown[] = [];
    const runtime = createTestRuntime<IMessageSearch>(
      { $Id: "Search", Query: "", Scope: [], Matches: [], Failed: false, OlderAsOf: null },
      {
        implementations: [
          implementation(delayEffect, () => {}),
          implementation(searchThreadsEffect, (effect) => {
            sent.push([effect.Query, effect.OlderSettledBefore, effect.TitlesOnly]);
            return { Matches: [], Older: null };
          }),
        ],
      },
    );
    const search = (query: string, AsOfSequence: number) =>
      runtime.dispatch(searchMessages, runtime.state, "env-1", query, [], {
        Before: "2026-01-01T00:00:00.000Z",
        AsOfSequence,
      });
    await search("fo", 1);
    await search("foo", 1);
    await search("foo", 1);
    await search("foo", 2);
    const before = "2026-01-01T00:00:00.000Z";
    expect(sent).toEqual([
      ["fo", before, true],
      ["foo", before, false],
      ["foo", before, false],
    ]);
  });
});
