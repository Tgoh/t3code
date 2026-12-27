import {
  makeMcpAppHost,
  McpAppHostRefusal,
  mcpAppStyleVariables,
  mcpResourceBytes,
  type McpAppCallToolResult,
  type McpAppDisplayMode,
  type McpAppHost,
  type McpAppHostContext,
} from "@t3tools/client-runtime/mcp-apps";
import {
  clampMcpAppHeight,
  MCP_APP_COLOR_SCHEME_PARAM,
  MCP_APP_DEFAULT_HEIGHT,
  MCP_APP_MAX_HEIGHT,
  mcpAppAllowAttribute,
  mcpAppFileName,
  type McpAppReference,
} from "@t3tools/shared/mcpApp";
import { attempt, type OpenGenerator, open, action } from "treflex";
import { useProvider, useDispatch, useEntity, useSelect, createProvider } from "treflex-solid";
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import Environment from "./Environment";
import { pageTheme } from "./HtmlRender";
import { Minimize2 } from "./icons";
import { type IMcpAppRequest, mcpAppEffect, turnItemEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { randomId } from "./Infrastructure/randomId";
import { EMPTY_MEDIA_URL, type IMediaUrl, loadMediaUrl } from "./markdownImage";
import { attachMcpAppDocumentLink } from "./mcpAppDocumentLink";
import OpenThread from "./OpenThread";
import ThreadSession from "./ThreadSession";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button } from "./ui/Button";
import { Presence } from "./ui/Presence";
import { threadLinkTarget } from "./userMessage";
import { colorScheme } from "./Preferences";
import { openThreadLink } from "./Environment";
import { pendingApprovalIds, pendingQuestionIds } from "./OpenThread";
import { sendAppMessage } from "./ThreadSession";

// The version stock reports when its build sets none.
const HOST_VERSION = "0.0.0";

// Stock's box and frame classes, resolved per mode since there's no tailwind-merge here.
const INLINE_BOX =
  "block! static! size-full overflow-hidden m-0 border-0 bg-transparent p-0 text-inherit";
const FULLSCREEN_BOX =
  "fixed inset-0 m-0 flex h-dvh max-h-none w-dvw max-w-none flex-col overflow-hidden border-0 bg-background p-0";
const INLINE_FRAME = "block h-full w-full border-0";
const FULLSCREEN_FRAME = "block min-h-0 w-full flex-1 border-0";

/** What a rendered app holds: its document's URL, the call that opened it and its tool's definition. */
interface IMcpApp extends IMediaUrl<IMcpApp> {
  ToolCall: { Arguments: unknown; Result: McpAppCallToolResult | undefined } | null;
  ToolDefinition: unknown;
}

interface IAppDocument {
  Src: string;
  Proof: string;
}

interface IAppTarget {
  EnvironmentId: string;
  ThreadId: string;
  ItemId: string;
}

// Follows the turn-item detail and tool-info queries McpAppFrame reads in
// apps/web/src/components/chat/McpAppFrame.tsx.
const loadAppContext = action(function* loadAppContext(
  draft: IMcpApp,
  target: IAppTarget,
  tool: string,
): OpenGenerator {
  const [itemFailure, item] = yield* attempt(open(turnItemEffect(target)), ServerError);
  if (!itemFailure && item?.type === "dynamic_tool") {
    draft.ToolCall = {
      Arguments: item.input,
      Result: (item.output as { result?: McpAppCallToolResult } | undefined)?.result,
    };
  }
  const [infoFailure, info] = yield* attempt(
    open(mcpAppEffect({ ...target, Request: { Kind: "toolInfo", Name: tool } })),
    ServerError,
  );
  if (!infoFailure) draft.ToolDefinition = (info as { tool?: unknown } | null)?.tool;
});

type IAppAnswer = { Value: unknown } | { Error: string };

const askServer = action(function* askServer(
  _draft: IMcpApp,
  target: IAppTarget,
  request: IMcpAppRequest,
): OpenGenerator<IAppAnswer> {
  const [failure, value] = yield* attempt(
    open(mcpAppEffect({ ...target, Request: request })),
    ServerError,
  );
  return failure ? { Error: failure.message } : { Value: value };
});

const fullscreenSupported =
  typeof HTMLElement !== "undefined" && "popover" in HTMLElement.prototype;

const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
// Excludes activation left by input elsewhere in the app.
const PAGE_ACTIVATION_MS = 5_000;

