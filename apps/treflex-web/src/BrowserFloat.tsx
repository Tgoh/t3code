import type { PreviewSessionSnapshot } from "@t3tools/contracts";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Browser, { closeFloat, floatTab, type IFloatPlace, placeFloat } from "./Browser";
import {
  floatLayout,
  type IFloatGesture,
  type IFloatStage,
  type IFrame,
  type IResizeDirection,
  type ISize,
  settledFrame,
  stepGesture,
} from "./browserFloatLayout";
import { BrowserPage, copyPageText, offerDownload } from "./BrowserPage";
import { NotLoaded } from "./BrowserStart";
import { createBrowserStream } from "./browserStream";
import type { IDetailsStage } from "./detailsStage";
import { canPopOut, closePopout, openPopout, poppedOut } from "./browserPopout";
import { GripVertical, PanelRight, PictureInPicture2, X } from "./icons";
import { useNavigation } from "./navigation";
import { DETAILS_CARD_GAP, DETAILS_CARD_WIDTH } from "./threadDetailsLayout";
import ThreadSession, { showBrowserTab } from "./ThreadSession";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { toastManager } from "./ui/toastStore";

const CORNER_RADIUS = 12;
const HANDLE_INSET = 8;
const UNSIZED_PAGE: ISize = { width: 1280, height: 800 };

const RESIZE_HANDLES: readonly { Direction: IResizeDirection; Class: string }[] = [
  { Direction: "north", Class: "inset-x-0 -top-1 h-2 cursor-ns-resize" },
  { Direction: "south", Class: "inset-x-0 -bottom-1 h-2 cursor-ns-resize" },
  { Direction: "west", Class: "inset-y-0 -left-1 w-2 cursor-ew-resize" },
  { Direction: "east", Class: "inset-y-0 -right-1 w-2 cursor-ew-resize" },
  { Direction: "northwest", Class: "-left-2 -top-2 size-4 cursor-nwse-resize" },
  { Direction: "northeast", Class: "-right-2 -top-2 size-4 cursor-nesw-resize" },
  { Direction: "southwest", Class: "-bottom-2 -left-2 size-4 cursor-nesw-resize" },
  { Direction: "southeast", Class: "-bottom-2 -right-2 size-4 cursor-nwse-resize" },
];

const watchHeight = (element: HTMLElement, onHeight: (height: number) => void) => {
  const observer = new ResizeObserver(() => onHeight(element.offsetHeight));
  observer.observe(element);
  return () => observer.disconnect();
};

/** A CSS length the chat's own styles set, in pixels. */
function chatLength(name: string, whole: number): number {
  const root = getComputedStyle(document.documentElement);
  const value = root.getPropertyValue(name).trim();
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount)) return 0;
  if (value.endsWith("%")) return (amount / 100) * whole;
  return value.endsWith("rem") ? amount * Number.parseFloat(root.fontSize) : amount;
}

type IPlacement = { Place: IFloatPlace | null; Width: number | null };
type IPress = PointerEvent & { currentTarget: HTMLElement };

