import { defineEffect, type Effect, implementation, type ResourceImplementation } from "treflex";

import completionUrl from "../../../web/src/assets/notification-completion.mp3";
import inputUrl from "../../../web/src/assets/notification-input.mp3";
import { broadcastText } from "../broadcastMask";
import {
  alertMode,
  hasDesktopNotifications,
  hasNotificationSound,
  type INotificationKind,
  type INotificationMode,
  type INotificationStatus,
} from "../threadNotifications";
import { closeThreadToast, showGuideToast, showThreadToast } from "../threadNotificationToast";
import type { IPullRequestReference } from "./pullRequests";

export interface IShownNotification {
  ThreadId: string;
  Kind: INotificationKind;
  Status: INotificationStatus;
  Title: string;
  Body: string;
  Tag: string;
}

/** A note with what the environment knows when it's shown. */
export interface INotificationShow extends IShownNotification {
  InApp: boolean;
  /** Its thread is the one on screen, which an in-app toast skips. */
  Viewing: boolean;
}

/** A review guide an agent finished writing, or gave up on. */
export interface IGuideNote {
  Reference: IPullRequestReference;
  /** What the pull request is called. */
  Name: string;
  Failure: string | null;
  Tag: string;
  /** Its tab is the one on screen, which needs no telling while the person is looking. */
  Shown: boolean;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    threadNotifier: {
      params: {};
      /** The person clicked a notification or a toast's button to open this thread, or this guide. */
      message: { Opened: string } | { OpenedGuide: IPullRequestReference };
      methods: {
        /** `onlyWhenNeeded` keeps finished turns to in-app toasts. */
        setMode(mode: INotificationMode, inApp: boolean, onlyWhenNeeded: boolean): void;
        show(note: INotificationShow): void;
        /** The thread is now on screen, so its toasts close. */
        opened(threadId: string): void;
        /** The threads were visited, here or on another client, so their system notifications close. */
        visited(threadIds: string[]): void;
        /** The project filter shows only these threads, so the others' notifications and toasts close. */
        filtered(threadIds: string[]): void;
        guide(note: IGuideNote): void;
      };
    };
  }
}

// Follows apps/web/src/threadNotifications.ts and the presentation half of
// apps/web/src/components/ThreadNotificationCoordinator.tsx, which has no desktop bridge here.

let audioContext: AudioContext | undefined;
const buffers = new Map<string, Promise<AudioBuffer>>();
/** When each sound's current playback ends, on the audio context's clock. */
const playingUntil = new Map<string, number>();

function loadBuffer(context: AudioContext, url: string): Promise<AudioBuffer> {
  let buffer = buffers.get(url);
  if (!buffer) {
    buffer = fetch(url)
      .then((response) => response.arrayBuffer())
      .then((data) => context.decodeAudioData(data))
      .catch((error: unknown) => {
        buffers.delete(url);
        throw error;
      });
    buffers.set(url, buffer);
  }
  return buffer;
}

/** Called from a gesture so browsers allow later background playback. */
function unlockAudio() {
  if (typeof AudioContext === "undefined") return;
  const firstUnlock = audioContext === undefined;
  audioContext ??= new AudioContext();
  void audioContext.resume().catch(() => undefined);
  if (!firstUnlock) return;
  // Fetch and decode during interaction so the first alert is ready when the thread finishes.
  for (const url of [completionUrl, inputUrl]) {
    void loadBuffer(audioContext, url).catch(() => undefined);
  }
}

async function playSound(kind: INotificationKind, shouldPlay: () => boolean) {
  if (!audioContext || audioContext.state !== "running") return;
  const context = audioContext;
  const url = kind === "completion" ? completionUrl : inputUrl;
  try {
    const decoded = await loadBuffer(context, url);
    if (!shouldPlay() || context.state !== "running") return;
    // Coalesce same-sound bursts after decode to avoid clipping; each sound keeps its own slot.
    if (context.currentTime < (playingUntil.get(url) ?? 0)) return;
    const source = context.createBufferSource();
    source.buffer = decoded;
    source.connect(context.destination);
    source.start();
    playingUntil.set(url, context.currentTime + decoded.duration);
  } catch {
    // A failed load is retried on the next alert.
  }
}

