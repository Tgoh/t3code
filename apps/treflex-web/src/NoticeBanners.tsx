import { AuthSourceControlWriteScope, sessionGrantsScope } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, flush, Show } from "solid-js";
import {
  useDispatch,
  useEntity,
  useInFlight,
  useProvider,
  useResource,
  useSelect,
} from "treflex-solid";

import {
  dismissMovedBranch,
  extensionStatus,
  type IMovedBranchNotice,
  movedBranchNotice,
  restoreBranch,
} from "./composerNotices";
import Environment from "./Environment";
import { GitBranch, Info, X } from "./icons";
import type { IThreadDetails } from "./ThreadDetails";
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
import { cleanupRef } from "./ui/cleanupRef";
import { BANNER, BANNER_TITLE } from "./ui/notice";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { rootFontSize } from "./ui/rootFontSize";
import { ScrollArea } from "./ui/ScrollArea";

export const keepCaret = (event: MouseEvent) => event.preventDefault();

/** The details button's width and the gap before it. */
const DETAILS_WIDTH_REM = 2;

// Follows NoticeText in apps/web/src/components/chat/ComposerBannerStack.tsx.
/** Whether a notice's text is cut off, for a button that shows all of it. */
export function useCutOff() {
  const [shownAt, setShownAt] = createSignal<number | null>(null);
  const watch = cleanupRef((text: HTMLElement) => {
    const notice = text.closest<HTMLElement>("[data-notice]") ?? text;
    const measure = () => {
      const width = notice.clientWidth;
      // The button can wrap the notice's actions onto a second row, which makes room for the text.
      // Hiding it then would undo the wrap, so it stays until the notice itself gets wider.
      setShownAt((held) => {
        const spare = held === null ? 0 : DETAILS_WIDTH_REM * rootFontSize();
        if (text.scrollWidth > text.clientWidth + spare) return held ?? width;
        return held !== null && width <= held ? held : null;
      });
    };
    const resizes = new ResizeObserver(measure);
    resizes.observe(text);
    resizes.observe(notice);
    const edits = new MutationObserver(() => {
      setShownAt(null);
      flush();
      measure();
    });
    edits.observe(text, { childList: true, characterData: true, subtree: true });
    return () => {
      resizes.disconnect();
      edits.disconnect();
    };
  });
  return { watch, cutOff: () => shownAt() !== null };
}

export function DetailsButton(props: { label: string; children: JSX.Element }) {
  const [open, setOpen] = createSignal(false);
  const [trigger, setTrigger] = createSignal<HTMLElement>();
  return (
    <>
      <Button
        ref={(element: HTMLButtonElement) => {
          setTrigger(element);
        }}
        size="icon-xs"
        variant="ghost-muted"
        class="flex-none"
        aria-label={props.label}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        onClick={() => setOpen((held) => !held)}
      >
        <Info />
      </Button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <PopoverPopup
            anchor={anchor()}
            side="top"
            tooltipStyle
            label="Notice details"
            class="max-w-[min(30rem,calc(100vw-2rem))]"
            onClose={() => setOpen(false)}
          >
            <ScrollArea radius="none" scrollFade overlayScrollbars class="max-h-[min(24rem,40dvh)]">
              <p class="wrap-anywhere whitespace-pre-wrap select-text [[data-has-overflow-y]>&]:pe-2">
                {props.children}
              </p>
            </ScrollArea>
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}

export function ExtensionStatusBanner() {
  const status = useSelect(extensionStatus, useProvider(ThreadSession));
  const text = useCutOff();
  return (
    <Show when={status()}>
      {(shown) => (
        <div class={BANNER} data-notice="extension-status">
          <div class={BANNER_TITLE}>
            <span aria-hidden="true">▸</span>
            <output ref={text.watch} class="min-w-0 truncate" data-tip={shown()}>
              {shown()}
            </output>
            <Show when={text.cutOff()}>
              <DetailsButton label="Show the full status">{shown()}</DetailsButton>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}

// Follows shouldShowBranchMismatchBanner in apps/web/src/components/ChatView.logic.ts: once shown it
// stays while the box is emptied.
export function MovedBranchBanner() {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const notice = useSelect(movedBranchNotice, session);
  const shown = createMemo<IMovedBranchNotice | null>((last) => {
    const held = notice();
    return held !== null && (held.Drafted || last?.Key === held.Key) ? held : null;
  });
  return (
    <Show when={sessionState().Details}>
      {(details) => (
        <Show when={shown()}>
          {(moved) => <MovedBranchNotice details={details()} moved={moved()} />}
        </Show>
      )}
    </Show>
  );
}

// Follows branchMismatchBannerItem in apps/web/src/components/chat/ThreadActivityBanners.tsx, and
// handleRestoreThreadBranch in ChatView.tsx, which asks only about uncommitted changes.
function MovedBranchNotice(props: { details: IThreadDetails; moved: IMovedBranchNotice }) {
  const session = useProvider(ThreadSession);
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const status = useResource(() => props.details, "Details/Status");
  const restoring = useInFlight(restoreBranch, session);
  const [asking, setAsking] = createSignal(false);
  const branch = useCutOff();
  const explanation = () =>
    `This thread last ran on ${props.moved.ThreadBranch}. Sending will continue on ${props.moved.CurrentBranch}.`;
  const canSwitch = () =>
    sessionGrantsScope(environmentState().Session, AuthSourceControlWriteScope);
  const restore = () => void dispatch(restoreBranch, session);
  return (
    <div class={BANNER} data-notice="moved-branch">
      <div class={`${BANNER_TITLE} flex-wrap`}>
        <span class="flex min-w-0 grow items-center gap-2">
          <GitBranch class="size-4 flex-none" />
          <span class="flex min-w-0 items-baseline gap-1.5">
            <span class="shrink-0 font-normal text-muted-foreground">Branch changed from</span>
            <code
              ref={branch.watch}
              class="min-w-0 truncate font-medium text-foreground"
              data-tip={explanation()}
            >
              {props.moved.ThreadBranch}
            </code>
          </span>
          <Show when={branch.cutOff()}>
            <DetailsButton label="Show the full branch name">{explanation()}</DetailsButton>
          </Show>
        </span>
        <span class="ml-auto flex shrink-0 items-center">
          <Button
            size="xs"
            variant="ghost"
            disabled={!canSwitch() || restoring()}
            onPointerDown={keepCaret}
            onMouseDown={keepCaret}
            onClick={() => {
              if (status.value()?.Status?.hasWorkingTreeChanges === true) setAsking(true);
              else restore();
            }}
          >
            {restoring() ? "Restoring..." : "Restore branch"}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Dismiss branch change notice"
            onPointerDown={keepCaret}
            onMouseDown={keepCaret}
            onClick={() => void dispatch(dismissMovedBranch, session, props.moved.Key)}
          >
            <X />
          </Button>
        </span>
      </div>
      <Presence when={asking()}>
        {() => (
          <AlertDialog onClose={() => setAsking(false)}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Switch to <code class="font-medium">{props.moved.ThreadBranch}</code>?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  You have uncommitted changes. They'll carry over to the other branch, or block the
                  switch if they conflict.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button
                  disabled={!canSwitch()}
                  onClick={() => {
                    setAsking(false);
                    restore();
                  }}
                >
                  Switch branch
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        )}
      </Presence>
    </div>
  );
}