function createGesture(host: {
  tabId: string;
  frame: () => IFrame;
  source: () => ISize;
  stage: () => ISize;
  width: () => number | null;
}) {
  const browser = useProvider(ThreadSession);
  const sessionState = useEntity(browser);
  const dispatch = useDispatch();
  const [moving, setMoving] = createSignal<IPlacement | null>(null);
  const [heldSource, setHeldSource] = createSignal<ISize | null>(null);
  let gesture: IFloatGesture | null = null;
  let handle: HTMLElement | null = null;
  let last: IFrame | null = null;

  const placement = (frame: IFrame, resizing: boolean): IPlacement => ({
    Place: { x: frame.x, y: frame.y },
    Width: resizing ? frame.width : host.width(),
  });
  /** Every way a gesture stops comes through here; returns the one it ended. */
  const finish = (): IFloatGesture | null => {
    const ended = gesture;
    if (ended === null) return null;
    gesture = null;
    if (handle?.hasPointerCapture(ended.Press.pointerId))
      handle.releasePointerCapture(ended.Press.pointerId);
    handle = null;
    setHeldSource(null);
    if (last === null) return ended;
    const { Place, Width } = placement(
      settledFrame(last, ended, host.source(), host.stage()),
      ended.Direction !== null,
    );
    void dispatch(placeFloat, sessionState().Browser, host.tabId, Place, Width).finally(() => {
      if (gesture === null) setMoving(null);
    });
    return ended;
  };
  onSettled(() => {
    // The release of a press that leaves the window goes to another one.
    const onBlur = () => void finish();
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  });
  return {
    moving,
    heldSource,
    begin: (event: IPress, direction: IResizeDirection | null) => {
      if (event.button !== 0) return;
      finish();
      const { pointerId, pointerType, clientX, clientY } = event;
      gesture = {
        Press: { pointerId, pointerType, clientX, clientY },
        Frame: host.frame(),
        Direction: direction,
        Source: host.source(),
        Moved: false,
      };
      last = null;
      handle = event.currentTarget;
      if (direction !== null) setHeldSource(gesture.Source);
      handle.setPointerCapture(pointerId);
      event.preventDefault();
      event.stopPropagation();
    },
    move: (event: IPress) => {
      if (gesture === null) return;
      const next = stepGesture(gesture, event, host.stage());
      if (next === null) return;
      if (next === "end") {
        finish();
        return;
      }
      gesture.Moved = true;
      last = next;
      setMoving(placement(next, gesture.Direction !== null));
    },
    /** Ends the gesture this pointer holds, and says whether it was a touch that never moved. */
    end: (event: IPress): boolean => {
      if (gesture?.Press.pointerId !== event.pointerId) return false;
      const ended = finish();
      return (
        event.type === "pointerup" &&
        ended?.Direction === null &&
        ended.Press.pointerType === "touch" &&
        !ended.Moved
      );
    },
  };
}

