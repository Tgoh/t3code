import { afterEach, expect, it, vi } from "vite-plus/test";

import { keepSessionRenewed } from "./sessionRenewal";

const HOUR = 60 * 60 * 1_000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function openPage() {
  vi.useFakeTimers({ now: 0 });
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const fetch = vi.fn(async (_path: string) => new Response("{}"));
  vi.stubGlobal("document", page);
  vi.stubGlobal("fetch", fetch);
  keepSessionRenewed();
  const show = async (visibilityState: string) => {
    page.visibilityState = visibilityState;
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  };
  return { fetch, show };
}

it("checks the session twice a day while the page stays open", async () => {
  const { fetch } = openPage();
  await vi.advanceTimersByTimeAsync(11 * HOUR);
  expect(fetch).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(37 * HOUR);
  expect(fetch.mock.calls).toEqual(Array.from({ length: 4 }, () => ["/api/auth/session"]));
});

it("checks as a suspended app comes back, and again after a check that failed", async () => {
  const { fetch, show } = openPage();
  await show("hidden");
  await show("visible");
  expect(fetch).not.toHaveBeenCalled();

  // The clock moves on while a suspended page runs no timers.
  vi.setSystemTime(20 * HOUR);
  await show("hidden");
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockRejectedValueOnce(new TypeError("offline"));
  await show("visible");
  fetch.mockResolvedValueOnce(new Response("", { status: 502 }));
  await show("visible");
  await show("visible");
  expect(fetch).toHaveBeenCalledTimes(3);
  await show("visible");
  expect(fetch).toHaveBeenCalledTimes(3);
});
