import { mediaMimeType } from "@t3tools/shared/mediaPreview";
import { createMemo, createSignal, Match, Show, Switch } from "solid-js";

import { AttachMedia } from "./AttachMedia";
import { ChevronLeft, ChevronRight, ExternalLink, RotateCw, X } from "./icons";
import { prepareVideoFirstFrame } from "./markdownImage";
import {
  galleryOf,
  holdGalleryItem,
  type IGallery,
  type IGalleryItem,
  mediaFileName,
  mediaReference,
} from "./media";
import { useMediaMenu } from "./MediaMenu";
import { Button, buttonVariants } from "./ui/Button";
import { Dialog, DialogPopup, DialogTitle } from "./ui/Dialog";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";
import { ZoomableImage } from "./ZoomableImage";

// Follows apps/web/src/components/chat/ExpandedImageDialog.tsx.

const STATE =
  "flex aspect-auto h-48 min-h-0 w-[min(var(--media-width),32rem)] flex-col items-center justify-center gap-3 rounded-lg border border-border/70 bg-black p-6 text-center text-sm text-white shadow-2xl";
const NAVIGATION = "top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2";

/** Follows OpenMediaLink in apps/web/src/components/media. Nothing for a file on the host. */
export function OpenOriginal(props: { item: IGalleryItem }) {
  const url = () => {
    const reference = mediaReference(props.item);
    return reference?.kind === "url" ? reference.url : undefined;
  };
  return (
    <Show when={url()}>
      {(href) => (
        <a
          class={buttonVariants({ size: "sm", variant: "secondary" })}
          href={href()}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink />
          Open original
        </a>
      )}
    </Show>
  );
}

