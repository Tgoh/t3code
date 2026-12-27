import { EXTENSION_TO_FILE_FORMAT } from "@pierre/diffs";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import {
  createEffect,
  createSignal,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import { DocumentFrame } from "./DocumentFrame";
import Environment from "./Environment";
import { createPositionMemory, isSelectAllKey } from "./filePreview";
import { NOTICE, SourceView } from "./fileSurface";
import { Markdown } from "./Markdown";
import type { NotebookCell, OfficeWorkerResult } from "./officeStock";
import { wordWrap } from "./Settings";
import { Button } from "./ui/Button";

// Follows apps/web/src/components/files/NotebookPreview.tsx.

const CELLS_SHOWN = 20;
const MAX_SOURCE_HEIGHT = 360;
const MAX_PRELOADED_OUTPUTS = 16;
const UNMEASURED_OUTPUT_HEIGHT = 80;

interface INotebookPosition {
  /** How many cells were shown. */
  Shown: number;
  Cell: number;
  /** Pixels past the top of the cell. */
  Offset: number;
}

const positions = createPositionMemory<INotebookPosition>();

const FORMAT_TO_EXTENSION = new Map<string, string>();
for (const [extension, format] of Object.entries(EXTENSION_TO_FILE_FORMAT)) {
  if (format && !FORMAT_TO_EXTENSION.has(format)) FORMAT_TO_EXTENSION.set(format, extension);
}

/** A name whose extension picks the cell's highlighting. */
function cellFileName(kind: NotebookCell["kind"], language: string): string {
  if (kind !== "code") return "cell.txt";
  const normalized = language.toLowerCase();
  if (/^c\+\+\d*$/.test(normalized)) return "cell.cpp";
  if (normalized === "c#") return "cell.cs";
  if (normalized === "f#") return "cell.fs";
  return `cell.${FORMAT_TO_EXTENSION.get(normalized) ?? normalized}`;
}

function CellSource(props: { name: string; text: string }) {
  const environment = useProvider(Environment);
  const wrap = useSelect(wordWrap, environment);
  const [height, setHeight] = createSignal(
    untrack(() => Math.min(MAX_SOURCE_HEIGHT, props.text.split("\n", 18).length * 20 + 16)),
  );
  // Wrapped code changes height with the panel's width, which draws nothing again.
  let drawn: HTMLElement | undefined;
  const observer = new ResizeObserver(() => {
    const measured = Math.ceil(drawn!.getBoundingClientRect().height);
    if (measured > 0) setHeight(Math.min(MAX_SOURCE_HEIGHT, measured));
  });
  onCleanup(() => observer.disconnect());
  const follow = (node: HTMLElement) => {
    if (node === drawn) return;
    observer.disconnect();
    drawn = node;
    observer.observe(node);
  };
  return (
    <div class="flex min-h-0 flex-col" style={{ height: `${height()}px` }}>
      <SourceView
        name={props.name}
        text={props.text}
        wrap={wrap()}
        revealLine={null}
        revealId={0}
        revealedId={0}
        onRevealed={() => undefined}
        positionKey={null}
        onRendered={follow}
      />
    </div>
  );
}

function OutputText(props: { text: string }) {
  return (
    <pre class="overflow-x-auto p-4 text-xs break-words whitespace-pre-wrap">{props.text}</pre>
  );
}

function OutputImage(props: { src: string; alt: string; fallback: string | undefined }) {
  const [failed, setFailed] = createSignal(false);
  return (
    <Show
      when={failed() && props.fallback?.trim() ? props.fallback : null}
      fallback={
        <img
          src={props.src}
          alt={props.alt}
          loading="lazy"
          class="max-h-96 max-w-full object-contain p-4"
          onError={() => setFailed(true)}
        />
      }
    >
      {(text) => <OutputText text={text()} />}
    </Show>
  );
}

/** Which HTML outputs have a frame, and the last height of those that had one. */
interface IFrames {
  Mounted: ReadonlySet<string>;
  Heights: ReadonlyMap<string, number>;
}

const outputKey = (node: Element) => node.getAttribute("data-notebook-output")!;

/** Gives each output on screen a frame, and preloads those just past it while few are open. */
function observeOutputs(root: HTMLElement, onChange: (change: IFrames) => void): () => void {
  const inView = new Set<Element>();
  const nearby = new Set<Element>();
  let active = new Set<Element>();
  const track = (candidates: Set<Element>) => (entries: IntersectionObserverEntry[]) => {
    for (const entry of entries) {
      if (entry.isIntersecting) candidates.add(entry.target);
      else candidates.delete(entry.target);
    }
    const next = new Set(inView);
    for (const node of nearby) {
      if (next.size >= MAX_PRELOADED_OUTPUTS) break;
      next.add(node);
    }
    const departing = [...active].filter((node) => !next.has(node));
    if (active.size === next.size && departing.length === 0) return;
    active = next;
    onChange({
      Mounted: new Set(Array.from(next, outputKey)),
      Heights: new Map(
        departing
          .map((node) => [outputKey(node), node.clientHeight] as const)
          .filter(([, height]) => height > 0),
      ),
    });
  };
  const observers = [
    new IntersectionObserver(track(inView), { root }),
    new IntersectionObserver(track(nearby), { root, rootMargin: "160px" }),
  ];
  for (const node of root.querySelectorAll("[data-notebook-output]"))
    for (const observer of observers) observer.observe(node);
  return () => {
    for (const observer of observers) observer.disconnect();
  };
}

const cellsOf = (root: HTMLElement) => root.querySelectorAll("[data-notebook-cell]");

/** A saved notebook, which is untrusted: nothing in it runs, loads or acts. */
export default function NotebookView(props: {
  notebook: Extract<OfficeWorkerResult, { type: "notebook" }>;
  sizeBytes: number;
  positionKey: string;
}) {
  const saved = untrack(() => positions.get(props.positionKey));
  const [shown, setShown] = createSignal(saved?.Shown ?? CELLS_SHOWN);
  const [frames, setFrames] = createSignal<IFrames>({ Mounted: new Set(), Heights: new Map() });
  const cells = () => props.notebook.cells.slice(0, shown());
  const remaining = () => props.notebook.cells.length - shown();
  const htmlOutputs = () =>
    cells().reduce(
      (count, cell) => count + cell.outputs.filter((output) => output.kind === "html").length,
      0,
    );
  let scroller!: HTMLDivElement;

  const save = (count: number) => {
    const { top } = scroller.getBoundingClientRect();
    const nodes = cellsOf(scroller);
    let low = 0;
    let high = nodes.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (nodes[middle]!.getBoundingClientRect().bottom > top) high = middle;
      else low = middle + 1;
    }
    const cell = low < nodes.length ? low : 0;
    positions.set(props.positionKey, {
      Shown: count,
      Cell: cell,
      Offset: top - (nodes[cell]?.getBoundingClientRect().top ?? top),
    });
  };
  onSettled(() => {
    const cell = saved && cellsOf(scroller)[saved.Cell];
    if (!saved || !cell) return;
    scroller.scrollTop +=
      cell.getBoundingClientRect().top - scroller.getBoundingClientRect().top + saved.Offset;
  });
  createEffect(htmlOutputs, (count) => {
    if (count === 0) return;
    return observeOutputs(scroller, (change) =>
      setFrames((held) => ({
        Mounted: change.Mounted,
        Heights: new Map([...held.Heights, ...change.Heights]),
      })),
    );
  });

  return (
    <>
      <div
        role="status"
        class="border-b border-border/60 px-3 py-2 text-xs text-muted-foreground tabular-nums"
      >
        {props.notebook.cells.length.toLocaleString()}{" "}
        {props.notebook.cells.length === 1 ? "cell" : "cells"} · {props.notebook.language} ·{" "}
        {formatAttachmentSize(props.sizeBytes, undefined, undefined)}
      </div>
      <div role="status" class={NOTICE}>
        Saved outputs only. Code is never executed.
      </div>
      <div
        ref={(element: HTMLDivElement) => (scroller = element)}
        class="scrollbar-gutter-both min-h-0 flex-1 overflow-auto"
        onKeyDown={(event) => {
          // A code cell's view answers for itself; this sees fields inside its shadow root too.
          const origin = event.composedPath()[0];
          if (event.defaultPrevented || (origin as Element).matches("input, textarea")) return;
          if (!isSelectAllKey(event, isMacPlatform(navigator.platform))) return;
          event.preventDefault();
          scroller.ownerDocument.getSelection()?.selectAllChildren(scroller);
        }}
        onScroll={() => save(shown())}
      >
        <div tabindex={-1} aria-keyshortcuts="Space Shift+Space" class="min-h-full outline-none">
          <div class="mx-auto max-w-4xl space-y-5 px-5 py-6">
            <For each={cells()}>
              {(cell, index) => (
                <section
                  data-notebook-cell
                  aria-label={`Cell ${index() + 1}`}
                  class="min-w-0 overflow-hidden rounded-md border border-border/60"
                >
                  <div class="border-b border-border/60 bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
                    {cell.kind === "code" ? props.notebook.language : cell.kind} · {index() + 1}
                  </div>
                  <Switch>
                    <Match when={cell.kind === "markdown"}>
                      <div class="px-4 py-3">
                        <Markdown text={cell.source} fromUser={false} inert />
                      </div>
                    </Match>
                    <Match when={cell.source.trim() !== ""}>
                      <CellSource
                        name={cellFileName(cell.kind, props.notebook.language)}
                        text={cell.source}
                      />
                    </Match>
                  </Switch>
                  <For each={cell.outputs}>
                    {(output, outputIndex) => {
                      const key = () => `${index()}-${outputIndex()}`;
                      const height = () => frames().Heights.get(key()) ?? UNMEASURED_OUTPUT_HEIGHT;
                      const mounted = () => frames().Mounted.has(key());
                      return (
                        <Switch>
                          <Match when={output.kind === "html"}>
                            <div
                              data-notebook-output={key()}
                              class="box-content border-t border-border/60"
                              style={{ "min-height": mounted() ? undefined : `${height()}px` }}
                            >
                              <Show when={mounted()}>
                                <DocumentFrame
                                  html={output.text}
                                  title={`Cell ${index() + 1} HTML output`}
                                  estimatedHeight={height()}
                                />
                              </Show>
                            </div>
                          </Match>
                          <Match when={output.kind === "image"}>
                            <div class="border-t border-border/60">
                              <OutputImage
                                src={output.text}
                                alt={`Cell ${index() + 1} output`}
                                fallback={output.fallback}
                              />
                            </div>
                          </Match>
                          <Match when={output.kind === "text"}>
                            <div class="border-t border-border/60">
                              <OutputText text={output.text} />
                            </div>
                          </Match>
                        </Switch>
                      );
                    }}
                  </For>
                </section>
              )}
            </For>
            <Show when={props.notebook.cells.length === 0}>
              <p class="text-sm text-muted-foreground">This notebook is empty.</p>
            </Show>
            <Show when={remaining() > 0}>
              <div class="select-none">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const next = shown() + CELLS_SHOWN;
                    save(next);
                    setShown(next);
                  }}
                >
                  Show more cells ({remaining()} remaining)
                </Button>
              </div>
            </Show>
          </div>
        </div>
      </div>
    </>
  );
}
