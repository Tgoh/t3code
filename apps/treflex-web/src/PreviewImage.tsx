import { createSignal, Show } from "solid-js";

import { SurfaceAction } from "./FileHeader";
import { SurfaceFailure } from "./fileSurface";
import { Maximize, Minus, Plus, Scan } from "./icons";
import { ImageDialog } from "./ImageDialog";
import { cancelDetachedMedia } from "./previewDom";
import { cleanupRef } from "./ui/cleanupRef";
import { Presence } from "./ui/Presence";

// Follows apps/web/src/components/files/PreviewImageContent.tsx.
export function PreviewImage(props: { src: string; name: string; onError?: () => void }) {
  const [failed, setFailed] = createSignal(false);
  const [expanded, setExpanded] = createSignal(false);
  const [natural, setNatural] = createSignal({ Width: 0, Height: 0 });
  const [viewport, setViewport] = createSignal({ Width: 0, Height: 0 });
  const [zoom, setZoom] = createSignal<number | null>(null);
  const observe = cleanupRef((node: HTMLDivElement) => {
    const update = () => setViewport({ Width: node.clientWidth, Height: node.clientHeight });
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  });
  const fit = () => {
    const { Width: width, Height: height } = natural();
    if (width === 0) return 1;
    const room = viewport();
    return Math.min(
      1,
      Math.max(1, room.Width - 32) / width,
      Math.max(1, room.Height - 32) / height,
    );
  };
  const scale = () => zoom() ?? fit();
  const changeZoom = (factor: number) => setZoom(Math.max(0.05, Math.min(8, scale() * factor)));
  return (
    <Show when={!failed()} fallback={<SurfaceFailure message="Unable to load image." />}>
      <div class="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-1 text-xs text-muted-foreground">
        <span class="tabular-nums">
          {natural().Width
            ? `${natural().Width.toLocaleString()} × ${natural().Height.toLocaleString()}`
            : "Loading image…"}
        </span>
        <div class="flex items-center gap-1">
          <SurfaceAction
            label="Zoom out"
            disabled={!natural().Width || scale() <= 0.05}
            onPress={() => changeZoom(1 / 1.25)}
          >
            <Minus class="size-3.5" />
          </SurfaceAction>
          <span class="min-w-10 text-center tabular-nums">{Math.round(scale() * 100)}%</span>
          <SurfaceAction
            label="Zoom in"
            disabled={!natural().Width || scale() >= 8}
            onPress={() => changeZoom(1.25)}
          >
            <Plus class="size-3.5" />
          </SurfaceAction>
          <SurfaceAction label="Fit image" pressed={zoom() === null} onPress={() => setZoom(null)}>
            <Scan class="size-3.5" />
          </SurfaceAction>
          <SurfaceAction
            label="Actual image size"
            pressed={zoom() === 1}
            onPress={() => setZoom(1)}
          >
            <Maximize class="size-3.5" />
          </SurfaceAction>
        </div>
      </div>
      <div ref={observe} class="min-h-0 flex-1 overflow-auto">
        <div
          class="flex min-h-full min-w-full items-center justify-center p-4"
          style={
            natural().Width
              ? {
                  width: `${natural().Width * scale() + 32}px`,
                  height: `${natural().Height * scale() + 32}px`,
                }
              : undefined
          }
        >
          <button
            type="button"
            aria-label={`Zoom ${props.name}`}
            class="shrink-0 cursor-zoom-in"
            onClick={() => setExpanded(true)}
          >
            <img
              ref={cleanupRef((image: HTMLImageElement) => () => cancelDetachedMedia(image))}
              src={props.src}
              alt={props.name}
              class="block max-w-none"
              style={
                natural().Width
                  ? {
                      width: `${natural().Width * scale()}px`,
                      height: `${natural().Height * scale()}px`,
                    }
                  : { "max-width": "100%" }
              }
              onLoad={(event) =>
                setNatural({
                  Width: event.currentTarget.naturalWidth,
                  Height: event.currentTarget.naturalHeight,
                })
              }
              onError={() => {
                setFailed(true);
                props.onError?.();
              }}
            />
          </button>
        </div>
      </div>
      <Presence when={expanded()}>
        {() => <ImageDialog src={props.src} alt={props.name} onClose={() => setExpanded(false)} />}
      </Presence>
    </Show>
  );
}
