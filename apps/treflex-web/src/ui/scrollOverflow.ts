const EDGE_TOLERANCE = 1;

const EDGE_VARS = [
  "--scroll-area-overflow-x-start",
  "--scroll-area-overflow-x-end",
  "--scroll-area-overflow-y-start",
  "--scroll-area-overflow-y-end",
] as const;

/** One axis of a scroller, in pixels. `scrolled` counts from the start edge and runs past `max` in a bounce. */
export interface IScrollAxis {
  view: number;
  content: number;
  max: number;
  scrolled: number;
}

export interface IScrollMetrics {
  x: IScrollAxis;
  y: IScrollAxis;
  rtl: boolean;
}

/** What draws a tracked viewport's scrollbars. */
export interface IScrollTrack {
  /** Reads the layout it needs and returns what to write, so scrollers measured together read first. */
  measure: (metrics: IScrollMetrics) => () => void;
  scrolled: (metrics: IScrollMetrics) => void;
}

function normalizeOffset(value: number, max: number): number {
  if (max <= 0) return 0;
  const clamped = Math.min(Math.max(value, 0), max);
  const atStart = clamped <= EDGE_TOLERANCE;
  const atEnd = max - clamped <= EDGE_TOLERANCE;
  if (atStart && atEnd) return clamped <= max - clamped ? 0 : max;
  if (atStart) return 0;
  if (atEnd) return max;
  return clamped;
}

type IMeasure = () => (() => void) | undefined;

const measures = new Map<Element, IMeasure>();
const queued = new Set<IMeasure>();
let observer: ResizeObserver | undefined;

/** Every read before the first write, so a page of tables lays out once and not once per table. */
function measureAll(due: ReadonlySet<IMeasure | undefined>): void {
  const writes = [...due].map((measure) => measure?.());
  for (const write of writes) write?.();
}

function queueMeasure(measure: IMeasure): void {
  if (queued.size === 0) {
    queueMicrotask(() => {
      const due = new Set(queued);
      queued.clear();
      measureAll(due);
    });
  }
  queued.add(measure);
}

function observe(element: Element, measure: IMeasure): () => void {
  observer ??= new ResizeObserver((entries) =>
    measureAll(new Set(entries.map((entry) => measures.get(entry.target)))),
  );
  measures.set(element, measure);
  observer.observe(element);
  return () => {
    measures.delete(element);
    observer?.unobserve(element);
  };
}

/**
 * Writes what Base UI's ScrollArea viewport does on scroll and resize: the
 * `--scroll-area-overflow-{x,y}-{start,end}` distances, `data-has-overflow-*` and
 * `data-overflow-*-{start,end}`, and a tab stop while it can scroll unless `tabIndex` fixes it.
 * `remeasure` does it again once the current flush is done.
 */
export function trackScrollOverflow(
  viewport: HTMLElement,
  options: { tabIndex?: number | undefined; track?: IScrollTrack | undefined } = {},
): { remeasure: () => void; stop: () => void } {
  if (options.tabIndex !== undefined) viewport.tabIndex = options.tabIndex;
  let rtl: boolean | undefined;
  const flag = (name: string, on: boolean) => viewport.toggleAttribute(name, on);
  const read = (): IScrollMetrics => {
    rtl ??= getComputedStyle(viewport).direction === "rtl";
    const { scrollHeight, scrollWidth, clientHeight, clientWidth, scrollLeft, scrollTop } =
      viewport;
    return {
      x: {
        view: clientWidth,
        content: scrollWidth,
        max: Math.max(0, scrollWidth - clientWidth),
        scrolled: rtl ? -scrollLeft : scrollLeft,
      },
      y: {
        view: clientHeight,
        content: scrollHeight,
        max: Math.max(0, scrollHeight - clientHeight),
        scrolled: scrollTop,
      },
      rtl,
    };
  };
  const plan = (metrics: IScrollMetrics) => {
    const { x, y } = metrics;
    if (y.content === 0 || x.content === 0) return undefined;
    const writeTrack = options.track?.measure(metrics);
    return () => {
      const left = normalizeOffset(x.scrolled, x.max);
      const top = normalizeOffset(y.scrolled, y.max);
      const edges = [left, x.max - left, top, y.max - top];
      EDGE_VARS.forEach((name, index) => viewport.style.setProperty(name, `${edges[index]}px`));
      if (options.tabIndex === undefined) viewport.tabIndex = x.max === 0 && y.max === 0 ? -1 : 0;
      flag("data-has-overflow-x", x.max > 0);
      flag("data-has-overflow-y", y.max > 0);
      flag("data-overflow-x-start", edges[0]! > 0);
      flag("data-overflow-x-end", edges[1]! > 0);
      flag("data-overflow-y-start", edges[2]! > 0);
      flag("data-overflow-y-end", edges[3]! > 0);
      writeTrack?.();
    };
  };
  const measure = () => plan(read());
  const onScroll = () => {
    const metrics = read();
    plan(metrics)?.();
    options.track?.scrolled(metrics);
  };
  viewport.addEventListener("scroll", onScroll, { passive: true });
  // The content's size moves the overflow without resizing the viewport.
  const stops = [viewport, ...viewport.children].map((element) => observe(element, measure));
  return {
    remeasure: () => queueMeasure(measure),
    stop: () => {
      queued.delete(measure);
      for (const stop of stops) stop();
      viewport.removeEventListener("scroll", onScroll);
    },
  };
}
