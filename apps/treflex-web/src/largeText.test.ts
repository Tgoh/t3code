import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  type ILargeTextRequest,
  type ILargeTextResult,
  PREVIEW_PAGE_ROWS,
  readFullText,
  textRows,
} from "./largeText";
import { rowTrack } from "./rowTrack";

const bytes = (text: string) => new TextEncoder().encode(text);
const stream = (...parts: readonly Uint8Array<ArrayBuffer>[]) =>
  new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });

describe("readFullText", () => {
  it("shows only whole lines while it downloads", async () => {
    let clock = 0;
    const shown: string[] = [];
    const text = await readFullText(
      stream(bytes("one\ntw"), bytes("o\nthr"), bytes("ee")),
      (soFar) => shown.push(soFar),
      () => (clock += 1_000),
    );
    expect(text).toBe("one\ntwo\nthree");
    expect(shown).toEqual(["one\n", "one\ntwo\n", "one\ntwo\n"]);
  });

  it("keeps a character split between two chunks", async () => {
    const [a, b] = [bytes("é\n").slice(0, 1), bytes("é\n").slice(1)];
    expect(await readFullText(stream(a, b), () => undefined)).toBe("é\n");
  });

  it("reads GBK text", async () => {
    const line = Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4, 0x0a);
    const text = await readFullText(stream(...Array.from({ length: 40 }, () => line)), () => {});
    expect(text).toBe("中文\n".repeat(40));
  });

  it("refuses more lines than a browser can lay out", async () => {
    expect(await readFullText(stream(bytes("\n".repeat(1_200_001))), () => undefined)).toBeNull();
  });
});

describe("textRows", () => {
  it("leaves out the last row of an incomplete text, which may be cut short", () => {
    expect(textRows("a\nb\nc", null, false)).toEqual([["a"], ["b"]]);
    expect(textRows("a\nb\nc\n", null, true)).toEqual([["a"], ["b"], ["c"]]);
    expect(textRows('n,m\n1,"x\ny"\n2,"z', ",", false)).toEqual([
      ["n", "m"],
      ["1", "x\ny"],
    ]);
  });
});

describe("rowTrack", () => {
  it("is true to size until the rows would pass what a browser can lay out", () => {
    expect(rowTrack(100, 290, 29)).toEqual({ Track: 2900, MaxFirst: 90, Scale: 1 });
    const { Track, MaxFirst, Scale } = rowTrack(5_000_000, 290, 29);
    expect(Track).toBe(8_000_000);
    expect(MaxFirst * 29 * Scale).toBeCloseTo(Track - 290);
  });
});

/** Loads the worker against a stand-in scope. */
async function openWorker(input: {
  Response: () => Response;
  Delimiter: "," | "\t" | null;
  SizeBytes?: number;
}) {
  const scope = new EventTarget();
  let settle: ((result: ILargeTextResult) => void) | undefined;
  vi.stubGlobal(
    "self",
    Object.assign(scope, { postMessage: (result: ILargeTextResult) => settle?.(result) }),
  );
  vi.stubGlobal("fetch", async () => input.Response());
  vi.resetModules();
  await import("./largeText.worker");
  const ask = (data: ILargeTextRequest) =>
    new Promise<ILargeTextResult>((resolve) => {
      settle = resolve;
      scope.dispatchEvent(new MessageEvent("message", { data }));
    });
  const opened = await ask({
    Type: "open",
    Src: "http://localhost/file",
    SizeBytes: input.SizeBytes ?? 0,
    AllowLarge: false,
    Delimiter: input.Delimiter,
  });
  return { opened, ask };
}

describe("the large text worker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("indexes a semicolon CSV whose quotes and line breaks cross chunks", async () => {
    const parts = ["\uFEFFName, full;Role\r", '\nDoe, Jane;Engineer\r\nPri"nce;"Writer\r\n', 'x"'];
    const text = parts.join("");
    const { opened, ask } = await openWorker({
      Response: () => new Response(stream(...parts.map(bytes))),
      Delimiter: ",",
    });
    expect(opened).toEqual({
      Type: "ready",
      Count: 3,
      Columns: 2,
      SizeBytes: bytes(text).length,
    });
    expect(await ask({ Type: "page", Index: 0 })).toEqual({
      Type: "page",
      Index: 0,
      Rows: [
        ["Name, full", "Role"],
        ["Doe, Jane", "Engineer"],
        ['Pri"nce', "Writer\r\nx"],
      ],
    });
  });

  it("pages plain text the way splitting it whole does, and copies all of it", async () => {
    const text = `${"a\rb\nc\r\nd\te\n".repeat(PREVIEW_PAGE_ROWS)}last`;
    const { opened, ask } = await openWorker({
      Response: () => new Response(text),
      Delimiter: null,
    });
    const rows = text.split(/\r\n|\n|\r/).map((line) => [line]);
    expect(opened).toMatchObject({ Type: "ready", Count: rows.length });
    const last = Math.floor((rows.length - 1) / PREVIEW_PAGE_ROWS);
    expect(await ask({ Type: "page", Index: 1 })).toMatchObject({
      Rows: rows.slice(PREVIEW_PAGE_ROWS, PREVIEW_PAGE_ROWS * 2),
    });
    expect(await ask({ Type: "page", Index: last })).toMatchObject({ Rows: [["last"]] });
    expect(await ask({ Type: "copy" })).toEqual({ Type: "copy", Text: text });
  });

  it("says why a file can't be shown", async () => {
    const code = async (input: Omit<Parameters<typeof openWorker>[0], "Delimiter">) => {
      const { opened } = await openWorker({ ...input, Delimiter: null });
      return opened.Type === "error" ? opened.Code : opened.Type;
    };
    const ok = () => new Response("text");
    expect(await code({ Response: ok, SizeBytes: 300 * 1024 * 1024 })).toBe("document-too-large");
    expect(await code({ Response: () => new Response("", { status: 404 }) })).toBe(
      "document-unavailable",
    );
    expect(await code({ Response: () => new Response("a\0b") })).toBe("text-binary");
    expect(
      await code({ Response: () => new Response("cut", { headers: { "Content-Length": "9" } }) }),
    ).toBe("text-download-incomplete");
    expect(await code({ Response: () => new Response("x".repeat(1024 * 1024 + 2)) })).toBe(
      "text-line-too-long",
    );
  });
});
