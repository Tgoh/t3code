import type { JSX } from "@solidjs/web";
import { createSignal, omit, onCleanup, onSettled, Show, untrack } from "solid-js";

import { overrides } from "./merge";
import { createOverlayScrollbars, type IOverflow } from "./overlayScrollbars";
import { trackScrollOverflow } from "./scrollOverflow";

const ROOT = "size-full min-h-0 overflow-hidden";

const RADIUS = { inherit: "rounded-[inherit]", none: "rounded-none" };

const VIEWPORT =
  "h-full max-h-[inherit] overflow-auto overscroll-contain rounded-[inherit] outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background data-has-overflow-x:overscroll-x-contain";

const FADE =
  "mask-t-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-y-start)))] mask-b-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-y-end)))] mask-l-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-x-start)))] mask-r-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-x-end)))] focus-visible:mask-none [--fade-size:1.5rem]";

const HIDDEN_SCROLLBARS =
  "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

/** Stock's fade for a scroller a virtualizer owns, from whether it can scroll up and down. */
export function getVirtualizedScrollFadeClassName(ends: { top: boolean; bottom: boolean }) {
  if (!ends.top && !ends.bottom) return "";
  const mask =
    ends.top && ends.bottom
      ? "[--virtualized-scroll-fade-mask:linear-gradient(to_bottom,transparent,black_var(--fade-size),black_calc(100%-var(--fade-size)),transparent)]"
      : ends.top
        ? "[--virtualized-scroll-fade-mask:linear-gradient(to_bottom,transparent,black_var(--fade-size))]"
        : "[--virtualized-scroll-fade-mask:linear-gradient(to_bottom,black_calc(100%-var(--fade-size)),transparent)]";
  return `virtualized-scroll-fade [--fade-size:1.5rem] ${mask}`;
}

/**
 * Whether a scroller can scroll up and down, as stock reads it from its virtualizer. Call it in a
 * component body and pass `track` as the scroller's ref.
 */
export function createScrollEnds() {
  const [ends, setEnds] = createSignal({ top: false, bottom: false });
  let stop: (() => void) | undefined;
  onCleanup(() => stop?.());
  return {
    ends,
    track: (element: HTMLElement) => {
      stop?.();
      const update = () => {
        const top = element.scrollTop > 0;
        const bottom = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
        if (top !== ends().top || bottom !== ends().bottom) setEnds({ top, bottom });
      };
      const resize = new ResizeObserver(update);
      resize.observe(element);
      const mutation = new MutationObserver(update);
      mutation.observe(element, { childList: true, subtree: true });
      element.addEventListener("scroll", update, { passive: true });
      stop = () => {
        resize.disconnect();
        mutation.disconnect();
        element.removeEventListener("scroll", update);
      };
    },
  };
}

interface IScrollAreaOptions {
  scrollFade?: boolean | undefined;
  scrollFadePadding?: boolean | undefined;
  scrollbarGutter?: boolean | undefined;
  hideScrollbars?: boolean | undefined;
  chainVerticalScroll?: boolean | undefined;
  /** Read once, on mount. */
  overlayScrollbars?: boolean | undefined;
}

function scrollAreaClass(
  options: { radius?: keyof typeof RADIUS | undefined; class?: string | undefined } = {},
) {
  return [
    overrides(options.class, "position") ? "" : "relative",
    ROOT,
    RADIUS[options.radius ?? "inherit"],
    options.class,
  ]
    .filter(Boolean)
    .join(" ");
}

function scrollAreaViewportClass(options: IScrollAreaOptions = {}) {
  const fade = options.scrollFade === true;
  const fadePadding = options.scrollFadePadding !== false;
  return [
    VIEWPORT,
    options.chainVerticalScroll === true && "overscroll-y-auto",
    fade && FADE,
    fade && fadePadding && "scroll-p-[var(--fade-size)]",
    fade && !fadePadding && "has-focus-visible:mask-none",
    options.scrollbarGutter === true && "scrollbar-gutter-stable",
    (options.hideScrollbars === true || options.overlayScrollbars === true) && HIDDEN_SCROLLBARS,
  ]
    .filter(Boolean)
    .join(" ");
}

