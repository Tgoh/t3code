import type { DiscoveredLocalServer } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  floatLayout,
  type IFloatGesture,
  type IFloatStage,
  stepGesture,
} from "./browserFloatLayout";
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

describe("the player over the chat", () => {
  const source = { width: 1280, height: 800 };
  const on = (width: number, height: number): IFloatStage => ({
    stage: { width, height },
    padding: 20,
    maxChatWidth: 768,
    minChatWidth: 640,
    maxPreviewWidth: 1152,
    composerHeight: 132,
    card: null,
  });
  const chatOf = ({ stage }: IFloatStage, { Lane }: ReturnType<typeof floatLayout>) => {
    const width = Lane.LaneWidth ?? stage.width;
    const left = stage.width / 2 + Lane.Shift - width / 2;
    return { left, right: left + width };
  };

  it("starts in the corner of a wide window with the chat moved clear of it", () => {
    const wide = on(1184, 848);
    const layout = floatLayout({ width: null, place: null, source }, wide);
    expect(layout.Frame).toEqual({ x: 852, y: 636, width: 320, height: 200 });
    expect(chatOf(wide, layout).right).toBeLessThanOrEqual(852 - 12);
  });

  it("starts at the top on a phone, where the chat can't move clear of it", () => {
    const layout = floatLayout({ width: null, place: null, source }, on(390, 792));
    expect(layout.Lane).toEqual({ Shift: 0, LaneWidth: 350, Preview: null });
    expect(layout.Frame).toEqual({ x: 58, y: 12, width: 320, height: 200 });
  });

  it("keeps a wide HTML preview clear of a player on either side", () => {
    const previewAt = (x: number) =>
      floatLayout({ width: 240, place: { x, y: 200 }, source }, on(1600, 900)).Lane.Preview;
    expect(previewAt(12)).toEqual({ Offset: -152, Width: 1152 });
    expect(previewAt(1348)).toEqual({ Offset: -232, Width: 1152 });
  });

  it("never covers the message box, wherever it's dragged and however wide", () => {
    for (const [width, height] of [
      [390, 792],
      [390, 460],
      [700, 700],
      [940, 800],
      [1184, 848],
    ] as const)
      for (const size of [null, 240, 420, 900])
        for (const x of [0, width / 3, width])
          for (const y of [0, height / 2, height]) {
            const stage = on(width, height);
            const layout = floatLayout({ width: size, place: { x, y }, source }, stage);
            const { Frame } = layout;
            const chat = chatOf(stage, layout);
            const beside = Frame.x >= chat.right || Frame.x + Frame.width <= chat.left;
            const above = Frame.y + Frame.height <= height - 132;
            expect(beside || above, JSON.stringify({ width, height, size, x, y, Frame })).toBe(
              true,
            );
          }
  });

  it("keeps the page's shape and its far corner through a resize", () => {
    const press = { pointerId: 1, pointerType: "mouse", clientX: 852, clientY: 636 };
    const gesture: IFloatGesture = {
      Press: press,
      Frame: { x: 852, y: 636, width: 320, height: 200 },
      Direction: "northwest",
      Source: source,
      Moved: false,
    };
    const move = { ...press, clientX: 692, clientY: 536, buttons: 1 } as PointerEvent;
    const { stage } = on(1184, 848);
    expect(stepGesture(gesture, move, stage)).toEqual({ x: 692, y: 536, width: 480, height: 300 });
    expect(stepGesture(gesture, { ...move, buttons: 0 }, stage)).toBe("end");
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
