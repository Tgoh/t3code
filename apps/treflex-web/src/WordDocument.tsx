import { createEffect, createSignal, For, Match, onSettled, Show, Switch, untrack } from "solid-js";

import { SurfaceLoading } from "./fileSurface";
import { type IPaintPage, type IShowPage, OfficePages, paintPage } from "./OfficePages";
import {
  createWorkerClient,
  layerFont,
  lineHeight,
  startWordWorker,
  type WordLink,
  type WordMethods,
  type WordPageSize,
  type WordSpan,
} from "./officeStock";

// Follows apps/web/src/components/files/office/WordDocument.tsx.

const MAX_PAGES = 1_000;

type IEngine = ReturnType<typeof createWorkerClient<WordMethods>>;

const pageCount = (count: number) => `${count} ${count === 1 ? "page" : "pages"}`;

/** A page's text, transparent over its picture, to select, copy and follow links from. */
function TextLayer(props: {
  engine: IEngine;
  index: number;
  /** Its text is read again when the page is laid out again. */
  page: WordPageSize | undefined;
  onFollow: (link: WordLink) => void;
}) {
  const [spans, setSpans] = createSignal<readonly WordSpan[]>([]);
  createEffect(
    () => props.page,
    () => {
      const controller = new AbortController();
      untrack(() =>
        props.engine.call("text", { index: props.index }, { signal: controller.signal }),
      )
        .then(setSpans)
        .catch(() => undefined);
      return () => controller.abort();
    },
  );
  return (
    <div
      class="absolute inset-0 overflow-hidden whitespace-pre text-transparent select-text selection:bg-primary/30 selection:text-transparent"
      style={{
        "container-type": "inline-size",
        "font-family": layerFont,
        "font-size": "0",
        "line-height": lineHeight,
      }}
    >
      <For each={spans()}>
        {(span) => (
          <>
            <span
              dir={span.dir}
              role={span.link ? "link" : undefined}
              tabindex={span.link ? 0 : undefined}
              aria-label={span.title}
              data-tip={span.title}
              class="absolute origin-top-left"
              style={{
                left: `${span.left * 100}%`,
                top: `${span.top * 100}%`,
                "font-size": `${span.size * 100}cqw`,
                transform: span.transform,
                cursor: span.link ? "pointer" : "text",
              }}
              onClick={(event) => {
                const selecting = event.currentTarget.ownerDocument.getSelection();
                if (span.link && event.button === 0 && (selecting?.isCollapsed ?? true))
                  props.onFollow(span.link);
              }}
              onKeyDown={(event) => {
                if (!span.link || event.key !== "Enter") return;
                event.preventDefault();
                props.onFollow(span.link);
              }}
            >
              {span.text}
            </span>
            <Switch>
              <Match when={span.after === "br"}>
                <br />
              </Match>
              <Match when={span.after === "tab"}>{"\t"}</Match>
            </Switch>
          </>
        )}
      </For>
    </div>
  );
}

export default function WordDocument(props: {
  bytes: ArrayBuffer;
  onDetails: (details: string) => void;
  onError: (cause: unknown) => void;
}) {
  const [pages, setPages] = createSignal<readonly WordPageSize[] | null>(null);
  let engine!: IEngine;
  let closed = false;
  let showPage: IShowPage = () => {};
  /**
   * The last bookmark followed. One not laid out yet is looked up again once the layout ends,
   * unless the reader has scrolled away from `followedAt`.
   */
  let request = 0;
  let laidOut = false;
  let waiting: string | null = null;
  let scrollTop = 0;
  let followedAt = 0;

  const fail = (cause: unknown) => {
    if (!closed) props.onError(cause);
  };
  const lookUp = (name: string) => engine.call("bookmark", { name });
  const arrive = (asked: number, target: Awaited<ReturnType<typeof lookUp>>) => {
    if (target && asked === request && scrollTop === followedAt) showPage(target.index, target.y);
  };

  const open = async (signal: AbortSignal) => {
    const buffer = untrack(() => props.bytes).slice(0);
    const first = await engine.call("open", { bytes: buffer }, { transfer: [buffer], signal });
    if (signal.aborted) return;
    setPages(first.pages);
    props.onDetails(first.loading ? `${first.pages.length}+ pages` : pageCount(first.pages.length));
    laidOut = !first.loading;
    if (laidOut) return;
    // The first pages draw before the rest of the layout takes the worker.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    while (!signal.aborted) {
      const step = await engine.call("layout", undefined, { signal });
      if (!step.done) continue;
      if (step.pages.length > MAX_PAGES) throw new Error("Preview limited to 1,000 pages.");
      setPages(step.pages);
      props.onDetails(pageCount(step.pages.length));
      laidOut = true;
      const name = waiting;
      const asked = request;
      waiting = null;
      if (name !== null) arrive(asked, await lookUp(name));
      return;
    }
  };
  onSettled(() => {
    const controller = new AbortController();
    const worker = startWordWorker();
    engine = createWorkerClient<WordMethods>(worker);
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    void open(controller.signal).catch(fail);
    return () => {
      closed = true;
      controller.abort();
      engine.close();
    };
  });

  const paint: IPaintPage = (index, canvas, scale, signal) =>
    paintPage({
      canvas,
      signal,
      paint: async () => {
        const painted = await engine.call(
          "paint",
          { index, scale, ratio: window.devicePixelRatio || 1 },
          { key: `paint:${index}`, signal },
        );
        void engine
          .call("build", { index: index + 1 }, { key: "build", signal })
          .catch(() => undefined);
        return painted ?? null;
      },
      sendVectors: (bitmaps, options) => engine.call("vectors", bitmaps, options),
    });

  const follow = async (link: WordLink) => {
    if (link.kind === "external") {
      window.open(link.url, "_blank", "noopener,noreferrer");
      return;
    }
    request += 1;
    const asked = request;
    waiting = null;
    followedAt = scrollTop;
    const complete = laidOut;
    let target = await lookUp(link.bookmark);
    if (asked !== request) return;
    if (!target && !laidOut) {
      waiting = link.bookmark;
      return;
    }
    // The layout can end while the lookup waits its turn.
    if (!target && !complete) target = await lookUp(link.bookmark);
    arrive(asked, target);
  };
  return (
    <Show when={pages()} fallback={<SurfaceLoading />}>
      {(held) => (
        <OfficePages
          pages={held()}
          paint={paint}
          noun="Page"
          onReady={(show) => (showPage = show)}
          onScroll={(top) => {
            scrollTop = top;
            if (top === followedAt) return;
            request += 1;
            waiting = null;
          }}
          onError={fail}
          overlay={(index) => (
            <TextLayer
              engine={engine}
              index={index}
              page={held()[index]}
              onFollow={(link) => void follow(link).catch(fail)}
            />
          )}
        />
      )}
    </Show>
  );
}
