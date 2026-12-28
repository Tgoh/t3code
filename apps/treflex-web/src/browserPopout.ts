import {
  createPreviewFramePainter,
  createPreviewStreamClient,
  type PreviewStreamClient,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import { createSignal } from "solid-js";

import { streamAccess } from "./browserStream";

// Follows apps/web/src/browser/serverPictureInPicture.ts.

const MAX_REFUSALS = 5;
const MAX_SIDE = 1280;

type IVideo = HTMLVideoElement & {
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};

interface IPopout {
  TabId: string;
  Stop: () => void;
}

// The window outlives the player that opened it, so no component owns its stream.
let active: IPopout | null = null;
const [poppedOut, setPoppedOut] = createSignal<string | null>(null);

/** The tab in the browser's own picture-in-picture window. */
export { poppedOut };

export function canPopOut(): boolean {
  if (typeof HTMLCanvasElement.prototype.captureStream !== "function") return false;
  const video: IVideo = HTMLVideoElement.prototype;
  return (
    (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === "function") ||
    typeof video.webkitSetPresentationMode === "function"
  );
}

export function closePopout(): void {
  const ending = active;
  active = null;
  setPoppedOut(null);
  ending?.Stop();
}

function followTab(
  tab: { ThreadId: string; TabId: string },
  canvas: HTMLCanvasElement,
  onEnded: () => void,
): () => void {
  const painter = createPreviewFramePainter(canvas);
  let client: PreviewStreamClient | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let refusals = 0;
  const connect = () => {
    client = createPreviewStreamClient(
      {
        access: streamAccess(),
        threadId: tab.ThreadId,
        tabId: tab.TabId,
        maxWidth: MAX_SIDE,
        maxHeight: MAX_SIDE,
        interactive: false,
      },
      {
        onFrame: (jpeg) => {
          refusals = 0;
          painter.paint(jpeg);
        },
        onViewport: () => {},
        onConnectedChange: () => {},
        onUnauthorized: () => {
          client?.stop();
          if (refusals >= MAX_REFUSALS) {
            onEnded();
            return;
          }
          retryTimer = setTimeout(connect, 1_000 * 2 ** refusals);
          refusals += 1;
        },
        onGone: onEnded,
        onHostSetup: onEnded,
        onUnavailable: onEnded,
      },
    );
  };
  connect();
  return () => {
    clearTimeout(retryTimer);
    client?.stop();
    painter.stop();
  };
}

/** Shows a tab in its own window. Call it from a press, which the browser requires, with the picture on screen to start from. */
export async function openPopout(
  tab: { ThreadId: string; TabId: string },
  shown: HTMLCanvasElement | null,
): Promise<void> {
  closePopout();
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const seed = shown !== null && shown.width > 0 && shown.height > 0 ? shown : null;
  canvas.width = seed?.width ?? 640;
  canvas.height = seed?.height ?? 400;
  // The capture emits a frame per draw, so the first is drawn once it has started.
  const stream = canvas.captureStream();
  if (seed === null) context?.fillRect(0, 0, canvas.width, canvas.height);
  else context?.drawImage(seed, 0, 0);
  const video: IVideo = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  // Safari only floats a video that is in the document.
  video.style.cssText =
    "position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(video);

  let unfollow = () => {};
  const onLeave = () => {
    if (active === current) closePopout();
  };
  const onMode = () => {
    if (video.webkitPresentationMode !== "picture-in-picture") onLeave();
  };
  const current: IPopout = {
    TabId: tab.TabId,
    Stop: () => {
      unfollow();
      video.removeEventListener("leavepictureinpicture", onLeave);
      video.removeEventListener("webkitpresentationmodechanged", onMode);
      if (document.pictureInPictureElement === video)
        void document.exitPictureInPicture().catch(() => {});
      else if (video.webkitPresentationMode === "picture-in-picture")
        video.webkitSetPresentationMode?.("inline");
      for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
      video.remove();
    },
  };
  active = current;
  setPoppedOut(tab.TabId);
  try {
    await video.play();
    if (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === "function") {
      video.addEventListener("leavepictureinpicture", onLeave);
      await video.requestPictureInPicture();
    } else {
      video.addEventListener("webkitpresentationmodechanged", onMode);
      video.webkitSetPresentationMode?.("picture-in-picture");
    }
  } catch (error) {
    if (active !== current) return;
    closePopout();
    throw error;
  }
  if (active === current) unfollow = followTab(tab, canvas, onLeave);
}
