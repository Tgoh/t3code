import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { cancelDetachedMedia, LONG_LINE_NOTE, noteLongLines } from "./previewDom";

function codeView(lines: Array<{ text: string; type?: string }>, overflow: "wrap" | "scroll") {
  const container = document.createElement("div");
  const root = container.attachShadow({ mode: "open" });
  const pre = document.createElement("pre");
  pre.dataset.overflow = overflow;
  const gutter = document.createElement("div");
  const content = document.createElement("div");
  lines.forEach((line, index) => {
    const number = document.createElement("div");
    number.dataset.lineIndex = String(index);
    gutter.append(number);
    const row = document.createElement("div");
    row.dataset.line = String(index + 1);
    row.dataset.lineIndex = String(index);
    if (line.type) row.dataset.lineType = line.type;
    row.textContent = line.text;
    content.append(row);
  });
  pre.append(gutter, content);
  root.append(pre);
  const row = (index: number) => content.children[index]!;
  const number = (index: number) => gutter.children[index]!;
  return { container, pre, row, number };
}

describe("a wrapped line too long for screen readers", () => {
  const long = "x".repeat(100_001);

  it("hides the line and leaves a note on its number, and gives both back once it's short or unwrapped", () => {
    const view = codeView([{ text: "short" }, { text: long }], "wrap");
    noteLongLines(view.container);
    expect(view.row(0).getAttribute("aria-hidden")).toBeNull();
    expect(view.number(0).getAttribute("aria-label")).toBeNull();
    expect(view.row(1).getAttribute("aria-hidden")).toBe("true");
    expect(view.number(1).getAttribute("role")).toBe("note");
    expect(view.number(1).getAttribute("aria-label")).toBe(LONG_LINE_NOTE);

    view.pre.dataset.overflow = "scroll";
    noteLongLines(view.container);
    expect(view.row(1).getAttribute("aria-hidden")).toBeNull();
    expect(view.number(1).getAttribute("role")).toBeNull();
    expect(view.number(1).getAttribute("aria-label")).toBeNull();
  });

  it("names a diff line's change before the note", () => {
    const view = codeView([{ text: long, type: "change-addition" }], "wrap");
    noteLongLines(view.container, { "change-addition": "Added" });
    expect(view.number(0).getAttribute("aria-label")).toBe(`Added. ${LONG_LINE_NOTE}`);
  });
});

describe("a closed preview's media", () => {
  afterEach(() => vi.restoreAllMocks());

  it("stops a detached player's download, but leaves one still on the page", async () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    const kept = document.createElement("video");
    kept.src = "/kept.mp4";
    document.body.append(kept);
    const closed = document.createElement("audio");
    closed.src = "/closed.mp3";
    cancelDetachedMedia(kept);
    cancelDetachedMedia(closed);
    await Promise.resolve();
    expect(kept.getAttribute("src")).toBe("/kept.mp4");
    expect(closed.hasAttribute("src")).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
    kept.remove();
  });

  it("stops a detached image's download unless it already finished", async () => {
    const loading = document.createElement("img");
    loading.src = "/loading.png";
    Object.defineProperty(loading, "complete", { value: false });
    const done = document.createElement("img");
    done.src = "/done.png";
    Object.defineProperty(done, "complete", { value: true });
    cancelDetachedMedia(loading);
    cancelDetachedMedia(done);
    await Promise.resolve();
    expect(loading.hasAttribute("src")).toBe(false);
    expect(done.getAttribute("src")).toBe("/done.png");
  });
});