/** Images and videos enlarged over the page, one at a time. */
export function MediaDialog(props: {
  items: readonly IGalleryItem[];
  index?: number;
  onClose: () => void;
}) {
  const [closeButton, setCloseButton] = createSignal<HTMLButtonElement>();
  const [offset, setOffset] = createSignal(0);
  const [erroredSrc, setErroredSrc] = createSignal<string | null>(null);
  const count = () => props.items.length;
  const index = () => ((((props.index ?? 0) + offset()) % count()) + count()) % count();
  const item = createMemo(() => props.items[index()]!);
  const src = createMemo(() => item().Src);
  const video = () => item().Kind === "video";
  const failed = () => item().Failed === true || (src() !== null && erroredSrc() === src());
  const menu = useMediaMenu(() => {
    const { Open: open, ...held } = item();
    return open === undefined
      ? held
      : {
          ...held,
          Open: () => {
            open();
            props.onClose();
          },
        };
  });
  let pan: (key: string) => boolean = () => false;
  const move = (by: -1 | 1) => {
    pan = () => false;
    setErroredSrc(null);
    setOffset(offset() + by);
  };
  const onError = () => {
    const { SourceError: sourceError } = item();
    if (sourceError === undefined) setErroredSrc(src());
    else sourceError();
  };
  const onKeyDown = (event: KeyboardEvent & { readonly currentTarget: Element }) => {
    const { target } = event;
    // Solid also hands it the keys pressed in the menu, which is portalled out of the popup.
    if (
      event.defaultPrevented ||
      !(target instanceof Node) ||
      !event.currentTarget.contains(target)
    )
      return;
    if (target instanceof HTMLVideoElement) return;
    const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : null;
    if (!pan(event.key)) {
      if (by === null || count() < 2) return;
      move(by);
    }
    event.preventDefault();
    event.stopPropagation();
  };
  // A drag that starts or ends on the image still clicks the popup, which mustn't close it.
  let pressedEmpty = false;
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup
        variant="media"
        size="expanded"
        mediaControlsPlacement="inside"
        showCloseButton={false}
        bottomStickOnMobile={false}
        initialFocus={() => closeButton() ?? null}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          pressedEmpty = event.target === event.currentTarget;
        }}
        onPointerUp={(event) => {
          if (event.target !== event.currentTarget) pressedEmpty = false;
        }}
        onClick={(event) => {
          if (pressedEmpty && event.target === event.currentTarget) props.onClose();
          pressedEmpty = false;
        }}
      >
        <DialogTitle class="sr-only">
          {video() ? "Expanded video preview" : "Expanded image preview"}
        </DialogTitle>
        <Show when={count() > 1}>
          <Button
            size="icon"
            variant="media-navigation"
            class={`left-0 ${NAVIGATION}`}
            aria-label="Previous media"
            onClick={() => move(-1)}
          >
            <ChevronLeft class="size-5" />
          </Button>
        </Show>
        <div
          class="relative isolate z-10 flex max-h-full max-w-[var(--media-width)] flex-col items-center"
          onContextMenu={menu.show}
        >
          <div class="mb-2 flex w-full min-w-[min(14rem,var(--media-width))] items-center gap-2 contain-inline-size">
            <span
              dir="auto"
              class="mr-auto truncate text-sm font-medium text-white/90"
              aria-live="polite"
              aria-atomic="true"
            >
              {item().Name.trim() || mediaFileName(item())}
              {count() > 1 ? ` (${index() + 1}/${count()})` : ""}
            </span>
            <Show when={item().Attach}>
              <AttachMedia
                media={item()}
                disabled={!video() && (failed() || (src() === null && "Direct" in item().Source))}
              />
            </Show>
            <Button
              ref={setCloseButton}
              size="icon"
              variant="media-action"
              aria-label={video() ? "Close video preview" : "Close image preview"}
              onClick={() => props.onClose()}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
          <Switch
            fallback={
              <div class={STATE} role="status" aria-label="Loading media">
                <Spinner class="size-6 text-white/80" />
              </div>
            }
          >
            <Match when={failed()}>
              <div role="alert" class={STATE}>
                <p>
                  {item().Detail ??
                    (video()
                      ? "This video could not be loaded. The file may have been moved or deleted."
                      : mediaReference(item())?.kind === "url"
                        ? "This image could not be loaded."
                        : "Image unavailable. The file may have been moved or deleted.")}
                </p>
                <span class="flex flex-wrap items-center justify-center gap-2">
                  <Show when={video() ? item().Retry : undefined}>
                    {(retry) => (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setErroredSrc(null);
                          retry()();
                        }}
                      >
                        <RotateCw />
                        Retry video
                      </Button>
                    )}
                  </Show>
                  <OpenOriginal item={item()} />
                </span>
              </div>
            </Match>
            <Match when={src()} keyed>
              {(shown) => (
                <Show
                  when={video()}
                  fallback={
                    <ZoomableImage
                      src={shown}
                      name={item().Name.trim() || mediaFileName(item())}
                      mimeType={
                        item().MimeType ?? mediaMimeType(mediaFileName(item())) ?? undefined
                      }
                      onError={onError}
                      onPan={(handler) => {
                        pan = handler;
                      }}
                    />
                  }
                >
                  <video
                    class="block max-h-[var(--media-height)] max-w-[var(--media-width)] rounded-lg border border-border/70 bg-black object-contain shadow-2xl"
                    src={shown}
                    aria-label={item().Name || "Video preview"}
                    controls
                    playsinline
                    preload="metadata"
                    onLoadedMetadata={(event) => prepareVideoFirstFrame(event.currentTarget)}
                    onError={onError}
                  />
                </Show>
              )}
            </Match>
          </Switch>
        </div>
        <Show when={count() > 1}>
          <Button
            size="icon"
            variant="media-navigation"
            class={`right-0 ${NAVIGATION}`}
            aria-label="Next media"
            onClick={() => move(1)}
          >
            <ChevronRight class="size-5" />
          </Button>
        </Show>
        {menu.popup()}
      </DialogPopup>
    </Dialog>
  );
}

/** One image enlarged, which stands on its own. */
export function ImageDialog(props: {
  src: string;
  alt: string;
  mimeType?: string;
  onClose: () => void;
}) {
  return (
    <MediaDialog
      items={[
        {
          Kind: "image",
          Name: props.alt,
          Src: props.src,
          MimeType: props.mimeType,
          Source: { Direct: props.src },
        },
      ]}
      onClose={props.onClose}
    />
  );
}

/** Lets an image shown with others enlarge, leading to them. */
export function useGallery(item: () => IGalleryItem) {
  const [gallery, setGallery] = createSignal<IGallery | null>(null);
  let image: HTMLImageElement | undefined;
  return {
    hold: (element: HTMLImageElement) => {
      image = element;
      holdGalleryItem(element, item);
    },
    expand: () => {
      if (image !== undefined) setGallery(galleryOf(image, item));
    },
    dialog: () => (
      <Presence when={gallery()}>
        {(held) => (
          <MediaDialog
            items={held().Items.map((read) => read())}
            index={held().Index}
            onClose={() => setGallery(null)}
          />
        )}
      </Presence>
    ),
  };
}
