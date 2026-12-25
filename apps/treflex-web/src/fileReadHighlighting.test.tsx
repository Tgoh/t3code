import type { DiffsStreamTokenizer, ThemedToken } from "@pierre/diffs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  CHUNK_END_ATTRIBUTE,
  FILE_READ_CHUNK_SIZE,
  type HighlightedChunk,
  highlightFileRead,
} from "./fileReadHighlighting";

let frames: FrameRequestCallback[] = [];
let observers: { callback: IntersectionObserverCallback; watched: Set<Element> }[] = [];

beforeEach(() => {
  frames = [];
  observers = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames = [];
  });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      readonly watched = new Set<Element>();
      constructor(callback: IntersectionObserverCallback) {
        observers.push({ callback, watched: this.watched });
      }
      observe(target: Element) {
        this.watched.add(target);
      }
      unobserve(target: Element) {
        this.watched.delete(target);
      }
      disconnect() {
        this.watched.clear();
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function drain() {
  for (let round = 0; round < 6; round++) await Promise.resolve();
}

async function runFrames() {
  while (frames.length > 0) {
    const pending = frames;
    frames = [];
    for (const frame of pending) frame(0);
    await drain();
  }
}

function scrollIntoView(chunk: Element) {
  const observer = observers[0]!;
  observer.callback(
    [{ target: chunk, isIntersecting: true } as unknown as IntersectionObserverEntry],
    observer as unknown as IntersectionObserver,
  );
}

function fakeTokenizer(misread: string) {
  const enqueued: string[] = [];
  const tokenizer = {
    enqueue(text: string) {
      enqueued.push(text);
      const stable: ThemedToken[] = [];
      for (const line of text.slice(0, -1).split("\n")) {
        stable.push({ content: line === misread ? "?" : line, offset: 0, color: "#c00" });
        stable.push({ content: "\n", offset: 0 });
      }
      return { recall: 0, stable, unstable: [] };
    },
    dispose: vi.fn(),
  };
  return {
    enqueued,
    tokenizer: tokenizer as unknown as DiffsStreamTokenizer,
    dispose: tokenizer.dispose,
  };
}

function excerptRoot(lines: ReadonlyArray<string>) {
  const root = document.createElement("div");
  for (let start = 0; start < lines.length; start += FILE_READ_CHUNK_SIZE) {
    const chunk = document.createElement("div");
    chunk.setAttribute(
      CHUNK_END_ATTRIBUTE,
      String(Math.min(lines.length, start + FILE_READ_CHUNK_SIZE)),
    );
    root.append(chunk);
  }
  return root;
}

describe("highlightFileRead", () => {
  it("highlights the first chunk at once and each later one as it scrolls into view", async () => {
    const lines = Array.from({ length: 60 }, (_, index) => `line ${index}`);
    const root = excerptRoot(lines);
    const fake = fakeTokenizer("line 30");
    let shown: ReadonlyArray<HighlightedChunk> = [];
    highlightFileRead({
      root,
      lines,
      tokenizer: Promise.resolve(fake.tokenizer),
      onChunks: (chunks) => {
        shown = chunks;
      },
    });
    await drain();
    await runFrames();
    expect(shown).toHaveLength(1);
    expect(shown[0]![0]).toEqual([{ content: "line 0", offset: 0, color: "#c00" }]);

    scrollIntoView(root.children[2]!);
    await runFrames();
    expect(shown).toHaveLength(3);
    expect(fake.enqueued).toHaveLength(3);
    expect(shown[1]![30 - FILE_READ_CHUNK_SIZE]).toBeUndefined();
    expect(shown[2]![60 - 2 * FILE_READ_CHUNK_SIZE - 1]).toEqual([
      { content: "line 59", offset: 0, color: "#c00" },
    ]);
    expect(fake.dispose).toHaveBeenCalledOnce();
  });

  it("leaves a file with no syntax plain, and disposes a tokenizer that arrives after the stop", async () => {
    const lines = ["a", "b"];
    const onChunks = vi.fn();
    highlightFileRead({
      root: excerptRoot(lines),
      lines,
      tokenizer: Promise.resolve(null),
      onChunks,
    });
    await drain();
    await runFrames();
    expect(onChunks).not.toHaveBeenCalled();
    expect(observers[0]!.watched.size).toBe(0);

    const fake = fakeTokenizer("");
    const stop = highlightFileRead({
      root: excerptRoot(lines),
      lines,
      tokenizer: Promise.resolve(fake.tokenizer),
      onChunks,
    });
    stop();
    await drain();
    await runFrames();
    expect(onChunks).not.toHaveBeenCalled();
    expect(fake.dispose).toHaveBeenCalledOnce();
  });
});
