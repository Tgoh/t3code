import {
  type AssetResource,
  type KeybindingCommand,
  type KeybindingShortcut,
  MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
  THREAD_JUMP_KEYBINDING_COMMANDS,
} from "@t3tools/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_CONTAIN_SCROLL_FRAGMENT,
  HTML_RENDER_DEFAULT_FONTS,
  HTML_RENDER_FULLSCREEN_PARAM,
  htmlRenderFileName,
  htmlRenderFrameHeight,
  htmlRenderHeightFollower,
  type HtmlRenderReference,
  htmlRenderResult,
  type HtmlRenderShortcut,
  htmlRenderShortcutsMessage,
  htmlRenderTheme,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  readHtmlRenderContentHeight,
  readHtmlRenderImageRequest,
  readHtmlRenderKeyDown,
  readHtmlRenderLinkRequest,
} from "@t3tools/shared/htmlRender";
import {
  isMacPlatform,
  matchesKeybindingShortcut,
  normalizeEventKey,
} from "@t3tools/shared/keybindings";
import {
  T3_CODE_DARK_THEME_COLORS,
  T3_CODE_LIGHT_THEME_COLORS,
} from "@t3tools/shared/themePalettes";
import {
  useResource,
  useProvider,
  useEntity,
  createProvider,
  useDispatch,
  useSelect,
} from "treflex-solid";
import { createEffect, createMemo, createSignal, onSettled, Show, untrack } from "solid-js";

import type { IColorScheme } from "./colorScheme";
import Environment from "./Environment";
import { Maximize2, Minus, Plus, X } from "./icons";
import { MediaDialog } from "./ImageDialog";
import { clockNow } from "./timestamps";
import { EMPTY_MEDIA_URL, type IMediaUrl, loadMediaUrl, MIN_URL_LIFE_MS } from "./markdownImage";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { Dialog, DialogPopup, DialogTitle } from "./ui/Dialog";
import { ERROR_TEXT } from "./ui/notice";
import { Presence } from "./ui/Presence";
import { rowConnection } from "./Shell";
import { colorScheme } from "./Preferences";
import { keybindings } from "./Environment";

// Follows HTML_RENDER_SHORTCUT_COMMANDS in apps/web/src/components/files/BrowserDocumentFrame.tsx.
/**
 * The page reports the keys, and a page script can report any key it likes, so only commands
 * that change what the reader sees are here, never one that changes a thread.
 */
const HTML_RENDER_SHORTCUT_COMMANDS: ReadonlySet<KeybindingCommand> = new Set([
  "commandPalette.toggle",
  "filePicker.toggle",
  "projectSearch.toggle",
  "chat.find",
  "sidebar.toggle",
  "rightPanel.toggle",
  "rightPanel.toggleMaximized",
  "threadPanel.toggle",
  "terminal.toggle",
  "preview.toggle",
  "navigation.back",
  "navigation.forward",
  "thread.previous",
  "thread.next",
  ...THREAD_JUMP_KEYBINDING_COMMANDS,
  ...MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
]);

// Follows getStandardThemeColors in apps/web/src/themePalette.ts; this client has no theme presets.
const STANDARD_COLORS = {
  light: T3_CODE_LIGHT_THEME_COLORS,
  dark: { ...T3_CODE_DARK_THEME_COLORS, canvas: "#000000" },
};

export const pageTheme = (scheme: IColorScheme) =>
  htmlRenderTheme(STANDARD_COLORS[scheme], scheme, HTML_RENDER_DEFAULT_FONTS);

const shortcutKey = (shortcut: HtmlRenderShortcut) =>
  [
    shortcut.key,
    shortcut.metaKey ? "meta" : "",
    shortcut.ctrlKey ? "ctrl" : "",
    shortcut.shiftKey ? "shift" : "",
    shortcut.altKey ? "alt" : "",
  ].join("|");

const observeWidth = (set: (width: number) => void) =>
  cleanupRef((box: HTMLElement) => {
    set(box.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) set(Math.round(entry.contentRect.width));
    });
    observer.observe(box);
    return () => observer.disconnect();
  });

