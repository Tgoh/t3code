import { afterEach, expect, it, vi } from "vite-plus/test";

import { serviceWorker } from "./sw";

afterEach(() => vi.unstubAllGlobals());

it("answers with the new page and files when the cache refuses to store them", async () => {
  const listeners: Record<string, (event: object) => void> = {};
  vi.stubGlobal("self", {
    location: { origin: "https://client" },
    addEventListener: (type: string, listener: (event: object) => void) => {
      listeners[type] = listener;
    },
  });
  vi.stubGlobal("caches", {
    match: async (path: string) => (path === "/" ? new Response("old page") : undefined),
    open: async () => ({
      put: async () => {
        throw new DOMException("Entry already exists.", "InvalidAccessError");
      },
    }),
  });
  vi.stubGlobal("fetch", async () => new Response("new"));
  serviceWorker({ id: "b", files: ["/", "/assets/b.js"], shell: ["/"], bypass: [] });
  const ask = async (path: string, mode: string) => {
    let answer: Promise<Response> | undefined;
    listeners["fetch"]!({
      request: { method: "GET", mode, url: `https://client${path}` },
      waitUntil: () => {},
      respondWith: (response: Promise<Response>) => {
        answer = response;
      },
    });
    return (await answer!).text();
  };
  expect(await ask("/", "navigate")).toBe("new");
  expect(await ask("/assets/b.js", "no-cors")).toBe("new");
});
