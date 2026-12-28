// Follows GuestShareDialog and GuestShareIndicator in
// apps/web/src/components/chat/GuestShareControls.tsx.
import { AuthOrchestrationOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { Portal } from "@solidjs/web";
import { createSignal, onCleanup, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment, { threadCommand } from "./Environment";
import { createGuestLink, GUEST_SHARE_EVENT, offersGuestLink } from "./guestShare";
import { Check, Copy, User } from "./icons";
import { minute } from "./Infrastructure/clock";
import OpenThread from "./OpenThread";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Presence } from "./ui/Presence";

/** Holds the dialog, so it outlives the menu or palette that opens it. */
export function GuestShareDialogHost() {
  const environmentState = useEntity(useProvider(Environment));
  const [threadId, setThreadId] = createSignal<string | null>(null);
  onSettled(() => {
    const onOpen = (event: Event) => setThreadId((event as CustomEvent<string>).detail);
    window.addEventListener(GUEST_SHARE_EVENT, onOpen);
    return () => window.removeEventListener(GUEST_SHARE_EVENT, onOpen);
  });
  return (
    <Presence when={offersGuestLink(environmentState()) ? threadId() : null} keyed>
      {(held) => (
        <Portal>
          <GuestShareDialog threadId={held()} onClose={() => setThreadId(null)} />
        </Portal>
      )}
    </Presence>
  );
}

function GuestShareDialog(props: { threadId: string; onClose: () => void }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [creating, setCreating] = createSignal(false);
  const [url, setUrl] = createSignal<string | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [copy, setCopy] = createSignal<"idle" | "copied" | "failed">("idle");
  let gone = false;
  onCleanup(() => (gone = true));
  const row = () => environmentState().Replica.Shell.Threads[props.threadId];
  /** Undefined for a thread that isn't open here, whose link this client doesn't know about. */
  const share = () => {
    const open = environmentState().Replica.OpenThreads[props.threadId]?.Thread;
    return open == null ? undefined : (open.guestShare ?? null);
  };
  const waiting = () => (row()?.pendingGuestMessageCount ?? 0) > 0;
  const close = () => {
    setUrl(null);
    props.onClose();
  };
  const create = async () => {
    setCreating(true);
    setFailure(null);
    const answer = await dispatch(createGuestLink, environment, props.threadId).catch(() => null);
    if (gone) return;
    setCreating(false);
    if (answer?.Error === null) setUrl(answer.Data);
    else setFailure(answer?.Error ?? "Could not create a guest link.");
  };
  const copyLink = async (link: string) => {
    const copied = await copyText(link);
    if (!gone) setCopy(copied ? "copied" : "failed");
  };
  return (
    <Dialog
      onClose={() => {
        if (!creating()) close();
      }}
    >
      <DialogPopup class="w-full sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share with guest</DialogTitle>
          <DialogDescription>
            The guest sees{" "}
            <Show when={row()?.title} fallback="the thread">
              {(title) => <bdi class="font-medium wrap-anywhere text-foreground">{title()}</bdi>}
            </Show>{" "}
            as you do: the whole thread, including command output, the agent's reasoning, and
            attached files and images. Each message they send waits for you.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Show
            when={url()}
            fallback={
              <p class="m-0 text-sm text-muted-foreground">
                The link works once. The guest can watch for 24 hours, or until you choose Stop
                sharing at the top of the thread.
                {share() === null
                  ? ""
                  : share() === undefined
                    ? " If the thread already has a link, the new one ends it."
                    : " A new link ends the current one."}
              </p>
            }
          >
            {(link) => (
              <div class="flex items-center gap-2">
                <Input
                  data-broadcast-field
                  readonly
                  aria-label="Guest link"
                  value={link()}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button size="sm" variant="outline" onClick={() => void copyLink(link())}>
                  {copy() === "copied" ? <Check /> : <Copy />}
                  {copy() === "copied" ? "Copied" : "Copy"}
                </Button>
              </div>
            )}
          </Show>
          <Show when={copy() === "failed"}>
            <p role="alert" class="m-0 mt-2 text-xs text-destructive">
              Failed to copy the link. Select it and copy it yourself.
            </p>
          </Show>
          <Show when={url() === null && waiting()}>
            <p class="m-0 mt-2 text-xs text-warning-foreground">
              Send or dismiss the guest's waiting messages first.
            </p>
          </Show>
          <Show when={failure()}>
            {(message) => (
              <p role="alert" class="m-0 mt-2 text-xs text-destructive">
                {message()}
              </p>
            )}
          </Show>
        </DialogPanel>
        <DialogFooter>
          <Show
            when={url() === null}
            fallback={
              <Button size="sm" onClick={close}>
                Done
              </Button>
            }
          >
            <Button size="sm" variant="outline" disabled={creating()} onClick={close}>
              Cancel
            </Button>
            <Button size="sm" disabled={creating() || waiting()} onClick={() => void create()}>
              {creating() ? "Creating..." : "Create link"}
            </Button>
          </Show>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Whether the open thread is shared, with the way to stop. */
export function GuestShareIndicator() {
  const threadState = useEntity(useProvider(OpenThread));
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const now = useSelect(minute, environment);
  const dispatch = useDispatch();
  const [closing, setClosing] = createSignal(false);
  const share = () => threadState().Thread?.guestShare;
  const label = () => {
    const held = share();
    if (held == null) return "";
    if (now() >= Date.parse(held.expiresAt)) return "Guest link expired";
    return held.guestName === null ? "Guest link active" : `${held.guestName} is a guest`;
  };
  const stop = async () => {
    setClosing(true);
    await dispatch(threadCommand, environment, threadState().ThreadId, { Kind: "stopGuestShare" });
    setClosing(false);
  };
  return (
    <Show when={share()}>
      <div class="flex min-w-0 shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
        <span class="flex min-w-0 items-center gap-1" data-tip={label()}>
          <User class="size-3.5 shrink-0" />
          <span class="max-w-48 truncate in-[.sidebar-sheet]:sr-only" dir="auto">
            {label()}
          </span>
        </span>
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={
            closing() ||
            !sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)
          }
          onClick={() => void stop()}
        >
          Stop sharing
        </Button>
      </div>
    </Show>
  );
}
