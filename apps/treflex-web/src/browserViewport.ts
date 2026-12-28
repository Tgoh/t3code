import {
  PREVIEW_VIEWPORT_MAX_AREA,
  PREVIEW_VIEWPORT_MAX_DIMENSION,
  PREVIEW_VIEWPORT_MIN_DIMENSION,
  PREVIEW_ZOOM_LEVELS,
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  type PreviewViewportSetting,
  type PreviewViewportSize,
  type PreviewZoomFactor,
} from "@t3tools/contracts";

// Follows browserViewportLayout.ts and browserDeviceToolbarState.ts in apps/web/src/browser.

export const DEVICE_TOOLBAR_HEIGHT = 38;
const RESIZE_RAIL_SIZE = 10;

const clamp = (value: number): number =>
  Math.min(PREVIEW_VIEWPORT_MAX_DIMENSION, Math.max(PREVIEW_VIEWPORT_MIN_DIMENSION, value));

function widthAtRatio(desired: number, ratio: number): PreviewViewportSize {
  const least = Math.ceil(PREVIEW_VIEWPORT_MIN_DIMENSION * Math.max(1, ratio));
  const most = Math.floor(
    Math.min(
      PREVIEW_VIEWPORT_MAX_DIMENSION * Math.min(1, ratio),
      Math.sqrt(PREVIEW_VIEWPORT_MAX_AREA * ratio),
    ),
  );
  let width = Math.min(most, Math.max(least, Math.round(desired)));
  let height = Math.round(width / ratio);
  while (width * height > PREVIEW_VIEWPORT_MAX_AREA && width > least) {
    width -= 1;
    height = Math.round(width / ratio);
  }
  return { width, height };
}

/** The size at `ratio` (width over height) whose `axis` is as near `desired` as a viewport may be. */
export function sizeAtRatio(
  desired: number,
  ratio: number,
  axis: "width" | "height",
): PreviewViewportSize {
  if (axis === "width") return widthAtRatio(desired, ratio);
  const { width, height } = widthAtRatio(desired, 1 / ratio);
  return { width: height, height: width };
}

/** What Show device toolbar gives a tab that filled the panel: the size left inside the toolbar. */
export function viewportInside(
  box: { width: number; height: number },
  zoomFactor: number,
): PreviewViewportSetting {
  const width = clamp(Math.round(Math.max(1, box.width - RESIZE_RAIL_SIZE * 2) / zoomFactor));
  const height = clamp(
    Math.round(Math.max(1, box.height - DEVICE_TOOLBAR_HEIGHT - RESIZE_RAIL_SIZE) / zoomFactor),
  );
  const fits = width * height <= PREVIEW_VIEWPORT_MAX_AREA;
  return {
    _tag: "freeform",
    width: fits
      ? width
      : Math.max(PREVIEW_VIEWPORT_MIN_DIMENSION, Math.floor(PREVIEW_VIEWPORT_MAX_AREA / height)),
    height,
  };
}

/**
 * The locked ratio while the viewport still rounds to it, so rounded sizes don't drift the lock. A
 * viewport changed elsewhere gives its own ratio, which becomes the lock.
 */
export function lockedRatio(ratio: number | null, viewport: PreviewViewportSetting): number | null {
  if (ratio === null || viewport._tag === "fill") return null;
  const { width, height } = viewport;
  return Math.round(width / ratio) === height || Math.round(height * ratio) === width
    ? ratio
    : width / height;
}

/** The dimensions typed in the toolbar, before they're applied. */
export interface ITypedSize {
  Width: string;
  Height: string;
  /** The one typed last, which the other follows while the ratio is locked. */
  Axis: "width" | "height";
}

const inRange = (value: number): boolean =>
  Number.isInteger(value) &&
  value >= PREVIEW_VIEWPORT_MIN_DIMENSION &&
  value <= PREVIEW_VIEWPORT_MAX_DIMENSION;

export function typeDimension(
  held: ITypedSize | null,
  viewport: PreviewViewportSize,
  axis: "width" | "height",
  value: string,
  ratio: number | null,
): ITypedSize {
  const typed = Number(value);
  const follows = ratio !== null && inRange(typed) ? sizeAtRatio(typed, ratio, axis) : null;
  return {
    Width: axis === "width" ? value : String(follows?.width ?? held?.Width ?? viewport.width),
    Height: axis === "height" ? value : String(follows?.height ?? held?.Height ?? viewport.height),
    Axis: axis,
  };
}

/** The viewport the typed dimensions ask for, or null when the server would refuse them. */
export function typedViewport(
  typed: ITypedSize | null,
  viewport: PreviewViewportSize,
  ratio: number | null,
): PreviewViewportSize | null {
  if (typed === null) return { width: viewport.width, height: viewport.height };
  const width = Number(typed.Width);
  const height = Number(typed.Height);
  if (!inRange(width) || !inRange(height)) return null;
  const size =
    ratio === null
      ? { width, height }
      : sizeAtRatio(typed.Axis === "width" ? width : height, ratio, typed.Axis);
  return size.width * size.height <= PREVIEW_VIEWPORT_MAX_AREA ? size : null;
}

// Follows stepServerZoom in apps/web/src/components/preview/PreviewView.tsx.
/** The next zoom level that way, or the default for 0. */
export function stepZoom(zoom: PreviewZoomFactor, direction: -1 | 0 | 1): PreviewZoomFactor {
  if (direction === 0) return DEFAULT_PREVIEW_ZOOM_FACTOR;
  const held = PREVIEW_ZOOM_LEVELS.indexOf(zoom);
  const from = held < 0 ? PREVIEW_ZOOM_LEVELS.indexOf(DEFAULT_PREVIEW_ZOOM_FACTOR) : held;
  return PREVIEW_ZOOM_LEVELS[
    Math.min(Math.max(from + direction, 0), PREVIEW_ZOOM_LEVELS.length - 1)
  ]!;
}