const MAX_MEASURED_CONTENT_HEIGHTS = 200;

// The height each render's page last reported, so a remounted frame opens at it before its page loads.
const measuredContentHeights = new Map<string, number>();

function rememberContentHeight(attachmentId: string, height: number) {
  measuredContentHeights.delete(attachmentId);
  measuredContentHeights.set(attachmentId, height);
  if (measuredContentHeights.size > MAX_MEASURED_CONTENT_HEIGHTS) {
    const oldest = measuredContentHeights.keys().next().value;
    if (oldest !== undefined) measuredContentHeights.delete(oldest);
  }
}

/** The server adds a script to a page asked for this way, which passes on an Escape it doesn't use. */
function fullscreenSrc(url: string): string {
  const src = new URL(url, window.location.href);
  src.searchParams.set(HTML_RENDER_FULLSCREEN_PARAM, "");
  return src.href;
}

// Follows HtmlRenderFrame in apps/web/src/components/chat/HtmlRenderFrame.tsx.
export function HtmlRenderFrame(props: { htmlRender: HtmlRenderReference }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const resource = untrack(() => ({
    _tag: "attachment" as const,
    attachmentId: props.htmlRender.attachmentId,
    fileName: htmlRenderFileName(props.htmlRender.title),
    mimeType: "text/html",
    disposition: "inline" as const,
  }));
  const asset = useProvider(MediaUrlProvider, () => ({ ...EMPTY_MEDIA_URL }));
  const dispatch = useDispatch();
  const assetState = useEntity(asset);
  const mint = () => dispatch(loadMediaUrl, asset, environmentState().EnvironmentId, resource);
  onSettled(() => {
    void mint();
  });
  const [width, setWidth] = createSignal(HTML_RENDER_COLUMN_WIDTH);
  const [contentHeight, setContentHeight] = createSignal(
    measuredContentHeights.get(resource.attachmentId),
  );
  const height = () => htmlRenderFrameHeight(props.htmlRender, width(), contentHeight());
  // The frame keeps the first URL it loads, so a later mint doesn't reload the page.
  const src = createMemo<string | null>((first = null) => first ?? assetState().Url);
  const [expandedSrc, setExpandedSrc] = createSignal<string | null>(null);
  const [unavailable, setUnavailable] = createSignal(false);
  const expand = async () => {
    setUnavailable(false);
    const expiresAt = assetState().ExpiresAt;
    if (expiresAt === null || expiresAt - clockNow() <= MIN_URL_LIFE_MS) await mint();
    const url = assetState().Failed ? null : assetState().Url;
    if (url === null) setUnavailable(true);
    else setExpandedSrc(fullscreenSrc(url));
  };
  return (
    <div>
      <div
        ref={observeWidth(setWidth)}
        class="group/html-render relative"
        style={{ height: `${height()}px` }}
      >
        <Show
          when={src()}
          fallback={
            <Show when={assetState().Failed}>
              <p class="flex size-full items-center justify-center text-muted-foreground text-xs">
                Unable to load {props.htmlRender.title}
              </p>
            </Show>
          }
        >
          {(shown) => (
            <>
              <HtmlRenderDocument
                src={shown()}
                title={props.htmlRender.title}
                class="block size-full"
                containScroll
                onContentHeight={(measured) => {
                  rememberContentHeight(resource.attachmentId, measured);
                  setContentHeight(measured);
                }}
              />
              <div class="absolute end-2 top-2 flex gap-1 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100">
                <Button
                  aria-label="Open full screen"
                  data-tip="Open full screen"
                  data-tip-side="left"
                  size="icon-xs"
                  variant="glass"
                  onClick={() => void expand()}
                >
                  <Maximize2 class="size-3.5" />
                </Button>
              </div>
            </>
          )}
        </Show>
      </div>
      <Show when={unavailable()}>
        <p role="alert" class={ERROR_TEXT}>
          Page unavailable. Reconnect to the environment and try again.
        </p>
      </Show>
      <Presence when={expandedSrc()}>
        {(shown) => (
          <ExpandedHtmlRender
            src={shown()}
            resource={resource}
            htmlRender={props.htmlRender}
            onClose={() => setExpandedSrc(null)}
          />
        )}
      </Presence>
    </div>
  );
}

