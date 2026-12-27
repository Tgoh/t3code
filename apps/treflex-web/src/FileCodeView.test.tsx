import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { describe, expect, it, vi } from "vite-plus/test";

import FileCodeView from "./FileCodeView";

const LINES = 400;
const ROW_HEIGHT = 40;
const PADDING = 8;
const view = vi.hoisted(() => ({ scroll: 0, scrollTo: [] as unknown[] }));

vi.mock("@pierre/diffs", () => ({
  CodeView: class {
    setup(element: HTMLElement) {
      view.scroll = 0;
      const container = document.createElement("diffs-container");
      const root = container.attachShadow({ mode: "open" });
      for (let line = 1; line <= LINES; line += 1) {
        const row = document.createElement("div");
        row.dataset.line = String(line);
        row.getBoundingClientRect = () => {
          const top = PADDING + (line - 1) * ROW_HEIGHT - view.scroll;
          return { top, bottom: top + ROW_HEIGHT } as DOMRect;
        };
        root.append(row);
      }
      element.append(container);
    }
    setItems() {}
    setOptions() {}
    render() {}
    cleanUp() {}
    scrollTo(target: unknown) {
      view.scrollTo.push(target);
    }
  },
}));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
vi.mock("./codeHighlighter", () => ({ THEME_NAMES: { light: "light", dark: "dark" } }));
vi.mock("./diffWorkers", () => ({
  acquireDiffWorkers: () => ({ pool: {}, release: () => undefined }),
  followScheme: () => Promise.resolve(),
}));

const text = Array.from({ length: LINES }, (_, index) => `line ${index + 1}`).join("\n");

function open(
  positionKey: string,
  options: { wrap?: boolean; revealLine?: number | null; revealId?: number } = {},
) {
  view.scrollTo = [];
  const host = document.createElement("div");
  const dispose = render(
    () => (
      <FileCodeView
        name="many-lines.txt"
        text={text}
        wrap={options.wrap ?? true}
        scheme="dark"
        positionKey={positionKey}
        revealLine={options.revealLine ?? null}
        revealId={options.revealId ?? 0}
        revealedId={options.revealLine ? null : 0}
        onRevealed={() => undefined}
      />
    ),
    host,
  );
  flush();
  const scroller = host.firstElementChild as HTMLElement;
  const readerScrolls = (to: number) => {
    scroller.dispatchEvent(new WheelEvent("wheel"));
    flush();
    view.scroll = to;
  };
  return { dispose, readerScrolls };
}

const restoredTo = (lineNumber: number, offset: number) => ({
  type: "line",
  id: "file",
  lineNumber,
  align: "start",
  offset,
});

describe("a reopened file preview", () => {
  it("shows the same line at the same place however often it's reopened", () => {
    const first = open("drift");
    first.readerScrolls(PADDING + 99 * ROW_HEIGHT + 12);
    first.dispose();
    for (let reopen = 0; reopen < 5; reopen += 1) {
      const again = open("drift");
      expect(view.scrollTo).toEqual([restoredTo(100, -12)]);
      view.scroll = PADDING + 99 * ROW_HEIGHT + 12;
      again.readerScrolls(view.scroll);
      again.dispose();
    }
  });

  it("keeps the padding above line 1 at the top of the file", () => {
    const first = open("top");
    first.readerScrolls(0);
    first.dispose();
    open("top").dispose();
    expect(view.scrollTo).toEqual([restoredTo(1, PADDING)]);
  });

  it("keeps its old position when closed before the reader moves", () => {
    const first = open("early");
    first.readerScrolls(PADDING + 199 * ROW_HEIGHT + 30);
    first.dispose();
    open("early").dispose();
    open("early").dispose();
    expect(view.scrollTo).toEqual([restoredTo(200, -30)]);
  });

  it("drops the offset into a line once wrapping changes", () => {
    const first = open("wrap", { wrap: true });
    first.readerScrolls(PADDING + 49 * ROW_HEIGHT + 25);
    first.dispose();
    open("wrap", { wrap: false }).dispose();
    expect(view.scrollTo).toEqual([restoredTo(50, 0)]);
  });

  it("reveals a linked line over the saved position", () => {
    const first = open("link");
    first.readerScrolls(PADDING + 99 * ROW_HEIGHT);
    first.dispose();
    open("link", { revealLine: 300, revealId: 1 }).dispose();
    expect(view.scrollTo).toEqual([{ type: "line", id: "file", lineNumber: 300, align: "center" }]);
  });
});
