import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { ENVIRONMENT_ID, sessionSwap } from "../testing/sessionSwap";
import { clearCopiesOnRefusal } from "./sessionRefusal";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);
vi.mock("./deviceCache", () => ({
  refuseCopies: async () => void calls.push("refuse"),
  allowCopies: () => void calls.push("allow"),
}));

let page: AbortController;

beforeEach(() => {
  calls.length = 0;
  page = new AbortController();
});
afterEach(() => {
  page.abort();
  vi.unstubAllGlobals();
});

const answer = (status: number, body: string) => async () => new Response(body, { status });

/** Loses the connection and fails attempts until a second check has started, so the first is over. */
async function lose(fetch: () => Promise<Response>) {
  const asked = vi.fn(fetch);
  vi.stubGlobal("fetch", asked);
  const sessions = sessionSwap();
  void clearCopiesOnRefusal(ENVIRONMENT_ID, page.signal);
  await vi.waitFor(() => expect(calls).toEqual(["allow"]));
  await vi.waitFor(() => {
    sessions.setPhase("connecting");
    sessions.setPhase("backoff");
    expect(asked.mock.calls.length).toBeGreaterThan(1);
  });
  return sessions;
}

it("clears the copies once the server refuses the session, until it connects again", async () => {
  const sessions = await lose(answer(200, JSON.stringify({ authenticated: false })));
  expect(calls.slice(0, 2)).toEqual(["allow", "refuse"]);
  expect(calls.slice(1)).not.toContain("allow");
  sessions.setPhase("connected");
  await vi.waitFor(() => expect(calls.at(-1)).toBe("allow"));
});

it.each([
  ["a session that's still good", answer(200, JSON.stringify({ authenticated: true }))],
  ["a server that can't be reached", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["a restarting server's proxy", answer(502, JSON.stringify({ authenticated: false }))],
  ["a failure inside the server", answer(500, "{}")],
  ["another page in its place", answer(200, "<html></html>")],
  ["an answer that doesn't say", answer(200, "{}")],
])("keeps the copies for %s", async (_name, fetch) => {
  await lose(fetch);
  expect(calls).toEqual(["allow"]);
});
