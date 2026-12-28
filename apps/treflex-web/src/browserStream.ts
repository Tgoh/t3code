import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import {
  createPreviewFramePainter,
  createPreviewStreamClient,
  PREVIEW_STREAM_BASE_PATH,
  type PreviewStreamClient,
  type PreviewStreamControl,
  type PreviewStreamDownload,
  type PreviewStreamEvents,
  type PreviewStreamFileChooser,
  type PreviewStreamInput,
  type PreviewStreamPointer,
  type PreviewStreamSelectMenu,
  type PreviewStreamViewport,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import type { PreviewStreamHostSetup } from "@t3tools/contracts";
import { createSignal, onCleanup } from "solid-js";

import { createPageInput, pageBox } from "./browserInput";
import { cleanupRef } from "./ui/cleanupRef";

// Follows apps/web/src/browser/ServerBrowserSurface.tsx.

const RESIZE_THROTTLE_MS = 150;
// A little shrink keeps the larger cap: changing it restarts the server's screencast.
const CAP_SHRINK_HYSTERESIS = 0.85;
const MAX_REFUSALS = 3;
// The server answers a new viewer with a still within seconds, so silence means Chromium isn't painting.
const NO_FRAME_TIMEOUT_MS = 10_000;

export const streamAccess = (): DeviceHubAccess => ({
  httpBase: location.origin + PREVIEW_STREAM_BASE_PATH,
  wsBase: location.origin.replace(/^http/, "ws") + PREVIEW_STREAM_BASE_PATH,
  query: {},
  credentials: true,
});

/** Why the stream has stopped until someone tries again. */
export type IStreamProblem =
  | { Kind: "setup"; Setup: PreviewStreamHostSetup }
  | { Kind: "unavailable"; Message: string }
  | { Kind: "refused" };

export interface IAgentCursor {
  Phase: PreviewStreamPointer["phase"];
  Sequence: number;
  Left: number;
  Top: number;
}

export interface IBrowserStreamHost {
  ThreadId: string;
  TabId: string;
  /** Whether the app has a shortcut for this chord, which then isn't the page's. */
  AppTakes: (event: KeyboardEvent) => boolean;
  /** The page keeps its own size, whatever its box's. */
  KeepsSize?: boolean;
  OnViewport?: (viewport: PreviewStreamViewport) => void;
  /** The page has been drawn, or nothing came to draw. */
  OnSettled: () => void;
  OnPopup: (tabId: string) => void;
  OnClipboard: (text: string) => void;
  OnDownload: (download: PreviewStreamDownload) => void;
}

interface ISize {
  width: number;
  height: number;
}

/** Reports a box's size, no more often than the server should be told. */
function watchSize(onSize: (size: ISize, first: boolean) => void) {
  return (box: HTMLElement) => {
    let last: ISize | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const measure = () => {
      timer = null;
      const rect = box.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const size = { width: Math.round(rect.width), height: Math.round(rect.height) };
      if (last?.width === size.width && last.height === size.height) return;
      const first = last === null;
      last = size;
      onSize(size, first);
    };
    const observer = new ResizeObserver(() => {
      timer ??= setTimeout(measure, last === null ? 0 : RESIZE_THROTTLE_MS);
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
      if (timer !== null) clearTimeout(timer);
    };
  };
}

const cappedAt = (held: number | undefined, next: number): number =>
  held === undefined || next > held || next <= held * CAP_SHRINK_HYSTERESIS ? next : held;

/** Names an open dialog, so a reconnect that finds it still open keeps what was typed in it. */
const dialogKey = (dialog: PreviewStreamControl["dialog"]): string | null =>
  dialog === null
    ? null
    : (dialog.dialogId ??
      dialog.authChallengeId ??
      JSON.stringify([dialog.type, dialog.message, dialog.defaultValue]));

/**
 * A server browser tab's picture and controls. It connects once its box has a size, and stops with
 * the component that calls this.
 */
export function createBrowserStream(host: IBrowserStreamHost) {
  const [control, setControl] = createSignal<PreviewStreamControl | null>(null);
  const [problem, setProblem] = createSignal<IStreamProblem | null>(null);
  const [stalled, setStalled] = createSignal(false);
  const [chooser, setChooser] = createSignal<PreviewStreamFileChooser | null>(null);
  const [selectMenu, setSelectMenu] = createSignal<PreviewStreamSelectMenu | null>(null);
  const [cursor, setCursor] = createSignal<IAgentCursor | null>(null);
  const [reply, setReply] = createSignal("");
  const [password, setPassword] = createSignal("");

  let canvas: HTMLCanvasElement | undefined;
  let field: HTMLTextAreaElement | undefined;
  let client: PreviewStreamClient | null = null;
  let painter: ReturnType<typeof createPreviewFramePainter> | null = null;
  // The control as last told, which a signal read before the next flush would miss.
  let held: PreviewStreamControl | null = null;
  let heldDialog: string | null = null;
  let viewport: PreviewStreamViewport | null = null;
  let size: ISize | null = null;
  let cap: ISize | null = null;
  let connected = false;
  let drawn = false;
  let stopped = false;
  let halted = false;
  let refusals = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let capTimer: ReturnType<typeof setTimeout> | undefined;
  let frameTimer: ReturnType<typeof setTimeout> | undefined;

  const send = (input: PreviewStreamInput) => void client?.send(input);
  const sendSize = () => {
    if (size !== null && host.KeepsSize !== true) send({ type: "resize", ...size });
  };
  const input = createPageInput(
    {
      send,
      controls: () => held?.controller === "you",
      canvas: () => canvas,
      field: () => field,
      viewport: () => (drawn ? viewport : null),
    },
    host.AppTakes,
  );

  const awaitFrame = () => {
    clearTimeout(frameTimer);
    if (document.hidden || !connected || drawn) return;
    frameTimer = setTimeout(() => {
      setStalled(true);
      host.OnSettled();
    }, NO_FRAME_TIMEOUT_MS);
  };

  const close = () => {
    clearTimeout(retryTimer);
    clearTimeout(frameTimer);
    connected = false;
    held = null;
    painter?.stop();
    painter = null;
    const ending = client;
    client = null;
    ending?.stop();
    input.clear();
  };
  const disconnect = () => {
    close();
    setControl(null);
  };
  const halt = (reason: IStreamProblem) => {
    halted = true;
    disconnect();
    setProblem(reason);
  };

  const controlChanged = (next: PreviewStreamControl) => {
    const hadControl = held?.controller === "you";
    held = next;
    setControl(next);
    const key = dialogKey(next.dialog);
    if (key !== heldDialog) {
      heldDialog = key;
      setReply(next.dialog?.defaultValue ?? "");
      setPassword("");
    }
    if (next.controller !== "you") {
      setSelectMenu(null);
      input.clear();
    } else if (!hadControl) sendSize();
  };

  const events: PreviewStreamEvents = {
    onFrame: (jpeg) => {
      refusals = 0;
      painter?.paint(jpeg);
    },
    onViewport: (next) => {
      viewport = next;
      host.OnViewport?.(next);
    },
    onProbe: input.onProbe,
    onPointer: (pointer) => {
      if (canvas === undefined || viewport === null) return;
      const { clientWidth: width, clientHeight: height } = canvas;
      const box = pageBox(canvas, { left: 0, top: 0, width, height });
      if (box === null) return;
      setCursor({
        Phase: pointer.phase,
        Sequence: pointer.sequence,
        Left: box.left + (pointer.x * box.width) / viewport.width,
        Top: box.top + (pointer.y * box.height) / viewport.height,
      });
    },
    onControl: controlChanged,
    onClipboard: host.OnClipboard,
    onDownload: host.OnDownload,
    onPopup: host.OnPopup,
    onFileChooser: (next) => {
      if (!stopped) setChooser(next);
    },
    onSelectMenu: (next) => {
      if (!stopped) setSelectMenu(next);
    },
    onConnectedChange: (next) => {
      connected = next;
      if (next) {
        awaitFrame();
        return;
      }
      clearTimeout(frameTimer);
      held = null;
      setChooser(null);
      setControl(null);
      input.clear();
    },
    onHostSetup: (setup) => halt({ Kind: "setup", Setup: setup }),
    onUnavailable: (message) => halt({ Kind: "unavailable", Message: message }),
    onUnauthorized: () => {
      refusals += 1;
      if (refusals >= MAX_REFUSALS) {
        halt({ Kind: "refused" });
        return;
      }
      disconnect();
      retryTimer = setTimeout(connect, refusals === 1 ? 0 : 1_000 * 2 ** (refusals - 1));
    },
  };

  function connect() {
    if (stopped || halted || client !== null || cap === null || canvas === undefined) return;
    painter = createPreviewFramePainter(canvas, () => {
      if (drawn) return;
      drawn = true;
      clearTimeout(frameTimer);
      setStalled(false);
      host.OnSettled();
    });
    client = createPreviewStreamClient(
      {
        access: streamAccess(),
        threadId: host.ThreadId,
        tabId: host.TabId,
        maxWidth: cap.width,
        maxHeight: cap.height,
        paused: document.hidden,
      },
      events,
    );
  }

  const recap = () => {
    if (size === null) return;
    const ratio = window.devicePixelRatio || 1;
    const next = {
      width: cappedAt(cap?.width, Math.max(1, Math.round(size.width * ratio))),
      height: cappedAt(cap?.height, Math.max(1, Math.round(size.height * ratio))),
    };
    if (cap?.width === next.width && cap.height === next.height) return;
    cap = next;
    if (client?.setFrameCap(next.width, next.height) === true) return;
    if (client !== null) disconnect();
    connect();
  };

  const onVisibility = () => {
    if (document.hidden) {
      input.release();
      input.clear();
    }
    client?.setPaused(document.hidden);
    awaitFrame();
  };
  document.addEventListener("visibilitychange", onVisibility);
  onCleanup(() => {
    stopped = true;
    clearTimeout(capTimer);
    document.removeEventListener("visibilitychange", onVisibility);
    input.stop();
    close();
  });

  return {
    control,
    problem,
    stalled,
    chooser,
    setChooser,
    selectMenu,
    setSelectMenu,
    cursor,
    reply,
    setReply,
    password,
    setPassword,
    input,
    send,
    /** Tries again after a problem. */
    retry: () => {
      halted = false;
      refusals = 0;
      setProblem(null);
      connect();
    },
    pageFocused: () => field !== undefined && document.activeElement === field,
    /** Where a page's own select sits on the screen, for its menu to open under. */
    selectAnchor: (menu: PreviewStreamSelectMenu): { X: number; Y: number } => {
      const box = canvas === undefined ? null : pageBox(canvas, canvas.getBoundingClientRect());
      if (box === null || viewport === null) return { X: 0, Y: 0 };
      return {
        X: box.left + (menu.x * box.width) / viewport.width,
        Y: box.top + ((menu.y + menu.height) * box.height) / viewport.height,
      };
    },
    boxRef: cleanupRef<HTMLElement>(
      watchSize((next, first) => {
        size = next;
        sendSize();
        clearTimeout(capTimer);
        capTimer = setTimeout(recap, first ? 0 : RESIZE_THROTTLE_MS * 2);
      }),
    ),
    canvasRef: cleanupRef<HTMLCanvasElement>((element) => {
      canvas = element;
      // Solid's own wheel listener is passive, so it couldn't stop the panel scrolling.
      element.addEventListener("wheel", input.onWheel, { passive: false });
      return () => element.removeEventListener("wheel", input.onWheel);
    }),
    fieldRef: (element: HTMLTextAreaElement) => {
      field = element;
    },
  };
}

export type IBrowserStream = ReturnType<typeof createBrowserStream>;