let originalFavicon: HTMLLinkElement | undefined;
let badgeFavicon: HTMLLinkElement | undefined;

function setBadge(count: number) {
  let image: string | null = null;
  if (count > 0) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#e5484d";
      context.beginPath();
      context.arc(32, 32, 28, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "white";
      context.font = `600 ${count > 9 ? 30 : 40}px "Segoe UI", sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(count > 9 ? "9+" : String(count), 32, 34);
      image = canvas.toDataURL("image/png");
    }
  }
  if (image) {
    if (!badgeFavicon) {
      originalFavicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? undefined;
      badgeFavicon = document.createElement("link");
      badgeFavicon.rel = "icon";
      badgeFavicon.type = "image/png";
      badgeFavicon.sizes.value = "64x64";
      originalFavicon?.remove();
      document.head.append(badgeFavicon);
    }
    badgeFavicon.href = image;
  } else if (badgeFavicon) {
    badgeFavicon.remove();
    badgeFavicon = undefined;
    if (originalFavicon) document.head.append(originalFavicon);
    originalFavicon = undefined;
  }
}

const isWindows = () => /^Win/i.test(navigator.platform);

/** Plays sounds and shows system notifications for the mode it's given, and reports their clicks. */
export const threadNotifier: ResourceImplementation<"threadNotifier"> = (_params, r) => {
  const pending = new Map<string, { ThreadId: string; Notification: Notification }>();
  const clearPending = () => {
    for (const entry of pending.values()) entry.Notification.close();
    pending.clear();
    setBadge(0);
  };
  const closePending = (closes: (threadId: string) => boolean) => {
    for (const [tag, entry] of pending) {
      if (!closes(entry.ThreadId)) continue;
      entry.Notification.close();
      pending.delete(tag);
    }
    setBadge(pending.size);
  };
  let sequence = 0;
  let onlyWhenNeeded = false;
  let mode: INotificationMode = "off";
  let stopModeListeners = () => {};
  const applyMode = (next: INotificationMode) => {
    if (next === mode) return;
    mode = next;
    stopModeListeners();
    clearPending();
    const stops: Array<() => void> = [];
    if (hasDesktopNotifications(next)) {
      window.addEventListener("focus", clearPending);
      stops.push(() => {
        window.removeEventListener("focus", clearPending);
        clearPending();
      });
    }
    if (hasNotificationSound(next)) {
      document.addEventListener("pointerdown", unlockAudio);
      document.addEventListener("keydown", unlockAudio);
      stops.push(() => {
        document.removeEventListener("pointerdown", unlockAudio);
        document.removeEventListener("keydown", unlockAudio);
      });
    }
    stopModeListeners = () => {
      for (const stop of stops) stop();
    };
  };
  // Toast ids by thread, so opening the thread or turning in-app off closes them.
  const toasts = new Map<string, string[]>();
  const closeToasts = (threadId?: string) => {
    for (const [id, held] of toasts) {
      if (threadId !== undefined && id !== threadId) continue;
      for (const toast of held) closeThreadToast(toast);
      toasts.delete(id);
    }
  };
  let inApp = false;
  r.signal.addEventListener("abort", () => {
    stopModeListeners();
    closeToasts();
  });
  r.methods({
    setMode: (_ctx, next, nextInApp, nextOnlyWhenNeeded) => {
      applyMode(next);
      inApp = nextInApp;
      onlyWhenNeeded = nextOnlyWhenNeeded;
      if (!inApp) closeToasts();
    },
    opened: (_ctx, threadId) => closeToasts(threadId),
    visited: (_ctx, threadIds) => {
      const visited = new Set(threadIds);
      closePending((threadId) => visited.has(threadId));
    },
    filtered: (_ctx, threadIds) => {
      const shown = new Set(threadIds);
      closePending((threadId) => !shown.has(threadId));
      for (const threadId of toasts.keys()) if (!shown.has(threadId)) closeToasts(threadId);
    },
    // Follows onGuide in apps/web/src/components/pullRequest/guide/PullRequestGuideRunCoordinator.tsx.
    guide: (_ctx, note) => {
      const looking = document.visibilityState === "visible" && document.hasFocus();
      if (looking && note.Shown) return;
      if (hasNotificationSound(mode))
        void playSound(note.Failure === null ? "completion" : "input", () =>
          hasNotificationSound(mode),
        );
      const open = () => void r.emit({ OpenedGuide: { ...note.Reference } });
      const title = note.Failure === null ? "Review guide ready" : "Review guide failed";
      if (looking) {
        showGuideToast({ Title: title, Name: note.Name, Failure: note.Failure }, open);
        return;
      }
      if (
        !hasDesktopNotifications(mode) ||
        typeof Notification === "undefined" ||
        Notification.permission !== "granted"
      )
        return;
      try {
        const notification = new Notification(title, {
          body: broadcastText(note.Name),
          tag: note.Tag,
          silent: true,
        });
        notification.addEventListener("click", () => {
          notification.close();
          window.focus();
          open();
        });
      } catch {
        // Some browsers expose Notification but reject desktop presentation.
      }
    },
    show: (_ctx, note) => {
      const alerts = alertMode(mode, note.Kind, onlyWhenNeeded);
      if (hasNotificationSound(alerts)) void playSound(note.Kind, () => hasNotificationSound(mode));
      if (
        inApp &&
        note.InApp &&
        !note.Viewing &&
        document.visibilityState === "visible" &&
        document.hasFocus()
      ) {
        const forget = () => {
          const left = (toasts.get(note.ThreadId) ?? []).filter((held) => held !== id);
          if (left.length === 0) toasts.delete(note.ThreadId);
          else toasts.set(note.ThreadId, left);
        };
        const id = showThreadToast(note, () => void r.emit({ Opened: note.ThreadId }), forget);
        toasts.set(note.ThreadId, [...(toasts.get(note.ThreadId) ?? []), id]);
        return;
      }
      if (
        !hasDesktopNotifications(alerts) ||
        (document.visibilityState === "visible" && document.hasFocus()) ||
        typeof Notification === "undefined" ||
        Notification.permission !== "granted"
      )
        return;
      const windows = isWindows();
      try {
        const notification = new Notification(broadcastText(note.Title), {
          body: broadcastText(note.Body),
          // Closing the previous banner must not withdraw its replacement with the same native ID.
          tag: windows ? `${note.Tag}-${(sequence += 1)}` : note.Tag,
          silent: true,
          // Windows drops clicks after a toast moves into Notification Center.
          requireInteraction: note.Kind === "completion" && windows,
        });
        pending.get(note.Tag)?.Notification.close();
        pending.set(note.Tag, { ThreadId: note.ThreadId, Notification: notification });
        setBadge(pending.size);
        notification.addEventListener("click", () => {
          notification.close();
          window.focus();
          void r.emit({ Opened: note.ThreadId });
        });
      } catch {
        // Some browsers expose Notification but reject desktop presentation.
      }
    },
  });
};

export type INotificationPermission = "granted" | "denied" | "unsupported" | "unavailable";

interface IChooseNotificationModeEffect extends Effect {
  $Type: "chooseNotificationMode";
  Mode: INotificationMode;
}

/**
 * Unlocks sound and asks for permission to notify, as choosing a mode in stock's settings does.
 * Runs from the choosing gesture, which browsers want for both.
 */
export const chooseNotificationModeEffect = defineEffect<
  IChooseNotificationModeEffect,
  INotificationPermission
>("chooseNotificationMode");

// Follows NotificationSettings in apps/web/src/components/settings/NotificationSettings.tsx.
export const chooseNotificationModeImpl = implementation(
  chooseNotificationModeEffect,
  async (effect): Promise<INotificationPermission> => {
    if (hasNotificationSound(effect.Mode)) unlockAudio();
    if (!hasDesktopNotifications(effect.Mode)) return "granted";
    if (typeof Notification === "undefined" || !window.isSecureContext) return "unsupported";
    try {
      return (await Notification.requestPermission()) === "granted" ? "granted" : "denied";
    } catch {
      return "unavailable";
    }
  },
);
