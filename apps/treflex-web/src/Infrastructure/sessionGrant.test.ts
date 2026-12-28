import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { ENVIRONMENT_ID, sessionSwap, startResource } from "../testing/sessionSwap";
import { sessionGrant } from "./sessionGrant";

vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);

const page = Object.assign(new EventTarget(), { visibilityState: "visible" });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.stubGlobal("document", page);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reads the session on each connection, again after a failure, and as a stale page comes back", async () => {
  let permissions = ["access:read"];
  let failing = false;
  const fetch = vi.fn(async () =>
    failing
      ? new Response("", { status: 502 })
      : new Response(JSON.stringify({ authenticated: true, permissions })),
  );
  vi.stubGlobal("fetch", fetch);
  const sessions = sessionSwap();
  const resource = startResource((r) =>
    sessionGrant({ EnvironmentId: ENVIRONMENT_ID }, r as never),
  );
  await resource.until(() => resource.messages.length === 1);
  expect(resource.messages[0]).toMatchObject({ Session: { authenticated: true, permissions } });

  page.dispatchEvent(new Event("visibilitychange"));
  expect(fetch).toHaveBeenCalledTimes(1);
  permissions = [];
  vi.setSystemTime(1_000_000 + 30_000);
  page.dispatchEvent(new Event("visibilitychange"));
  await resource.until(() => resource.messages.length === 2);
  expect(resource.messages[1]).toMatchObject({ Session: { permissions: [] } });

  failing = true;
  sessions.setPhase("backoff");
  await vi.waitFor(() => {
    sessions.setPhase("connecting");
    sessions.setPhase("connected");
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
  failing = false;
  await vi.advanceTimersByTimeAsync(2_000);
  await resource.until(() => resource.messages.length === 3);
  resource.close();
});