const MediaUrlProvider = createProvider<IMediaUrl>("MediaUrl", { component: true });

// Follows ExpandedHtmlRender in apps/web/src/components/chat/HtmlRenderFrame.tsx and
// useOpenAssetUrlState in apps/web/src/assets/openAssetUrl.ts.
/** The full-screen page. One that a dropped connection left unfinished loads again afterwards. */
function ExpandedHtmlRender(props: {
  src: string;
  resource: AssetResource;
  htmlRender: HtmlRenderReference;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const stream = useResource(() => environmentState().Replica.Shell, "Shell/Stream");
  const connected = () => rowConnection(stream.status()) === "connected";
  const asset = useProvider(MediaUrlProvider, () => ({ ...EMPTY_MEDIA_URL }));
  const dispatch = useDispatch();
  const assetState = useEntity(asset);
  const [src, setSrc] = createSignal(untrack(() => props.src));
  const [completeSrc, setCompleteSrc] = createSignal<string | null>(null);
  let lost = false;
  const reload = async () => {
    await dispatch(loadMediaUrl, asset, environmentState().EnvironmentId, props.resource);
    const url = assetState().Failed ? null : assetState().Url;
    if (url !== null && !lost && src() !== completeSrc()) setSrc(fullscreenSrc(url));
  };
  createEffect(connected, (now) => {
    if (!now) lost = true;
    else if (lost) {
      lost = false;
      if (untrack(src) !== untrack(completeSrc)) void reload();
    }
  });
  return (
    <HtmlRenderDialog
      src={src()}
      htmlRender={props.htmlRender}
      onComplete={setCompleteSrc}
      onClose={props.onClose}
    />
  );
}

// Follows HtmlRenderDocument in apps/web/src/components/files/BrowserDocumentFrame.tsx.
/** Keeps its first URL while mounted, since signing it again must not reload the page. */
function HtmlRenderDocument(props: {
  src: string;
  title: string;
  class: string;
  /** Keeps the page's scrollIntoView calls from scrolling the host, for frames inline in the chat. */
  containScroll?: boolean;
  onContentHeight: (height: number) => void;
  /** The page has reported its height and finished loading, so it isn't an error or cut page. */
  onComplete?: () => void;
  /** Given for a page that takes the focus, whose Escape comes here when the page doesn't use it. */
  onUnhandledEscape?: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentColorScheme = useSelect(colorScheme, environment);
  const environmentKeybindings = useSelect(keybindings, environment);
  const theme = createMemo(() => pageTheme(environmentColorScheme()));
  const src = untrack(
    () =>
      `${props.src.split("#", 1)[0]}${htmlRenderThemeFragment(theme())}${props.containScroll ? HTML_RENDER_CONTAIN_SCROLL_FRAGMENT : ""}`,
  );
  const [frame, setFrame] = createSignal<HTMLIFrameElement>();
  const [loaded, setLoaded] = createSignal(false);
  const [image, setImage] = createSignal<ReturnType<typeof readHtmlRenderImageRequest> | null>(
    null,
  );
  const post = (message: unknown) => frame()?.contentWindow?.postMessage(message, "*");
  const mac = isMacPlatform(navigator.platform);
  const resolve = (shortcut: KeybindingShortcut): HtmlRenderShortcut => ({
    key: shortcut.key,
    metaKey: shortcut.metaKey || (shortcut.modKey && mac),
    ctrlKey: shortcut.ctrlKey || (shortcut.modKey && !mac),
    shiftKey: shortcut.shiftKey,
    altKey: shortcut.altKey,
  });
  // Replays only Cmd/Ctrl chords exclusive to allowed commands, whatever their `when`; live
  // resolution could otherwise type in the composer.
  const shortcuts = createMemo(() => {
    const bindings = environmentKeybindings();
    const blocked = bindings
      .filter((binding) => !HTML_RENDER_SHORTCUT_COMMANDS.has(binding.command))
      .map((binding) => resolve(binding.shortcut));
    const allowed = new Map<string, HtmlRenderShortcut>();
    for (const { command, shortcut } of bindings) {
      if (
        HTML_RENDER_SHORTCUT_COMMANDS.has(command) &&
        (shortcut.metaKey || shortcut.ctrlKey || shortcut.modKey)
      ) {
        const resolved = resolve(shortcut);
        allowed.set(shortcutKey(resolved), resolved);
      }
    }
    return { allowed: [...allowed.values()], blocked };
  });
  const postTheme = () => post(htmlRenderThemeMessage(theme()));
  const postShortcuts = () =>
    post(htmlRenderShortcutsMessage(shortcuts().allowed, shortcuts().blocked));
  createEffect(
    () => [frame(), theme()],
    () => {
      untrack(postTheme);
    },
  );
  createEffect(
    () => [frame(), shortcuts()],
    () => {
      untrack(postShortcuts);
    },
  );
  // Pages can forge key and code pairs: a pair matching another binding is refused, and a named
  // key must match the shortcut.
  const isShortcut = (key: NonNullable<ReturnType<typeof readHtmlRenderKeyDown>>) => {
    const matches = (shortcut: HtmlRenderShortcut) =>
      matchesKeybindingShortcut(key, { ...shortcut, modKey: false }, navigator.platform);
    const allowed = shortcuts().allowed.filter(matches);
    return (
      allowed.length > 0 &&
      !shortcuts().blocked.some(matches) &&
      (key.key.length === 1 ||
        key.key === "Dead" ||
        allowed.some((shortcut) => shortcut.key === normalizeEventKey(key.key)))
    );
  };
  const [hasHeight, setHasHeight] = createSignal(false);
  const report = (step: "height" | "loaded") => {
    const before = untrack(hasHeight) && untrack(loaded);
    const height = step === "height" || untrack(hasHeight);
    const complete = height && (step === "loaded" || untrack(loaded));
    if (step === "height") setHasHeight(true);
    if (!before && complete) props.onComplete?.();
  };
  const followHeight = htmlRenderHeightFollower();
  // Links, keys and images need frame focus and recent reader activity: a page can take focus by
  // script, so this blocks opens on load, though not a page that waits for the reader's next input.
  const onMessage = (element: HTMLIFrameElement, event: MessageEvent) => {
    const height = readHtmlRenderContentHeight(event.data);
    if (height !== undefined) {
      report("height");
      props.onContentHeight(followHeight(height, event.timeStamp));
      return;
    }
    if (document.activeElement !== element) return;
    const key = readHtmlRenderKeyDown(event.data);
    // Escape doesn't count as reader activity.
    if (key?.key === "Escape") {
      if (image() === null) props.onUnhandledEscape?.();
      return;
    }
    if (navigator.userActivation?.isActive === false) return;
    const link = readHtmlRenderLinkRequest(event.data);
    if (link !== undefined) {
      window.open(link.url, "_blank", "noopener,noreferrer");
      element.contentWindow?.postMessage(htmlRenderResult(link.id), "*");
      return;
    }
    if (key !== undefined) {
      if (isShortcut(key)) {
        element.dispatchEvent(
          new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true }),
        );
      }
      return;
    }
    const request = readHtmlRenderImageRequest(event.data);
    if (request !== undefined) setImage(request);
  };
  // Listens from the ref, before the first load, since a fast page posts its height at once.
  const attach = cleanupRef((element: HTMLIFrameElement) => {
    setFrame(element);
    const listener = (event: MessageEvent) => {
      if (event.source === element.contentWindow) onMessage(element, event);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  });
  return (
    <>
      <iframe
        ref={attach}
        src={src}
        title={props.title}
        // Never allow-same-origin: the opaque origin keeps the page out of the app's session.
        sandbox="allow-scripts allow-forms"
        allow="fullscreen"
        loading={props.onUnhandledEscape === undefined ? "lazy" : "eager"}
        onLoad={(event) => {
          report("loaded");
          setLoaded(true);
          const element = event.currentTarget;
          // A navigation can leave the frame focused while keys still go to the old document.
          if (props.onUnhandledEscape !== undefined && document.activeElement === element)
            element.contentWindow?.focus();
          postTheme();
          postShortcuts();
        }}
        // Matches the blank document's scheme to avoid a white flash in dark mode, then follows the app.
        class={`border-0 scheme-light ${props.class}`}
        style={loaded() ? { "color-scheme": theme().appearance } : undefined}
      />
      <Presence when={image()}>
        {(shown) => (
          <MediaDialog
            items={shown().images.map(({ src, name }) => ({
              Kind: "image",
              Name: name,
              Src: src,
              Source: { Direct: src },
            }))}
            index={shown().index}
            onClose={() => setImage(null)}
          />
        )}
      </Presence>
    </>
  );
}

// Follows HtmlRenderDialog in apps/web/src/components/chat/HtmlRenderDialog.tsx.
function HtmlRenderDialog(props: {
  src: string;
  htmlRender: HtmlRenderReference;
  /** The page at `src` loaded in full. */
  onComplete: (src: string) => void;
  onClose: () => void;
}) {
  const [zoom, setZoom] = createSignal(1);
  const [width, setWidth] = createSignal(HTML_RENDER_COLUMN_WIDTH);
  const [contentHeight, setContentHeight] = createSignal<number>();
  // Zoom divides the page's layout width, so the page reflows to fill the card at every level,
  // and the frame is as tall as the page so only the card scrolls.
  const height = () => htmlRenderFrameHeight(props.htmlRender, width() / zoom(), contentHeight());
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup
        variant="media"
        showCloseButton={false}
        bottomStickOnMobile={false}
        class="row-start-1"
        initialFocus={(popup) => popup.querySelector("iframe")}
      >
        <DialogTitle class="sr-only">Expanded {props.htmlRender.title} preview</DialogTitle>
        {/* 1144px is the widest the server measures a page; pages are written for the reply column. */}
        <div class="relative w-[min(92vw,1176px)]">
          <Button
            aria-label="Close"
            size="icon-xs"
            variant="media-close"
            class="absolute right-0 -top-10 z-20"
            onClick={() => props.onClose()}
          >
            <X />
          </Button>
          {/* Keeps the measured width fixed when a page reflows just enough to toggle the scrollbar. */}
          <div class="max-h-[min(86vh,calc(100vh-160px))] [scrollbar-gutter:stable] overflow-y-auto overscroll-contain rounded-lg bg-background p-4 shadow-2xl ring-1 ring-border/70">
            <div ref={observeWidth(setWidth)}>
              <div style={{ zoom: zoom(), height: `${height()}px` }}>
                <Show when={props.src} keyed>
                  {(src) => (
                    <HtmlRenderDocument
                      src={src}
                      title={props.htmlRender.title}
                      class="block size-full outline-none"
                      onUnhandledEscape={props.onClose}
                      onContentHeight={setContentHeight}
                      onComplete={() => props.onComplete(src)}
                    />
                  )}
                </Show>
              </div>
            </div>
          </div>
          <div class="mt-2 flex min-w-0 items-center justify-center gap-3 text-xs text-white/80">
            <span class="truncate">{props.htmlRender.title}</span>
            <div class="flex shrink-0 items-center gap-1">
              <Button
                aria-label="Zoom out"
                size="icon-sm"
                variant="overlay"
                disabled={zoom() === 0.5}
                onClick={() => setZoom((value) => value - 0.25)}
              >
                <Minus />
              </Button>
              <Button
                aria-label="Reset zoom"
                size="sm"
                variant="overlay"
                onClick={() => setZoom(1)}
              >
                {Math.round(zoom() * 100)}%
              </Button>
              <Button
                aria-label="Zoom in"
                size="icon-sm"
                variant="overlay"
                disabled={zoom() === 2}
                onClick={() => setZoom((value) => value + 0.25)}
              >
                <Plus />
              </Button>
            </div>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