function Handle(props: {
  gesture: ReturnType<typeof createGesture>;
  onDock: () => void;
  onClose: () => void;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const [element, setElement] = createSignal<HTMLElement>();
  // A tap opens the buttons on its click, so that click can't land on one of them.
  let tapped = false;
  createEffect(
    () => (open() ? element() : undefined),
    (held) => {
      if (held === undefined) return;
      const dismiss = (event: PointerEvent) => {
        if (event.target instanceof Node && held.contains(event.target)) return;
        setOpen(false);
      };
      document.addEventListener("pointerdown", dismiss, true);
      return () => document.removeEventListener("pointerdown", dismiss, true);
    },
  );
  const onEnd = (event: IPress) => {
    tapped = props.gesture.end(event);
  };
  return (
    <div
      ref={setElement}
      data-pill-open={open() ? "" : undefined}
      class="group pointer-events-auto absolute z-[49] size-3 touch-none cursor-grab active:cursor-grabbing pointer-coarse:-m-2.5 pointer-coarse:size-8"
      style={{ right: `${HANDLE_INSET}px`, top: `${HANDLE_INSET}px` }}
      onPointerDown={(event) => props.gesture.begin(event, null)}
      onPointerMove={(event) => props.gesture.move(event)}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onLostPointerCapture={(event) => void props.gesture.end(event)}
      onClick={() => {
        if (!tapped) return;
        tapped = false;
        setOpen((held) => !held);
      }}
    >
      <div
        aria-hidden="true"
        class="absolute top-0 right-0 size-2 transition-opacity group-focus-within:opacity-0 group-hover:opacity-0 group-data-pill-open:opacity-0 pointer-coarse:top-2.5 pointer-coarse:right-2.5"
      >
        <span class="block size-2 rounded-full bg-foreground/25 shadow-sm ring-1 ring-background/70" />
      </div>
      <div class="pointer-events-none absolute top-0 right-0 flex h-8 cursor-grab items-center gap-0.5 rounded-lg border border-border/80 bg-popover/92 p-0.5 pl-1.5 opacity-0 shadow-lg/20 backdrop-blur-xl transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 group-data-pill-open:pointer-events-auto group-data-pill-open:opacity-100 active:cursor-grabbing pointer-coarse:top-2.5 pointer-coarse:right-2.5">
        <GripVertical class="mr-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <PillButton
          label="Open preview in right panel"
          tip="Open in right panel"
          onClick={() => props.onDock()}
        >
          <PanelRight />
        </PillButton>
        {props.children}
        <PillButton
          label="Close floating preview"
          tip="Close floating preview"
          onClick={() => props.onClose()}
        >
          <X />
        </PillButton>
      </div>
    </div>
  );
}

function PillButton(props: {
  label: string;
  tip: string;
  on?: boolean;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <Button
      variant={props.on === true ? "secondary" : "ghost"}
      size="icon-xs"
      aria-label={props.label}
      data-tip={props.tip}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={() => props.onClick()}
    >
      {props.children}
    </Button>
  );
}

function Player(props: { tab: PreviewSessionSnapshot; stage: IDetailsStage }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const [streamed, setStreamed] = createSignal<ISize | null>(null);
  const [cardHeight, setCardHeight] = createSignal(0);
  const [composerHeight, setComposerHeight] = createSignal(0);
  const [box, setBox] = createSignal<ISize>({ width: 0, height: 0 });

  const tabId = untrack(() => props.tab.tabId);
  const stream = createBrowserStream({
    ThreadId: untrack(sessionState).ThreadId,
    TabId: tabId,
    AppTakes: (event) => navigation.command(event) !== null,
    KeepsSize: true,
    OnViewport: ({ width, height }) =>
      setStreamed((held) =>
        held?.width === width && held.height === height ? held : { width, height },
      ),
    OnSettled: () => {},
    OnPopup: (popupId) => void dispatch(floatTab, sessionState().Browser, popupId),
    OnClipboard: (text) => void copyPageText(text),
    OnDownload: offerDownload,
  });

  const source = (): ISize => {
    const viewport = props.tab.viewport;
    return (
      streamed() ??
      (viewport === undefined || viewport._tag === "fill"
        ? UNSIZED_PAGE
        : { width: viewport.width, height: viewport.height })
    );
  };
  const kept = () => sessionState().Browser.Float;
  const gesture = createGesture({
    tabId,
    frame: () => layout().Frame,
    source,
    stage: box,
    width: () => kept()?.Width ?? null,
  });
  const card = (): IFloatStage["card"] => {
    if (!props.stage.inline() || !props.stage.shown() || cardHeight() === 0) return null;
    const right = box().width - DETAILS_CARD_GAP;
    return { left: right - DETAILS_CARD_WIDTH, right, bottom: DETAILS_CARD_GAP + cardHeight() };
  };
  const layout = createMemo(() => {
    const held = gesture.moving() ?? { Place: kept()?.Place ?? null, Width: kept()?.Width ?? null };
    const stage = box();
    return floatLayout(
      { width: held.Width, place: held.Place, source: gesture.heldSource() ?? source() },
      {
        stage,
        padding: chatLength("--gutter", stage.width),
        maxChatWidth: chatLength("--chat-content-max-width", stage.width),
        composerHeight: composerHeight(),
        card: card(),
      },
    );
  });
  createEffect(
    () => props.stage.card(),
    (element) => (element === undefined ? undefined : watchHeight(element, setCardHeight)),
  );
  let root: HTMLDivElement | undefined;
  onSettled(() => {
    const lane = root?.parentElement?.querySelector<HTMLElement>(".composer-lane");
    return lane == null ? undefined : watchHeight(lane, setComposerHeight);
  });
  createEffect(
    () => box().width > 0,
    (measured) => {
      if (!measured) return;
      props.stage.setReflow({ Lane: () => layout().Lane });
      return () => props.stage.setReflow(null);
    },
  );

  const watchBox = cleanupRef<HTMLDivElement>((element) => {
    root = element;
    const observer = new ResizeObserver(() =>
      setBox({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  });
  const failed = () => {
    const held = props.tab.navStatus;
    return held._tag === "LoadFailed" ? held : null;
  };
  const pdfUrl = () => {
    const held = props.tab.navStatus;
    return held._tag === "Success" ? previewPdfAssetUrl(held.url, location.origin) : null;
  };
  const isPoppedOut = () => poppedOut() === tabId;
  const togglePopout = async () => {
    if (isPoppedOut()) {
      closePopout();
      return;
    }
    try {
      await openPopout(
        { ThreadId: sessionState().ThreadId, TabId: tabId },
        root?.querySelector("canvas") ?? null,
      );
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Unable to pop out preview",
        description: error instanceof Error ? error.message : "An error occurred.",
      });
    }
  };
  const pixels = () => {
    const { x, y, width, height } = layout().Frame;
    return {
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height}px`,
      "border-radius": `${CORNER_RADIUS}px`,
    };
  };
  return (
    <div ref={watchBox} class="pointer-events-none absolute inset-0">
      <Show when={box().width > 0}>
        <section
          aria-label="Floating browser preview"
          data-browser-float={tabId}
          class="pointer-events-none absolute select-none"
          style={pixels()}
        >
          <Handle
            gesture={gesture}
            onDock={() => void dispatch(showBrowserTab, session, tabId)}
            onClose={() => void dispatch(closeFloat, sessionState().Browser)}
          >
            <Show when={isPoppedOut() || (pdfUrl() === null && canPopOut())}>
              <PillButton
                label={
                  isPoppedOut() ? "Close popped-out preview" : "Pop preview into separate window"
                }
                tip={isPoppedOut() ? "Close separate window" : "Pop into separate window"}
                on={isPoppedOut()}
                onClick={() => void togglePopout()}
              >
                <PictureInPicture2 />
              </PillButton>
            </Show>
          </Handle>
          <div class="absolute inset-0 z-[47] rounded-[inherit] bg-background shadow-2xl/35" />
          <div class="pointer-events-auto absolute inset-0 z-[48] overflow-hidden rounded-[inherit] bg-muted">
            <BrowserPage stream={stream} pdfUrl={pdfUrl()} controlBelow>
              <Show when={failed()}>
                {(page) => (
                  <NotLoaded
                    page={page()}
                    tabId={tabId}
                    onReload={() => stream.send({ type: "reload" })}
                  />
                )}
              </Show>
            </BrowserPage>
          </div>
          <div class="pointer-events-none absolute inset-0 z-[49] rounded-[inherit] ring-1 ring-border/80 ring-inset" />
          <For each={RESIZE_HANDLES}>
            {({ Direction, Class }) => (
              <div
                role="presentation"
                data-resize={Direction}
                class={`pointer-events-auto absolute z-[49] touch-none ${Class}`}
                onPointerDown={(event) => gesture.begin(event, Direction)}
                onPointerMove={(event) => gesture.move(event)}
                onPointerUp={(event) => void gesture.end(event)}
                onPointerCancel={(event) => void gesture.end(event)}
                onLostPointerCapture={(event) => void gesture.end(event)}
              />
            )}
          </For>
        </section>
      </Show>
    </div>
  );
}

// Follows apps/web/src/components/preview/ThreadPreviewMiniPlayer.tsx, for a tab whose browser runs
// on the server.
/** A browser tab in a small player over the chat, which makes room for it where it can. */
export default function BrowserFloat(props: { tabId: string; stage: IDetailsStage }) {
  const sessionState = useEntity(useProvider(ThreadSession));
  const tab = () => sessionState().Browser.Tabs[props.tabId];
  return (
    <Browser value={sessionState().Browser}>
      <Show when={tab()}>{(held) => <Player tab={held()} stage={props.stage} />}</Show>
    </Browser>
  );
}
