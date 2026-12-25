import { afterEach, expect, it, vi } from "vite-plus/test";

import { entryScript, watchForNewBuild } from "./buildUpdate";

const MINUTE = 60 * 1_000;

const html = (entry: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script>` +
  `<link rel="stylesheet" crossorigin href="/assets/index-abc.css"></head><body></body></html>`;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function openPage(running: string, served: string, stored = new Map<string, string>()) {
  vi.useFakeTimers({ now: 0 });
  const page = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    querySelector: () => ({ src: `http://localhost:5747${running}` }),
  });
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) => new Response(html(served)));
  const window = new EventTarget();
  vi.stubGlobal("document", page);
  vi.stubGlobal("addEventListener", window.addEventListener.bind(window));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  const shown: Array<{ dismiss: () => void; closed: boolean }> = [];
  const prompt = vi.fn((dismiss: () => void) => {
    const entry = { dismiss, closed: false };
    shown.push(entry);
    return () => {
      entry.closed = true;
    };
  });
  watchForNewBuild(prompt);
  const show = async (visibilityState: string) => {
    page.visibilityState = visibilityState;
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  };
  const serve = (entry: string) => {
    served = entry;
  };
  const restore = async () => {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await vi.advanceTimersByTimeAsync(0);
  };
  return { fetch, prompt, shown, show, restore, serve, stored };
}

it("reads the entry script a page's HTML loads", () => {
  expect(entryScript(html("/assets/index-new.js"))).toBe("/assets/index-new.js");
  expect(
    entryScript(`<script src="/x.js"></script><script src="/assets/a.js" type="module"></script>`),
  ).toBe("/assets/a.js");
  expect(entryScript("<html><body>Not found</body></html>")).toBeNull();
});

it("prompts once when a page loaded stale, without waiting for a navigation", async () => {
  const page = openPage("/assets/index-old.js", "/assets/index-new.js");
  await vi.advanceTimersByTimeAsync(0);
  expect(page.fetch).toHaveBeenCalledWith("/", { cache: "no-store" });
  expect(page.prompt).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60 * MINUTE);
  expect(page.prompt).toHaveBeenCalledTimes(1);
});

it("stays quiet while the page runs the served build", async () => {
  const page = openPage("/assets/index-same.js", "/assets/index-same.js");
  await vi.advanceTimersByTimeAsync(30 * MINUTE);
  expect(page.fetch.mock.calls.length).toBeGreaterThan(1);
  expect(page.prompt).not.toHaveBeenCalled();
});

it("finds a new build from an open tab at a slow interval", async () => {
  const page = openPage("/assets/index-a.js", "/assets/index-a.js");
  await vi.advanceTimersByTimeAsync(4 * MINUTE);
  expect(page.fetch).toHaveBeenCalledTimes(1);
  page.serve("/assets/index-b.js");
  await vi.advanceTimersByTimeAsync(6 * MINUTE);
  expect(page.prompt).toHaveBeenCalledTimes(1);
});

it("finds a new build as a suspended app comes back, and skips checks while hidden", async () => {
  const page = openPage("/assets/index-a.js", "/assets/index-a.js");
  await vi.advanceTimersByTimeAsync(0);
  await page.show("hidden");
  page.serve("/assets/index-b.js");
  await vi.advanceTimersByTimeAsync(60 * MINUTE);
  expect(page.fetch).toHaveBeenCalledTimes(1);
  await page.show("visible");
  expect(page.prompt).toHaveBeenCalledTimes(1);
});

it("checks a page restored from the back-forward cache", async () => {
  const page = openPage("/assets/index-a.js", "/assets/index-a.js");
  await vi.advanceTimersByTimeAsync(0);
  page.serve("/assets/index-b.js");
  await page.restore();
  expect(page.prompt).toHaveBeenCalledTimes(1);
});

it("keeps a dismissal until the next new build", async () => {
  const page = openPage("/assets/index-a.js", "/assets/index-b.js");
  await vi.advanceTimersByTimeAsync(0);
  page.shown[0]!.dismiss();
  await page.show("visible");
  await vi.advanceTimersByTimeAsync(30 * MINUTE);
  expect(page.prompt).toHaveBeenCalledTimes(1);
  page.serve("/assets/index-c.js");
  await page.show("visible");
  expect(page.prompt).toHaveBeenCalledTimes(2);
});

it("keeps a dismissal across a reload that loaded the old build again", async () => {
  const page = openPage("/assets/index-a.js", "/assets/index-b.js");
  await vi.advanceTimersByTimeAsync(0);
  page.shown[0]!.dismiss();
  vi.useRealTimers();

  const reloaded = openPage("/assets/index-a.js", "/assets/index-b.js", page.stored);
  await vi.advanceTimersByTimeAsync(0);
  expect(reloaded.prompt).not.toHaveBeenCalled();
});

it("closes the prompt when the served build goes back to the page's own", async () => {
  const page = openPage("/assets/index-a.js", "/assets/index-b.js");
  await vi.advanceTimersByTimeAsync(0);
  page.serve("/assets/index-a.js");
  await page.show("visible");
  expect(page.shown[0]!.closed).toBe(true);
});

it("ignores a failed or unreadable answer", async () => {
  const page = openPage("/assets/index-a.js", "/assets/index-a.js");
  await vi.advanceTimersByTimeAsync(0);
  page.serve("/assets/index-b.js");
  page.fetch.mockRejectedValueOnce(new TypeError("offline"));
  await page.show("visible");
  page.fetch.mockResolvedValueOnce(new Response("", { status: 502 }));
  await page.show("visible");
  page.fetch.mockResolvedValueOnce(new Response("<html></html>"));
  await page.show("visible");
  expect(page.prompt).not.toHaveBeenCalled();
  await page.show("visible");
  expect(page.prompt).toHaveBeenCalledTimes(1);
});
