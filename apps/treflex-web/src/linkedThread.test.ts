import { createTestRuntime, implementation } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { threadLinksEffect } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import { EMPTY_THREAD_LOOKUP, type IThreadLookup, lookUpThread } from "./linkedThread";

const lookup = (answer: () => Record<string, { Title: string; ProjectId: string | null }>) =>
  createTestRuntime<IThreadLookup>(
    { $Id: "Lookup", ...EMPTY_THREAD_LOOKUP },
    { implementations: [implementation(threadLinksEffect, () => ({ Threads: answer() }))] },
  );

describe("lookUpThread", () => {
  it("finds the first id the server knows", async () => {
    const runtime = lookup(() => ({ "a b": { Title: "Old work", ProjectId: "p-1" } }));
    await runtime.dispatch(lookUpThread, runtime.state, "env-1", ["a%20b", "a b"]);
    expect(runtime.state).toMatchObject({
      Found: { ThreadId: "a b", Title: "Old work", ProjectId: "p-1" },
      Missing: false,
    });
  });

  it("calls a thread missing only when the server says so, not when the request fails", async () => {
    let fail = true;
    const runtime = lookup(() => {
      if (fail) throw serverFailure("down");
      return {};
    });
    await runtime.dispatch(lookUpThread, runtime.state, "env-1", ["gone"]);
    expect(runtime.state).toMatchObject({ Found: null, Missing: false });
    fail = false;
    await runtime.dispatch(lookUpThread, runtime.state, "env-1", ["gone"]);
    expect(runtime.state).toMatchObject({ Found: null, Missing: true });
  });
});