const SCROLLBAR =
  "absolute touch-none select-none flex opacity-0 transition-opacity delay-300 data-[orientation=horizontal]:mx-1 data-[orientation=horizontal]:mb-px data-[orientation=horizontal]:h-1.5 data-[orientation=vertical]:my-1 data-[orientation=vertical]:mr-px data-[orientation=vertical]:w-1.5 data-[orientation=horizontal]:flex-col data-hovering:opacity-100 data-scrolling:opacity-100 data-hovering:delay-0 data-scrolling:delay-0 data-hovering:duration-100 data-scrolling:duration-100";

const THUMB =
  "relative flex-1 rounded-full bg-[var(--app-scrollbar-thumb)] transition-colors hover:bg-[var(--app-scrollbar-thumb-hover)]";

function ScrollBar(props: {
  axis: "x" | "y";
  /** Stops short of the end edge, where the other bar runs. */
  cornered: boolean;
  attach: (axis: "x" | "y", track: HTMLElement, thumb: HTMLElement) => () => void;
}) {
  let track!: HTMLDivElement;
  let thumb!: HTMLDivElement;
  onSettled(() => untrack(() => props.attach(props.axis, track, thumb)));
  const end = () => (props.cornered ? "var(--app-scrollbar-width)" : "0px");
  return (
    <div
      ref={track}
      class={SCROLLBAR}
      style={
        props.axis === "y"
          ? { top: "0px", bottom: end(), "inset-inline-end": "0px" }
          : { "inset-inline-start": "0px", "inset-inline-end": end(), bottom: "0px" }
      }
      aria-hidden="true"
      data-orientation={props.axis === "y" ? "vertical" : "horizontal"}
      data-slot="scroll-area-scrollbar"
    >
      <div ref={thumb} class={THUMB} data-slot="scroll-area-thumb" />
    </div>
  );
}

/**
 * A native scroller with Base UI's ScrollArea viewport attributes and fade variables. It shows the
 * page's native scrollbars, or Base UI's overlay ones with `overlayScrollbars`.
 */
export function ScrollArea(
  props: JSX.HTMLAttributes<HTMLDivElement> &
    IScrollAreaOptions & {
      class?: string;
      radius?: keyof typeof RADIUS;
      viewportTabIndex?: number;
    },
) {
  const rest = omit(
    props,
    "class",
    "radius",
    "viewportTabIndex",
    "children",
    "scrollFade",
    "scrollFadePadding",
    "scrollbarGutter",
    "hideScrollbars",
    "chainVerticalScroll",
    "overlayScrollbars",
  );
  let viewport!: HTMLDivElement;
  let scrollbars: ReturnType<typeof createOverlayScrollbars> | undefined;
  const [overflow, setOverflow] = createSignal<IOverflow>({ x: false, y: false });
  const attach = (axis: "x" | "y", track: HTMLElement, thumb: HTMLElement) =>
    scrollbars!.attach(axis, track, thumb);
  onSettled(() => {
    const { tabIndex, overlay } = untrack(() => ({
      tabIndex: props.viewportTabIndex,
      overlay: props.overlayScrollbars === true,
    }));
    if (!overlay) return trackScrollOverflow(viewport, { tabIndex }).stop;
    scrollbars = createOverlayScrollbars(viewport.parentElement!, viewport, {
      tabIndex,
      onOverflow: setOverflow,
    });
    return scrollbars.dispose;
  });
  return (
    <div {...rest} class={scrollAreaClass({ radius: props.radius, class: props.class })}>
      <div ref={viewport} class={scrollAreaViewportClass(props)} data-slot="scroll-area-viewport">
        {props.children}
      </div>
      <Show when={overflow().y}>
        <ScrollBar axis="y" cornered={overflow().x} attach={attach} />
      </Show>
      <Show when={overflow().x}>
        <ScrollBar axis="x" cornered={overflow().y} attach={attach} />
      </Show>
    </div>
  );
}
