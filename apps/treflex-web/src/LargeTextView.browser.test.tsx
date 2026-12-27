import { render } from "@solidjs/web";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";

import "./index.css";
import { type ICopySource, LargeTextView } from "./LargeTextView";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

const LINES = 400_000;
const line = (number: number) =>
  `line ${number}${number % 3 === 0 ? " that is long enough to wrap in a view this narrow" : ""}`;

let shared: string | null = null;
const wholeText = () =>
  (shared ??= Array.from({ length: LINES }, (_, index) => `${line(index + 1)}\n`).join(""));

function blobUrl(text: string) {
  const url = URL.createObjectURL(new Blob([text]));
  cleanups.push(() => URL.revokeObjectURL(url));
  return url;
}

function mount(input: { src: string; text: string; sizeBytes?: number; positionKey?: string }) {
  const host = document.createElement("div");
  host.style.cssText = "display:flex;flex-direction:column;width:300px;height:400px";
  document.body.append(host);
  const [reveal, setReveal] = createSignal<{ Line: number; Id: number } | null>(null);
  const [revealed, setRevealed] = createSignal<number | null>(null);
  const [shown, setShown] = createSignal(true);
  const copy: ICopySource = { current: null };
  const onRetry = vi.fn();
  cleanups.push(
    render(
      () => (
        <Show when={shown()}>
          <LargeTextView
            name="long.log"
            text={input.text}
            src={input.src}
            sizeBytes={input.sizeBytes ?? 0}
            delimiter={null}
            wrap
            local={false}
            copy={copy}
            onRetry={onRetry}
            revealLine={reveal()?.Line ?? null}
            revealId={reveal()?.Id ?? 0}
            revealedId={revealed()}
            onRevealed={setRevealed}
            positionKey={input.positionKey ?? null}
          />
        </Show>
      ),
      host,
    ),
  );
  flush();
  return { host, copy, onRetry, setReveal, setShown };
}

const scroller = () => document.querySelector<HTMLElement>("[role=region]")!;
/** The row at the top of the view, and how far its top is above it. */
function top() {
  const edge = scroller().getBoundingClientRect().top;
  const row = [...document.querySelectorAll<HTMLElement>("[data-preview-row]")].find(
    (element) => element.getBoundingClientRect().bottom > edge + 0.5,
  )!;
  return {
    Row: Number(row.dataset.previewRow),
    Into: Math.round(edge - row.getBoundingClientRect().top),
  };
}
const rowText = (row: number) =>
  document.querySelector<HTMLElement>(`[data-preview-row="${row}"]`)?.innerText ?? "";
const press = (key: string) =>
  scroller().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const wheel = (deltaY: number) =>
  scroller().dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
const indexed = () =>
  vi.waitFor(() => expect(document.body.innerText).toContain("400,000 lines"), 10_000);

it("scrolls a long file by its rows' own height, up to its last line and back", async () => {
  mount({ src: blobUrl(wholeText()), text: "line 1\n" });
  await indexed();
  const endShown = () =>
    vi.waitFor(() => {
      const last = document.querySelector<HTMLElement>(`[data-preview-row="${LINES - 1}"]`)!;
      expect(last.innerText).toContain(line(LINES));
      const { bottom } = scroller().getBoundingClientRect();
      expect(Math.abs(last.getBoundingClientRect().bottom - bottom)).toBeLessThan(2);
    });
  press("End");
  await endShown();

  // Out of the last screenful, where the track is no longer true to the rows' height.
  const watched = top().Row;
  const y = () =>
    document.querySelector(`[data-preview-row="${watched}"]`)!.getBoundingClientRect().top;
  const before = y();
  for (let step = 0; step < 4; step += 1) wheel(-60);
  // Steps go by the top row's height, so rows of mixed heights leave them slightly out.
  expect(Math.abs(y() - before - 240)).toBeLessThan(24);

  press("Home");
  await vi.waitFor(() => expect(top()).toEqual({ Row: 0, Into: 0 }));
});

it("goes to a line past the part already here once the file is indexed", async () => {
  const { setReveal } = mount({ src: blobUrl(wholeText()), text: "line 1\nline 2\n" });
  setReveal({ Line: 300_000, Id: 1 });
  flush();
  await vi.waitFor(() => {
    expect(rowText(299_999)).toContain(line(300_000));
    const row = document.querySelector(`[data-preview-row="299999"]`)!.getBoundingClientRect();
    const view = scroller().getBoundingClientRect();
    expect(Math.abs((row.top + row.bottom) / 2 - (view.top + view.bottom) / 2)).toBeLessThan(2);
  }, 10_000);
});

it("comes back to the row it was left at", async () => {
  const { setShown } = mount({
    src: blobUrl(wholeText()),
    text: "line 1\n",
    positionKey: "kept",
  });
  await indexed();
  press("End");
  await vi.waitFor(() => expect(rowText(LINES - 1)).toContain(line(LINES)));
  for (let step = 0; step < 20; step += 1) wheel(-137);
  await vi.waitFor(() => expect(rowText(top().Row)).toContain(line(top().Row + 1)));
  const left = top();
  setShown(false);
  flush();
  expect(document.querySelector("[data-preview-row]")).toBeNull();
  setShown(true);
  flush();
  await indexed();
  await vi.waitFor(() => {
    expect(top().Row).toBe(left.Row);
    expect(Math.abs(top().Into - left.Into)).toBeLessThan(2);
  });
});

it("asks before a file over the limit, then loads and copies it", async () => {
  const { copy } = mount({
    src: blobUrl("one\ntwo\n"),
    text: "one\n",
    sizeBytes: 300 * 1024 * 1024,
  });
  const button = await vi.waitFor(() => {
    expect(document.body.innerText).toContain("This file is too large to preview.");
    return [...document.querySelectorAll("button")].find((item) =>
      item.innerText.includes("Load anyway"),
    )!;
  });
  button.click();
  await vi.waitFor(() => expect(document.body.innerText).toContain("2 lines"));
  expect(await copy.current!()).toBe("one\ntwo\n");
});

it("says a file is gone, and offers to try again", async () => {
  const url = URL.createObjectURL(new Blob(["x"]));
  URL.revokeObjectURL(url);
  const { copy, onRetry } = mount({ src: url, text: "one\n" });
  const button = await vi.waitFor(() => {
    expect(document.body.innerText).toContain("Could not read this file.");
    return document.querySelector("button")!;
  });
  await expect(copy.current!()).rejects.toThrow();
  button.click();
  expect(onRetry).toHaveBeenCalledOnce();
});
