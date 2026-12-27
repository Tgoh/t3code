import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { sessionSwap, ENVIRONMENT_ID } from "../testing/sessionSwap";
import { assetTextImpl } from "./commandsImpl";
import { isServerError } from "./serverError";

const held = vi.hoisted(() => ({ bug: null as Error | null }));

vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);
vi.mock("@t3tools/client-runtime/rpc", async (original) => {
  const { Effect } = await import("effect");
  return {
    ...(await original<object>()),
    request: () => Effect.succeed({ relativeUrl: "/asset" }),
  };
});
vi.mock("../filePreview", async (original) => {
  const actual = await original<typeof import("../filePreview")>();
  return {
    ...actual,
    previewText: (...args: Parameters<typeof actual.previewText>) =>
      held.bug === null ? actual.previewText(...args) : Promise.reject(held.bug),
  };
});

const readText = async () => {
  const outcome = Promise.resolve(
    assetTextImpl.fn({ EnvironmentId: ENVIRONMENT_ID, Resource: {}, SizeBytes: 5 } as never),
  ).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  return outcome;
};

describe("reading an attachment's text", () => {
  beforeEach(() => {
    held.bug = null;
    vi.useFakeTimers();
    sessionSwap();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("makes a refusal, a lost connection and a body cut short server failures", async () => {
    const cutShort = () =>
      new Response(
        new ReadableStream({
          pull: (controller) => controller.error(new TypeError("network error")),
        }),
      );
    const answers: [string, () => Promise<Response>][] = [
      ["refused", async () => new Response("gone", { status: 404 })],
      ["lost", () => Promise.reject(new TypeError("Failed to fetch"))],
      ["cut short", async () => cutShort()],
    ];
    for (const [name, answer] of answers) {
      vi.stubGlobal("fetch", answer);
      const outcome = await readText();
      expect("error" in outcome && isServerError(outcome.error), name).toBe(true);
    }
  });

  it("asks once more after a cut connection, and never after a refusal", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return new Response("hello");
    });
    expect(await readText()).toEqual({ value: { Text: "hello", Truncated: false } });
    expect(calls).toBe(2);

    calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return new Response("gone", { status: 404 });
    });
    await readText();
    expect(calls).toBe(1);
  });

  it("throws a bug of ours as it is", async () => {
    held.bug = new TypeError("x is undefined");
    expect(await readText()).toEqual({ error: held.bug });
    const outcome = await readText();
    expect("error" in outcome && isServerError(outcome.error)).toBe(false);
  });
});
