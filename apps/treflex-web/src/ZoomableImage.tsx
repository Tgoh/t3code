import { createSignal, flush, onCleanup } from "solid-js";

import { cancelDetachedMedia } from "./previewDom";
import { cleanupRef } from "./ui/cleanupRef";

const MAX_ZOOM = 8;
const PAN_STEP = 40;
const PAN_KEYS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-PAN_STEP, 0],
  ArrowRight: [PAN_STEP, 0],
  ArrowUp: [0, -PAN_STEP],
  ArrowDown: [0, PAN_STEP],
};

interface IDrag {
  PointerId: number;
  X: number;
  Y: number;
  Left: number;
  Top: number;
}

// Follows apps/web/src/components/chat/ZoomableImage.tsx.
export function ZoomableImage(props: {
  src: string;
  name: string;
  mimeType?: string | undefined;
  onError: () => void;
  /** Given what pans a zoomed image, which answers whether it used the key. */
  onPan: (pan: (key: string) => boolean) => void;
}) {
  let viewport!: HTMLDivElement;
  const windowSize = () => ({ Width: window.innerWidth, Height: window.innerHeight });
  const [viewer, setViewer] = createSignal(windowSize());
  const [natural, setNatural] = createSignal({ Width: 0, Height: 0 });
  const [zoom, setZoom] = createSignal(1);
  const [drag, setDrag] = createSignal<IDrag | null>(null);
  let dragged = false;

  const resize = () => {
    setViewer(windowSize());
    setZoom(1);
  };
  window.addEventListener("resize", resize);
  onCleanup(() => window.removeEventListener("resize", resize));

  const maxHeight = () => Math.max(1, Math.min(viewer().Height * 0.86, viewer().Height - 160));
  const fit = () =>
    Math.min(
      // A vector scales without loss, and one without a size reports a tiny default.
      props.mimeType === "image/svg+xml" ? Infinity : 1,
      (viewer().Width * 0.92 - (viewer().Width >= 640 ? 96 : 0)) / (natural().Width || 1),
      maxHeight() / (natural().Height || 1),
    );
  const width = () => natural().Width * fit() * zoom();
  const height = () => natural().Height * fit() * zoom();
  const px = (length: number) => (length === 0 ? undefined : `${length}px`);

  const changeZoom = (next: number, point?: { X: number; Y: number }) => {
    const from = zoom();
    const to = Math.min(MAX_ZOOM, Math.max(1, next));
    if (from === to) return;
    const bounds = viewport.getBoundingClientRect();
    const x = point === undefined ? viewport.clientWidth / 2 : point.X - bounds.left;
    const y = point === undefined ? viewport.clientHeight / 2 : point.Y - bounds.top;
    const anchorX = (viewport.scrollLeft + x) / from;
    const anchorY = (viewport.scrollTop + y) / from;
    setZoom(to);
    // The new size has to be laid out before scrolling can hold the point in place.
    flush();
    const resized = viewport.getBoundingClientRect();
    viewport.scrollLeft = anchorX * to - (bounds.left + x - resized.left);
    viewport.scrollTop = anchorY * to - (bounds.top + y - resized.top);
  };
  const toggleZoom = (point?: { X: number; Y: number }) => changeZoom(zoom() > 1 ? 1 : 2, point);

  props.onPan((key) => {
    const step = PAN_KEYS[key];
    if (step === undefined || zoom() <= 1) return false;
    // A vertical scrollbar alone leaves the sideways keys to the gallery.
    if (step[0] !== 0 && viewport.scrollWidth <= viewport.offsetWidth) return false;
    viewport.scrollBy(...step);
    return true;
  });

  const attach = cleanupRef((element: HTMLDivElement) => {
    viewport = element;
    // A trackpad pinch arrives as a wheel with ctrlKey, and only an active listener can keep the
    // browser from zooming the page.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      changeZoom(zoom() * Math.exp(-event.deltaY * unit * 0.01), {
        X: event.clientX,
        Y: event.clientY,
      });
      flush();
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Enter" || event.key === " ") {
      if (!event.repeat) toggleZoom();
    } else if (event.key === "+" || event.key === "=") changeZoom(zoom() * 1.5);
    else if (event.key === "-") changeZoom(zoom() / 1.5);
    else if (event.key === "0") changeZoom(1);
    else return;
    event.preventDefault();
  };
  const onPointerDown = (event: PointerEvent) => {
    if (drag() !== null) return;
    dragged = false;
    if (event.pointerType !== "mouse" || event.button !== 0 || zoom() <= 1) return;
    const bounds = viewport.getBoundingClientRect();
    const onScrollbar =
      event.clientX - bounds.left >= viewport.clientWidth ||
      event.clientY - bounds.top >= viewport.clientHeight;
    if (onScrollbar) return;
    viewport.setPointerCapture(event.pointerId);
    setDrag({
      PointerId: event.pointerId,
      X: event.clientX,
      Y: event.clientY,
      Left: viewport.scrollLeft,
      Top: viewport.scrollTop,
    });
  };
  const onPointerMove = (event: PointerEvent) => {
    const held = drag();
    if (held?.PointerId !== event.pointerId) return;
    const x = event.clientX - held.X;
    const y = event.clientY - held.Y;
    if (Math.hypot(x, y) > 4) dragged = true;
    viewport.scrollLeft = held.Left - x;
    viewport.scrollTop = held.Top - y;
  };
  const endDrag = (event: PointerEvent) => {
    if (drag()?.PointerId === event.pointerId) setDrag(null);
  };

  return (
    <div class="min-w-0">
      <div
        ref={attach}
        role="region"
        aria-label={`${props.name}, zoomable image`}
        aria-description="Click to zoom in or return to fit. Pinch or Ctrl+scroll to zoom, scroll or drag to pan. Use Enter to toggle zoom, plus or minus to zoom, and 0 to fit."
        tabindex={0}
        class="max-w-[var(--media-width)] overflow-auto overscroll-contain rounded-lg bg-background shadow-2xl ring-1 ring-border/70 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring"
        style={{
          width: px(width()),
          height: px(height()),
          "max-height": `${maxHeight()}px`,
          cursor: zoom() > 1 ? (drag() === null ? "grab" : "grabbing") : "zoom-in",
        }}
        onClick={(event) => {
          // Dragging ends with a click, which must not undo the zoom.
          if (dragged || event.detail > 1) return;
          toggleZoom({ X: event.clientX, Y: event.clientY });
        }}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onLostPointerCapture={endDrag}
      >
        <img
          ref={cleanupRef((image: HTMLImageElement) => () => cancelDetachedMedia(image))}
          src={props.src}
          alt={props.name}
          draggable="false"
          class="block max-w-none select-none"
          style={
            natural().Width === 0
              ? { "max-width": "var(--media-width)", "max-height": `${maxHeight()}px` }
              : { width: px(width()), height: px(height()) }
          }
          onLoad={(event) =>
            setNatural({
              Width: event.currentTarget.naturalWidth,
              Height: event.currentTarget.naturalHeight,
            })
          }
          onError={() => props.onError()}
        />
      </div>
      <span class="sr-only" aria-live="polite">
        {Math.round(zoom() * 100)}% zoom
      </span>
    </div>
  );
}