// Frame input doesn't bubble here, and an app can refocus itself, so focus alone can't exclude
// activation from input elsewhere in the app.
let lastPageInputAt = Number.NEGATIVE_INFINITY;
if (typeof window !== "undefined") {
  const note = () => {
    lastPageInputAt = performance.now();
  };
  if (navigator.userActivation?.isActive) note();
  for (const type of ["pointerdown", "pointerup", "touchend", "keydown"] as const) {
    window.addEventListener(type, note, true);
  }
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Browsers may start the download after the click's task.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Follows resolveConfirmDialogCopy in apps/web/src/components/ConfirmDialogHost.tsx.
function confirmCopy(message: string): { Title: string; Description: string | null } {
  const lines = message.trim().split("\n");
  const index = lines.findIndex((line) => /[?？]$/.test(line.trim()));
  if (index < 0) return { Title: "Confirm action", Description: message.trim() };
  const description = lines
    .filter((_, at) => at !== index)
    .join("\n")
    .trim();
  return { Title: lines[index]!.trim(), Description: description || null };
}

const refuse = (message: string) => new McpAppHostRefusal({ message });

/** State reads are view proxies, which `postMessage` can't clone, so the host gets copies. */
const plain = <T,>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

// Follows McpAppFrame in apps/web/src/components/chat/McpAppFrame.tsx.
export function McpAppFrame(props: {
  app: McpAppReference;
  /** The thread that ran the tool, which differs from the shown one for an inherited row. */
  threadId: string;
  itemId: string;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const environmentColorScheme = useSelect(colorScheme, environment);
  const thread = useProvider(OpenThread);
  const threadPendingApprovalIds = useSelect(pendingApprovalIds, thread);
  const threadPendingQuestionIds = useSelect(pendingQuestionIds, thread);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const app = untrack(() => props.app);
  const target = (): IAppTarget => ({
    EnvironmentId: environmentState().EnvironmentId,
    ThreadId: props.threadId,
    ItemId: props.itemId,
  });
  const local = useProvider(McpAppProvider, () => ({
    ...EMPTY_MEDIA_URL,
    ToolCall: null,
    ToolDefinition: undefined,
  }));
  const localState = useEntity(local);
  // Each opened document gets its own id, so the bridge answers only the document signed for it.
  const mint = () =>
    dispatch(loadMediaUrl, local, environmentState().EnvironmentId, {
      _tag: "attachment",
      attachmentId: app.attachmentId,
      fileName: mcpAppFileName(app),
      mimeType: "text/html",
      disposition: "inline",
      renderIntent: "mcp-app",
      mcpAppDocumentId: randomId(),
    });
  onSettled(() => {
    void mint();
    void dispatch(loadAppContext, local, target(), app.tool);
  });
  const theme = createMemo(() => pageTheme(environmentColorScheme()));
  const awaitingUser = () =>
    threadPendingApprovalIds().length > 0 || threadPendingQuestionIds().length > 0;
  const [width, setWidth] = createSignal(0);
  const [height, setHeight] = createSignal(MCP_APP_DEFAULT_HEIGHT);
  const [navigatedAway, setNavigatedAway] = createSignal(false);
  const [bridgeMissing, setBridgeMissing] = createSignal(false);
  const [displayMode, setDisplayMode] = createSignal<McpAppDisplayMode>("inline");
  const [closed, setClosed] = createSignal(false);
  const [generation, setGeneration] = createSignal(0);
  const [asking, setAsking] = createSignal<{ Message: string; Answer: (yes: boolean) => void }>();
  const [box, setBox] = createSignal<HTMLDivElement>();
  const [frame, setFrame] = createSignal<HTMLIFrameElement>();
  const [host, setHost] = createSignal<McpAppHost | null>(null);

  // The frame keeps its first URL for each document, since a new one would reload the app.
  const page = createMemo<{ Generation: number; Document: IAppDocument | null }>(
    (held = { Generation: 0, Document: null }) => {
      const current = generation();
      if (held.Generation === current && held.Document !== null) return held;
      // A failed mint leaves the previous, possibly expired, URL in place.
      const url = localState().Failed ? null : localState().Url;
      const proof = localState().McpAppDocumentProof;
      if (url === null || proof === null) return { Generation: current, Document: null };
      // The app paints before `ui/initialize`, so it reads the first scheme from its URL.
      const absolute = new URL(url, location.href);
      absolute.searchParams.set(MCP_APP_COLOR_SCHEME_PARAM, untrack(theme).appearance);
      return { Generation: current, Document: { Src: absolute.toString(), Proof: proof } };
    },
  );

  // An approval goes inline so it stays above the app.
  createEffect(awaitingUser, (waiting) => {
    if (waiting) setDisplayMode("inline");
  });

  const ask = (message: string) => {
    setDisplayMode("inline");
    return new Promise<boolean>((resolve) => {
      asking()?.Answer(false);
      setAsking({
        Message: message,
        Answer: (yes) => {
          setAsking(undefined);
          resolve(yes);
        },
      });
    });
  };
  const request = async (ask: IMcpAppRequest) => {
    const answer = await dispatch(askServer, local, target(), ask);
    if (answer === undefined || "Error" in answer) {
      throw refuse(answer?.Error.trim() ? answer.Error : "Request failed.");
    }
    return answer.Value;
  };

  const hostContext = (): McpAppHostContext => ({
    theme: theme().appearance,
    styles: { variables: mcpAppStyleVariables(theme().variables) },
    displayMode: displayMode(),
    availableDisplayModes: fullscreenSupported ? ["inline", "fullscreen"] : ["inline"],
    containerDimensions:
      displayMode() === "fullscreen"
        ? {
            width: frame()?.clientWidth || window.innerWidth,
            height: frame()?.clientHeight || window.innerHeight,
          }
        : { width: width(), maxHeight: MCP_APP_MAX_HEIGHT },
    platform: "web",
    locale: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    userAgent: `t3-code/${HOST_VERSION}`,
    deviceCapabilities: {
      touch: window.matchMedia("(pointer: coarse)").matches,
      hover: window.matchMedia("(hover: hover)").matches,
    },
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    ...(localState().ToolDefinition === undefined
      ? {}
      : { toolInfo: { tool: plain(localState().ToolDefinition) } }),
  });

  // The host belongs to this frame element, which a reopened document replaces.
  const attachFrame = (proof: string) => {
    let detach: (() => void) | undefined;
    onCleanup(() => detach?.());
    return (element: HTMLIFrameElement) => {
      setFrame(element);
      let current = true;
      // A reply that lands after the document went away must not act for it.
      const requireCurrentDocument = () => {
        if (!current) throw refuse("The app document was closed.");
      };
      const documentLink = attachMcpAppDocumentLink(
        element,
        proof,
        (data) => made.receive(data),
        (reason) => {
          current = false;
          made.dispose();
          if (reason === "missing") setBridgeMissing(true);
          else setNavigatedAway(true);
          setDisplayMode("inline");
        },
      );
      const made = makeMcpAppHost({
        app,
        hostVersion: HOST_VERSION,
        post: documentLink.post,
        hostContext: () => untrack(hostContext),
        callTool: async ({ name, arguments: args }) => {
          const info = (await request({ Kind: "toolInfo", Name: name })) as {
            callable: boolean;
            readOnly: boolean;
            title?: string;
          };
          requireCurrentDocument();
          if (!info.callable) throw refuse("This app cannot call that tool.");
          if (!info.readOnly) {
            const approved = await ask(
              `Allow ${app.server} to run ${info.title ?? name}?\n${JSON.stringify(args, null, 2)}`,
            );
            if (!approved) throw refuse("Declined by the user.");
          }
          requireCurrentDocument();
          return (await request({
            Kind: "callTool",
            Name: name,
            Arguments: args,
          })) as McpAppCallToolResult;
        },
        readResource: ({ uri }) => request({ Kind: "readResource", Uri: uri }),
        openLink: async (url) => {
          if (document.activeElement !== element || !navigator.userActivation?.isActive) {
            throw refuse("Links open only from a click in the app.");
          }
          const link = threadLinkTarget(
            url,
            null,
            environmentState().EnvironmentId,
            (threadId) => environmentState().Replica.Shell.Threads[threadId]?.title,
          );
          if (link !== null && "Ref" in link) {
            void dispatch(openThreadLink, environment, link.Ref.threadId);
            return;
          }
          window.open(url, "_blank", "noopener,noreferrer");
        },
        sendMessage: async (text) => {
          const approved = await ask(`Send this message from ${app.server}?\n${text}`);
          if (!approved) throw refuse("Declined by the user.");
          requireCurrentDocument();
          const failed = await dispatch(sendAppMessage, session, text);
          if (failed) throw refuse(failed);
        },
        updateModelContext: async (context) => {
          await request({
            Kind: "updateModelContext",
            ConversationThreadId: sessionState().ThreadId,
            ...(context.content === undefined ? {} : { Content: [...context.content] }),
            ...(context.structuredContent === undefined
              ? {}
              : { StructuredContent: context.structuredContent }),
          });
        },
        requestDisplayMode: async (mode) => {
          const other = document.querySelector("[data-mcp-app-fullscreen]");
          if (
            mode === "fullscreen" &&
            (!fullscreenSupported ||
              document.activeElement !== element ||
              !navigator.userActivation?.isActive ||
              performance.now() - lastPageInputAt < PAGE_ACTIVATION_MS ||
              untrack(awaitingUser) ||
              untrack(asking) !== undefined ||
              (other !== null && other !== box()))
          ) {
            return untrack(displayMode);
          }
          setDisplayMode(mode);
          return mode;
        },
        downloadFile: async (files) => {
          const names = files.map((file) => file.name).join(", ");
          if (!(await ask(`Save ${names} from ${app.server}?`))) {
            throw refuse("Declined by the user.");
          }
          for (const file of files) {
            requireCurrentDocument();
            let bytes: Uint8Array | undefined;
            let mimeType = file.mimeType ?? "application/octet-stream";
            if (file._tag === "embedded") {
              bytes = file.bytes;
            } else {
              const read = (await request({ Kind: "readResource", Uri: file.uri })) as {
                contents: unknown[];
              };
              const content = read.contents[0];
              bytes = mcpResourceBytes(content);
              const declared = (content as { mimeType?: unknown } | undefined)?.mimeType;
              if (typeof declared === "string") mimeType = declared;
            }
            if (bytes === undefined) throw refuse(`${file.name} has no contents.`);
            if (bytes.byteLength > MAX_DOWNLOAD_BYTES) {
              throw refuse(`${file.name} is too large to save.`);
            }
            requireCurrentDocument();
            saveBlob(new Blob([bytes.slice()], { type: mimeType }), file.name);
          }
        },
        onRequestTeardown: () => {
          if (untrack(displayMode) === "fullscreen") {
            setDisplayMode("inline");
            return;
          }
          // A replacement document may have mounted while this one wound down.
          void made.teardown().then(() => {
            if (untrack(host) === made) setClosed(true);
          });
        },
        onSizeChanged: (size) => {
          // Full screen reports the viewport's height, which inline sizing ignores.
          if (untrack(displayMode) === "fullscreen") return;
          if (size.height !== undefined) setHeight(clampMcpAppHeight(size.height));
        },
      });
      setHost(made);
      detach = () => {
        current = false;
        void made.teardown();
        made.dispose();
        documentLink.dispose();
        if (untrack(host) === made) setHost(null);
        if (untrack(frame) === element) setFrame(undefined);
      };
    };
  };

  createEffect(
    () => {
      theme();
      width();
      displayMode();
      void localState().ToolDefinition;
      return host();
    },
    (held) => {
      held?.updateHostContext();
    },
  );
  // Each new document needs the call again.
  createEffect(
    () => {
      const call = localState().ToolCall;
      page();
      if (call === null) return null;
      return {
        host: host(),
        call: { arguments: plain(call.Arguments), result: plain(call.Result) },
      };
    },
    (held) => {
      held?.host?.setToolCall(held.call);
    },
  );

  const attachBox = () => {
    let detach: (() => void) | undefined;
    onCleanup(() => detach?.());
    return (element: HTMLDivElement) => {
      setBox(element);
      setWidth(element.clientWidth);
      const observer = new ResizeObserver(([entry]) => {
        if (entry) setWidth(Math.round(entry.contentRect.width));
        // Full screen reports the viewport, which can change height alone.
        if (fullscreenSupported && element.matches(":popover-open"))
          untrack(host)?.updateHostContext();
      });
      observer.observe(element);
      detach = () => {
        observer.disconnect();
        if (untrack(box) === element) setBox(undefined);
      };
    };
  };
  // The box is in the top layer exactly while its full-screen chrome is mounted, so every way
  // out of full screen closes the popover.
  const attachFullscreenChrome = () => {
    let detach: (() => void) | undefined;
    onCleanup(() => detach?.());
    return (chrome: HTMLDivElement) => {
      const parent = chrome.parentElement;
      if (parent === null) return;
      if (!parent.matches(":popover-open")) parent.showPopover();
      detach = () => {
        if (parent.matches(":popover-open")) parent.hidePopover();
      };
    };
  };
  const fullscreen = () => displayMode() === "fullscreen";
  // Only a server that binds the app to its document gets a bridge; without one the app can't run.
  const unsupported = () =>
    bridgeMissing() ||
    (page().Document === null &&
      localState().Url !== null &&
      !localState().Failed &&
      localState().McpAppDocumentProof === null);

  return (
    <>
      <Show
        when={!unsupported()}
        fallback={
          <p class="rounded-lg border border-border px-3 py-2 text-muted-foreground text-xs">
            The {app.server} app needs a newer T3 Code server on this environment. Update the server
            to use it.
          </p>
        }
      >
        <Show
          when={!closed()}
          fallback={
            <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-muted-foreground text-xs">
              <span>The {app.server} app was closed</span>
              <Button
                size="xs"
                variant="ghost"
                onClick={async () => {
                  // Signs the document again first, so the reopened frame never loads an expired URL.
                  await mint();
                  setGeneration((value) => value + 1);
                  setNavigatedAway(false);
                  setClosed(false);
                }}
              >
                Show app
              </Button>
            </div>
          }
        >
          {/* Keeps the inline height during full screen, so the timeline doesn't jump. */}
          <div
            // Content-box keeps the frame at the height the app reported, outside the border.
            class={
              app.prefersBorder === true
                ? "box-content overflow-hidden rounded-lg border border-border"
                : undefined
            }
            style={{ height: `${height()}px` }}
          >
            <div
              ref={attachBox()}
              // Keeps the frame's parent, which would reload it; the top layer escapes the timeline.
              popover={fullscreenSupported ? "auto" : undefined}
              onToggle={(event) => {
                if ((event as ToggleEvent).newState === "closed") setDisplayMode("inline");
              }}
              onFocusOut={(event) => {
                const next = event.relatedTarget;
                if (fullscreen() && next instanceof Node && !event.currentTarget.contains(next)) {
                  setDisplayMode("inline");
                }
              }}
              data-mcp-app-fullscreen={fullscreen() ? "" : undefined}
              class={fullscreen() ? FULLSCREEN_BOX : INLINE_BOX}
            >
              <Show when={fullscreen()}>
                <div
                  ref={attachFullscreenChrome()}
                  class="flex h-10 shrink-0 items-center justify-between border-border border-b px-3 text-sm"
                >
                  <span class="truncate">{app.server}</span>
                  <Button
                    aria-label="Exit full screen"
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => setDisplayMode("inline")}
                  >
                    <Minimize2 class="size-4" />
                  </Button>
                </div>
              </Show>
              <Show
                when={!navigatedAway()}
                fallback={
                  <p class="flex size-full items-center justify-center text-muted-foreground text-xs">
                    The {app.server} app left its page and was stopped
                  </p>
                }
              >
                <Show
                  when={page().Document}
                  keyed
                  fallback={
                    <Show when={localState().Failed}>
                      <p class="flex size-full items-center justify-center text-muted-foreground text-xs">
                        Unable to load the {app.server} app
                      </p>
                    </Show>
                  }
                >
                  {(shown) => (
                    <iframe
                      ref={attachFrame(shown.Proof)}
                      src={shown.Src}
                      title={`${app.server} app`}
                      // Leaving out allow-same-origin keeps the app out of the session.
                      sandbox="allow-scripts allow-forms"
                      allow={mcpAppAllowAttribute(app.permissions)}
                      class={fullscreen() ? FULLSCREEN_FRAME : INLINE_FRAME}
                      style={{ "color-scheme": theme().appearance }}
                    />
                  )}
                </Show>
              </Show>
            </div>
          </div>
        </Show>
      </Show>
      <Presence when={asking()}>
        {(held) => {
          const copy = confirmCopy(held().Message);
          return (
            <AlertDialog onClose={() => held().Answer(false)}>
              <AlertDialogPopup>
                <AlertDialogHeader>
                  <AlertDialogTitle>{copy.Title}</AlertDialogTitle>
                  <Show when={copy.Description}>
                    <AlertDialogDescription class="whitespace-pre-line">
                      {copy.Description}
                    </AlertDialogDescription>
                  </Show>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                  <Button onClick={() => held().Answer(true)}>Confirm</Button>
                </AlertDialogFooter>
              </AlertDialogPopup>
            </AlertDialog>
          );
        }}
      </Presence>
    </>
  );
}

const McpAppProvider = createProvider<IMcpApp>("McpApp", { component: true });
