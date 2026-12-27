import { createSignal, onSettled, Show, untrack } from "solid-js";

import { SurfaceAction } from "./FileHeader";
import { SUBHEADER, SurfaceLoading } from "./fileSurface";
import { ChevronLeft, ChevronRight } from "./icons";
import { type IPaintPage, type IShowPage, OfficePages, paintPage } from "./OfficePages";
import {
  createWorkerClient,
  type SlideMethods,
  type SlideSummary,
  startSlideWorker,
} from "./officeStock";

// Follows apps/web/src/components/files/office/Presentation.tsx.

const MAX_SLIDES = 500;

export default function Presentation(props: {
  bytes: ArrayBuffer;
  onDetails: (details: string) => void;
  onError: (cause: unknown) => void;
}) {
  const [slides, setSlides] = createSignal<readonly SlideSummary[] | null>(null);
  const [current, setCurrent] = createSignal(0);
  const [failed, setFailed] = createSignal<ReadonlySet<number>>(new Set());
  let engine!: ReturnType<typeof createWorkerClient<SlideMethods>>;
  let closed = false;
  let showPage: IShowPage = () => {};

  const fail = (cause: unknown) => {
    if (!closed) props.onError(cause);
  };
  const open = async (signal: AbortSignal) => {
    const bytes = untrack(() => props.bytes).slice(0);
    const opened = await engine.call("open", { bytes }, { transfer: [bytes], signal });
    if (opened.length === 0 || opened.length > MAX_SLIDES)
      throw new Error("Preview limited to presentations with 1 to 500 slides.");
    setSlides(opened);
    props.onDetails(`${opened.length} ${opened.length === 1 ? "slide" : "slides"}`);
  };
  onSettled(() => {
    const controller = new AbortController();
    const worker = startSlideWorker();
    engine = createWorkerClient<SlideMethods>(worker);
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
        const result = await engine.call(
          "paint",
          { index, density: (window.devicePixelRatio || 1) * scale },
          { key: `slide:${index}`, signal },
        );
        if (result.kind === "cancelled") return null;
        setFailed((held) => {
          if (held.has(index) === (result.kind === "failed")) return held;
          const next = new Set(held);
          if (result.kind === "failed") next.add(index);
          else next.delete(index);
          return next;
        });
        return result.kind === "painted" ? result : null;
      },
      sendVectors: (bitmaps, options) => engine.call("vectors", bitmaps, options),
    });
  const select = (index: number) => {
    setCurrent(index);
    showPage(index);
  };
  return (
    <Show when={slides()} fallback={<SurfaceLoading />}>
      {(held) => (
        <>
          <div class={SUBHEADER}>
            <SurfaceAction
              label="Previous slide"
              disabled={current() === 0}
              onPress={() => select(current() - 1)}
            >
              <ChevronLeft class="size-3.5" />
            </SurfaceAction>
            <span class="flex-1 text-center text-xs tabular-nums" aria-live="polite">
              {`Slide ${current() + 1} of ${held().length}`}
            </span>
            <SurfaceAction
              label="Next slide"
              disabled={current() + 1 >= held().length}
              onPress={() => select(current() + 1)}
            >
              <ChevronRight class="size-3.5" />
            </SurfaceAction>
          </div>
          <OfficePages
            pages={held()}
            paint={paint}
            noun="Slide"
            onReady={(show) => (showPage = show)}
            onPageChange={setCurrent}
            onError={fail}
            overlay={(index) => (
              <>
                <Show when={held()[index]?.hidden}>
                  <div class="pointer-events-none absolute inset-0 bg-white/50" />
                </Show>
                <Show when={failed().has(index)}>
                  <p
                    role="status"
                    class="absolute inset-0 flex items-center justify-center bg-background/80 p-4 text-xs text-foreground"
                  >
                    This slide could not be drawn.
                  </p>
                </Show>
              </>
            )}
            footer={(index) => {
              const slide = () => held()[index];
              return (
                <Show when={slide()?.hidden || slide()?.notes}>
                  <div class="space-y-1 text-xs text-muted-foreground">
                    <Show when={slide()?.hidden}>
                      <p>Hidden slide</p>
                    </Show>
                    <Show when={slide()?.notes}>
                      {(notes) => (
                        <p
                          role="note"
                          aria-label="Speaker notes"
                          class="wrap-break-word whitespace-pre-wrap select-text"
                        >
                          {notes()}
                        </p>
                      )}
                    </Show>
                  </div>
                </Show>
              );
            }}
          />
        </>
      )}
    </Show>
  );
}
