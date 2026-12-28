import { afterEach, expect, it, vi } from "vite-plus/test";

import { serviceWorker } from "./sw";

afterEach(() => vi.unstubAllGlobals());

/** Starts the worker, and returns what asks it for a path. */
function startWorker() {
  const listeners: Record<string, (event: object) => void> = {};
  vi.stubGlobal("self", {
    location: { origin: "https://client" },
    addEventListener: (type: string, listener: (event: object) => void) => {
      listeners[type] = listener;
    },
  });
  serviceWorker({ id: "b", files: ["/", "/assets/b.js"], shell: ["/"], bypass: [] });
  return async (path: string, mode: string) => {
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
}

it("loads a file again after the server answered it with the app's page", async () => {
  const held = new Map<string, Response>();
  vi.stubGlobal("caches", {
    match: async (path: string) => held.get(path)?.clone(),
    open: async () => ({
      put: async (path: string, response: Response) => void held.set(path, response),
    }),
  });
  let answer = new Response("<html>", { headers: { "content-type": "text/html" } });
  vi.stubGlobal("fetch", async () => answer.clone());
  const ask = startWorker();
  expect(await ask("/assets/b.js", "no-cors")).toBe("<html>");
  answer = new Response("code", { headers: { "content-type": "text/javascript" } });
  expect(await ask("/assets/b.js", "no-cors")).toBe("code");
  expect([...held.keys()]).toEqual(["/assets/b.js"]);
});

it("answers with the new page and files when the cache refuses to store them", async () => {
  vi.stubGlobal("caches", {
    match: async (path: string) => (path === "/" ? new Response("old page") : undefined),
    open: async () => ({
      put: async () => {
        throw new DOMException("Entry already exists.", "InvalidAccessError");
      },
    }),
  });
  vi.stubGlobal("fetch", async () => new Response("new"));
  const ask = startWorker();
  expect(await ask("/", "navigate")).toBe("new");
  expect(await ask("/assets/b.js", "no-cors")).toBe("new");
});
