import { AuthSourceControlWriteScope, sessionGrantsScope } from "@t3tools/contracts";
import { createMemo, createSignal, Show } from "solid-js";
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
import { GitBranch, X } from "./icons";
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
import { BANNER, BANNER_TITLE } from "./ui/notice";
import { Presence } from "./ui/Presence";

const keepCaret = (event: MouseEvent) => event.preventDefault();

export function ExtensionStatusBanner() {
  const status = useSelect(extensionStatus, useProvider(ThreadSession));
  return (
    <Show when={status()}>
      {(text) => (
        <div class={BANNER} data-notice="extension-status">
          <div class={BANNER_TITLE}>
            <span aria-hidden="true">▸</span>
            <output class="min-w-0 truncate" data-tip={text()}>
              {text()}
            </output>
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
              class="min-w-0 truncate font-medium text-foreground"
              data-tip={`This thread last ran on ${props.moved.ThreadBranch}. Sending will continue on ${props.moved.CurrentBranch}.`}
            >
              {props.moved.ThreadBranch}
            </code>
          </span>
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
