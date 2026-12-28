import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { emptyProjection } from "../testing/threadFixture";
import { readBoundedThread } from "./boundedThread";
import { checkedCopy } from "./threadCopy";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readBoundedThread", () => {
  it.each([
    [
      "the server's not-found error",
      json(404, { _tag: "EnvironmentResourceNotFoundError" }),
      "missing",
    ],
    ["a 404 from something else", json(404, { _tag: "RouteNotFound" }), null],
    ["a 404 without JSON", new Response("Not Found", { status: 404 }), null],
    ["a body it can't read", json(200, { snapshotSequence: 1 }), null],
    ["a server failure", json(500, { _tag: "EnvironmentInternalError" }), null],
  ])("%s", async (_name, response, expected) => {
    vi.stubGlobal("fetch", async () => response);
    expect(await readBoundedThread("thread-1")).toBe(expected);
  });

  it("reads a page the device can keep", async () => {
    const projection = emptyProjection();
    const page = {
      snapshotSequence: 7,
      projection,
      historyCursor: "older",
      hasMoreHistory: true,
      latestLocalTurnOrdinal: 3,
    };
    vi.stubGlobal("fetch", async () => json(200, page));
    const read = await readBoundedThread(projection.thread.id);
    expect(read).toMatchObject({ snapshotSequence: 7, historyCursor: "older" });
    expect(checkedCopy(read, projection.thread.id)).toBe(read);
  });
});
