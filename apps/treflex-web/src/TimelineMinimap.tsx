import { createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { isCompactPrompt } from "./compaction";
import { ChevronDown, ChevronUp } from "./icons";
import {
  hitStrip,
  markCount,
  markOf,
  messageAt,
  MINIMAP_MIN_MESSAGES,
  minimapPlace,
  type IMinimapPlace,
  railHeight,
  samePlace,
  topPercent,
  turnPreview,
} from "./minimap";
import OpenThread, { isRowVisible, timelineItem } from "./OpenThread";
import { repeatsAnswer } from "./timelineLayout";
import { Button } from "./ui/Button";

const MARK =
  "pointer-events-none absolute left-0 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full transition-transform duration-150 after:absolute after:inset-0 after:rounded-full after:bg-foreground/55 after:opacity-0 after:transition-opacity after:duration-150 data-in-view:after:opacity-100";
/** By how far a mark is from the pointed-at one. */
const MARK_SCALES = ["scale-x-100", "scale-x-[0.667]", "scale-x-[0.417]"];

const ARROW =
  "absolute left-1 z-10 inline-flex -translate-x-1/2 opacity-0 transition-opacity duration-150 hover:opacity-100 has-focus-visible:opacity-100";

const sameIds = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((id, index) => id === right[index]);

const finePointer = () => window.matchMedia("(pointer: fine)").matches;

interface IGeometry {
  Height: number;
  /** From the scroller's edge to the messages. */
  Gutter: number;
  /** From the scroller's edge to this element, which its padding insets. */
  Inset: number;
}

// Follows apps/web/src/components/chat/TimelineMinimap.tsx, and refreshMinimap in MessagesTimeline.tsx.
/**
 * A mark for each message of the thread's, down the timeline's left edge, for jumping between them.
 * It goes in the scroller, so that a wheel over it scrolls the timeline.
 */
export function TimelineMinimap(props: {
  ids: readonly string[];
  scroller: () => HTMLElement;
  content: () => HTMLElement;
  onSelect: (id: string) => void;
  onStep: (direction: "previous" | "next") => void;
}) {
  const threadState = useEntity(useProvider(OpenThread));
  const itemAt = (id: string) => timelineItem(threadState(), id);
  const messages = createMemo<readonly string[]>(
    () => {
      const ids = props.ids;
      return untrack(() =>
        ids.filter((id) => {
          const item = itemAt(id);
          return (
            item?.type === "user_message" &&
            isRowVisible(threadState(), id) &&
            !isCompactPrompt(item) &&
            !repeatsAnswer(item, itemAt, ids, () => ids)
          );
        }),
      );
    },
    { equals: sameIds },
  );
  const indices = createMemo(() => new Map(messages().map((id, index) => [id, index])));

  const [geometry, setGeometry] = createSignal<IGeometry | null>(null, {
    equals: (left, right) =>
      left?.Height === right?.Height &&
      left?.Gutter === right?.Gutter &&
      left?.Inset === right?.Inset,
  });
  const [place, setPlace] = createSignal<IMinimapPlace | null>(null, { equals: samePlace });
  const [atEnd, setAtEnd] = createSignal(false);
  const [pointed, setPointed] = createSignal<number | null>(null);
  let root!: HTMLDivElement;

  const refresh = () => {
    const scroller = props.scroller();
    const top = scroller.getBoundingClientRect().top;
    const rendered = [
      ...props.content().querySelectorAll<HTMLElement>("[data-user-message]"),
    ].filter((element) => indices().has(element.dataset.userMessage!));
    const first = rendered[0];
    if (first === undefined) setPlace(null);
    else
      setPlace(
        minimapPlace(
          rendered.map((element) => {
            const box = element.getBoundingClientRect();
            return { Top: box.top - top, Bottom: box.bottom - top };
          }),
          indices().get(first.dataset.userMessage!)!,
          scroller.clientHeight,
        ),
      );
    setAtEnd(-scroller.scrollTop <= 1);
  };
  const measure = () => {
    const scroller = props.scroller();
    const left = scroller.getBoundingClientRect().left;
    setGeometry({
      Height: scroller.clientHeight,
      Gutter: props.content().getBoundingClientRect().left - left,
      Inset: root.getBoundingClientRect().left - left,
    });
  };
  const strip = createMemo(() => {
    const held = geometry();
    return held === null ? null : hitStrip(held.Gutter);
  });
  const shown = createMemo(
    () =>
      messages().length >= MINIMAP_MIN_MESSAGES &&
      strip() !== null &&
      (strip()!.Persistent || finePointer()),
  );
  onSettled(() => {
    const scroller = props.scroller();
    const update = () => {
      measure();
      if (untrack(shown)) untrack(refresh);
    };
    const onScroll = () => {
      if (untrack(shown)) untrack(refresh);
    };
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    observer.observe(props.content());
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", onScroll);
    };
  });

  const height = () => railHeight(messages().length, geometry()?.Height ?? 0);
  const marks = () => markCount(messages().length, height());
  const active = () => {
    const held = pointed();
    return held !== null && held < messages().length ? held : null;
  };
  const activeMark = () => {
    const held = active();
    return held === null ? null : markOf(held, messages().length, marks());
  };
  const inView = (mark: number) => {
    const held = place();
    if (held === null) return false;
    const of = (message: number) => markOf(message, messages().length, marks());
    return mark >= of(held.First) && mark <= of(held.Last);
  };
  const scaleOf = (mark: number) => {
    const held = activeMark();
    return MARK_SCALES[held === null ? 3 : Math.abs(mark - held)] ?? "scale-x-[0.333]";
  };
  const preview = createMemo(() => {
    const held = active();
    return held === null ? null : turnPreview(props.ids, itemAt, messages()[held]!);
  });
  const current = () => place()?.Current ?? null;
  const canStep = (direction: "previous" | "next") => {
    const held = current();
    if (held === null) return false;
    return direction === "previous" ? held > 0 : !atEnd() && held < messages().length - 1;
  };
  const underPointer = (event: MouseEvent & { currentTarget: HTMLElement }) => {
    const box = event.currentTarget.getBoundingClientRect();
    return messageAt(event.clientY - box.top, box.height, messages().length);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape") {
      if (active() === null) return;
      setPointed(null);
    } else {
      const last = messages().length - 1;
      const from = active() ?? current() ?? 0;
      const to = { ArrowUp: from - 1, ArrowDown: from + 1, Home: 0, End: last }[event.key];
      if (to === undefined) return;
      setPointed(Math.max(0, Math.min(last, to)));
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const arrow = (direction: "previous" | "next") => (
    <span
      class={`${ARROW} ${direction === "previous" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]"}`}
    >
      <Button
        variant="ghost-muted"
        size="icon-micro"
        aria-label={direction === "previous" ? "Previous turn" : "Next turn"}
        data-tip={direction === "previous" ? "Previous turn" : "Next turn"}
        data-tip-side={direction === "previous" ? "top" : "bottom"}
        disabled={!canStep(direction)}
        onClick={() => props.onStep(direction)}
      >
        <Show when={direction === "previous"} fallback={<ChevronDown />}>
          <ChevronUp />
        </Show>
      </Button>
    </span>
  );
  return (
    <div
      ref={root}
      class="pointer-events-none sticky bottom-0 z-40 h-0 w-full shrink-0 select-none"
      data-timeline-minimap
    >
      <Show when={shown() && strip()}>
        {(held) => (
          <div
            class={[
              "pointer-events-auto absolute",
              {
                "opacity-0 transition-opacity duration-150 focus-within:opacity-100 hover:opacity-100":
                  !held().Persistent,
              },
            ]}
            style={{
              height: `${height()}px`,
              bottom: `${((geometry()?.Height ?? 0) - height()) / 2}px`,
              left: `${held().Left - (geometry()?.Inset ?? 0)}px`,
              width: `${held().Width}px`,
            }}
          >
            <Show when={held().Arrows}>{arrow("previous")}</Show>
            <button
              type="button"
              class="absolute inset-y-0 left-0 w-full cursor-pointer border-0 bg-transparent p-0 before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset"
              aria-label={`Jump to message: ${preview()?.Prompt || "User message"}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={(event) => {
                if (event.buttons === 0) setPointed(underPointer(event));
              }}
              onMouseLeave={() => setPointed(null)}
              onFocus={() => setPointed((from) => from ?? current() ?? 0)}
              onBlur={() => setPointed(null)}
              onKeyDown={onKeyDown}
              onClick={(event) => {
                // A key press clicks with no detail and no place.
                const index =
                  event.detail === 0 ? (active() ?? current() ?? 0) : underPointer(event);
                const id = messages()[index];
                if (id !== undefined) props.onSelect(id);
              }}
            />
            <For each={Array.from({ length: marks() }, (_, mark) => mark)}>
              {(mark) => (
                <span
                  aria-hidden="true"
                  class={[
                    MARK,
                    scaleOf(mark),
                    activeMark() === mark ? "bg-muted-foreground/60" : "bg-muted-foreground/25",
                  ]}
                  data-in-view={inView(mark) ? "" : undefined}
                  style={{ top: `${topPercent(mark, marks())}%` }}
                />
              )}
            </For>
            <Show when={held().Arrows}>{arrow("next")}</Show>
            <Show when={preview()}>
              {(shownPreview) => (
                // Solid, not `dropdown-glass`: the scroller's fade mask stops a blur inside it.
                <div
                  class="pointer-events-none absolute left-8 border border-border bg-popover w-80 max-w-[calc(100vw-4rem)] -translate-y-1/2 rounded-xl p-3 text-left text-popover-foreground shadow-xl shadow-black/25"
                  style={{ top: `${topPercent(active() ?? 0, messages().length)}%` }}
                >
                  <div dir="auto" class="truncate text-sm leading-5 font-medium">
                    {shownPreview().Prompt || "User message"}
                  </div>
                  <Show when={shownPreview().Reply}>
                    <div
                      dir="auto"
                      class="mt-1 line-clamp-3 max-h-[3.75rem] text-sm leading-5 text-muted-foreground"
                    >
                      {shownPreview().Reply}
                    </div>
                  </Show>
                </div>
              )}
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}
