import type { DiscoveredLocalServer } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { withoutVisit, withTitle, withVisit } from "./browserHistory";
import { configuredServerUrls, pageServers } from "./browserServers";
import { lockedRatio, stepZoom, typeDimension, typedViewport } from "./browserViewport";

describe("a project's recent addresses", () => {
  const HOST = "100.64.0.1";

  it("keeps one entry for a local server, whichever name it was opened by", () => {
    const first = withVisit([], "http://localhost:5173/app", 1, HOST);
    const again = withVisit(first, `http://${HOST}:5173/app`, 2, HOST);
    expect(again).toEqual([{ Url: "http://localhost:5173/app", At: 2 }]);
  });

  it("drops credentials, names a visit by its loaded page, and forgets it", () => {
    const visits = withVisit([], "https://me:secret@example.com/docs", 1, HOST);
    const named = withTitle(visits, { Url: "https://example.com/docs/", Title: " Docs " }, HOST);
    expect(named).toEqual([{ Url: "https://example.com/docs", At: 1, Title: "Docs" }]);
    expect(withoutVisit(named, "https://example.com/docs")).toEqual([]);
  });
});

describe("local servers in an empty tab", () => {
  const server = (port: number, processName: string | null): DiscoveredLocalServer =>
    ({
      host: "localhost",
      port,
      url: `http://localhost:${port}/`,
      processName,
      pid: port,
      terminal: null,
      agent: null,
    }) as unknown as DiscoveredLocalServer;

  it("asks only for local addresses, each once", () => {
    expect(
      configuredServerUrls([
        "http://localhost:3000/a#one",
        "http://localhost:3000/a#two",
        "https://example.com/",
        "not a url",
      ]),
    ).toEqual(["http://localhost:3000/a#one"]);
  });

  it("puts the servers a script names first, at the script's own address", () => {
    const list = { servers: [server(3000, null), server(5000, "vite")] };
    expect(pageServers(list as never, ["http://127.0.0.1:5000/admin"])).toEqual([
      { Name: "vite", Host: "localhost", Port: 5000, Url: "http://127.0.0.1:5000/admin" },
      { Name: "Listening", Host: "localhost", Port: 3000, Url: "http://localhost:3000/" },
    ]);
  });
});

describe("a tab's size", () => {
  const phone = { width: 400, height: 800 };

  it("moves the other dimension with a locked ratio, and refuses a size out of range", () => {
    const typed = typeDimension(null, phone, "width", "500", 0.5);
    expect(typed).toEqual({ Width: "500", Height: "1000", Axis: "width" });
    expect(typedViewport(typed, phone, 0.5)).toEqual({ width: 500, height: 1000 });
    expect(typedViewport(typeDimension(null, phone, "width", "5", null), phone, null)).toBeNull();
  });

  it("keeps the ratio through rounding, and takes a new one from a size set elsewhere", () => {
    const sized = (width: number, height: number) => ({ _tag: "freeform" as const, width, height });
    expect(lockedRatio(1.5, sized(1001, 667))).toBe(1.5);
    expect(lockedRatio(1.5, sized(400, 800))).toBe(0.5);
    expect(lockedRatio(1.5, { _tag: "fill" })).toBeNull();
  });

  it("steps through the zoom levels and stops at the ends", () => {
    expect(stepZoom(1, 1)).toBeGreaterThan(1);
    expect(stepZoom(1, 0)).toBe(1);
    const least = [...Array(20)].reduce((zoom) => stepZoom(zoom, -1), 1 as never);
    expect(stepZoom(least, -1)).toBe(least);
  });
});
