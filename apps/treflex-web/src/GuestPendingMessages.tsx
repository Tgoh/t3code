// Follows GuestPendingMessages in apps/web/src/components/chat/GuestShareControls.tsx.
import {
  AuthOrchestrationOperateScope,
  sessionGrantsScope,
  type ThreadGuestMessage,
} from "@t3tools/contracts";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { PRESS_GUARD_MS } from "./ChildThreadApprovals";
import Environment, { threadCommand } from "./Environment";
import type { IWireAttachment } from "./Infrastructure/commandEffects";
import OpenThread from "./OpenThread";
import { GuestName, UserAttachment } from "./TimelineRows";
import { Button } from "./ui/Button";

const ACTIONS = "[data-guest-actions]";

/**
 * Tells how long each message's buttons have stayed where they are, so a press aimed at what was
 * there before can't send a stranger's words. `parts` are the elements whose size moves them, the
 * last being the one that hides them while it's held at a smaller height.
 */
function createShiftWatch(list: HTMLElement, parts: readonly HTMLElement[]) {
  const seen = new Map<Element, { Top: number | null; MovedAt: number }>();
  const clip = parts.at(-1)!;
  const measure = () => {
    const now = performance.now();
    const floor = clip.getBoundingClientRect().bottom + 1;
    const rows = new Set(list.querySelectorAll(ACTIONS));
    for (const row of seen.keys()) if (!rows.has(row)) seen.delete(row);
    for (const row of rows) {
      const { top, bottom, height } = row.getBoundingClientRect();
      const shown = bottom > floor ? null : top;
      const held = seen.get(row);
      const stayed =
        held !== undefined &&
        held.Top !== null &&
        shown !== null &&
        // Under half its height, the pointer is still on the button it aimed at.
        Math.abs(shown - held.Top) * 2 <= height;
      if (!stayed) seen.set(row, { Top: shown, MovedAt: now });
    }
  };
  const observer = new ResizeObserver(measure);
  for (const part of parts) observer.observe(part, { box: "border-box" });
  return {
    measure,
    settled: (button: Element) => {
      const held = seen.get(button.closest(ACTIONS)!);
      return held !== undefined && performance.now() - held.MovedAt >= PRESS_GUARD_MS;
    },
    stop: () => observer.disconnect(),
  };
}

function GuestMessage(props: {
  message: ThreadGuestMessage;
  name: string;
  settled: (button: Element) => boolean;
}) {
  const threadState = useEntity(useProvider(OpenThread));
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [busy, setBusy] = createSignal(false);
  const resolve = async (button: Element, kind: "sendGuestMessage" | "dismissGuestMessage") => {
    if (busy() || !props.settled(button)) return;
    setBusy(true);
    await dispatch(threadCommand, environment, threadState().ThreadId, {
      Kind: kind,
      MessageId: props.message.id,
    });
    setBusy(false);
  };
  return (
    <li class="flex flex-col items-end gap-1">
      <GuestName name={props.name} />
      <div class="flex max-w-[80%] min-w-0 flex-col gap-2 rounded-2xl border border-dashed border-guest/50 bg-transparent p-3">
        <Show when={(props.message.attachments ?? []).length > 0}>
          <div class="flex min-w-0 flex-col items-end gap-2" data-image-gallery>
            <For each={props.message.attachments ?? []} keyed={(file) => file.id}>
              {(file) => (
                <UserAttachment
                  environmentId={threadState().EnvironmentId}
                  file={file() as unknown as IWireAttachment}
                  joinsBelow
                />
              )}
            </For>
          </div>
        </Show>
        <Show when={props.message.text}>
          {(text) => (
            <p
              class="m-0 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground"
              dir="auto"
            >
              {text()}
            </p>
          )}
        </Show>
      </div>
      <Show when={sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)}>
        <div class="flex items-center gap-1 pe-1" data-guest-actions>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={busy()}
            aria-label={`Dismiss message from ${props.name}`}
            onClick={(event) => void resolve(event.currentTarget, "dismissGuestMessage")}
          >
            Dismiss
          </Button>
          <Button
            size="xs"
            disabled={busy()}
            aria-label={`Send message from ${props.name}`}
            onClick={(event) => void resolve(event.currentTarget, "sendGuestMessage")}
          >
            Send
          </Button>
        </div>
      </Show>
    </li>
  );
}

function PendingList(props: {
  messages: readonly ThreadGuestMessage[];
  name: string;
  parts: () => readonly HTMLElement[];
}) {
  let list!: HTMLOListElement;
  let watch: ReturnType<typeof createShiftWatch> | undefined;
  onSettled(() => {
    watch = createShiftWatch(list, props.parts());
    watch.measure();
    return () => watch?.stop();
  });
  createEffect(
    () => props.messages.map((message) => message.id).join("\n"),
    () => watch?.measure(),
  );
  const count = () => props.messages.length;
  return (
    <ol
      ref={list}
      class="m-0 flex list-none flex-col gap-4 p-0 pb-4"
      aria-label={`${count()} guest ${count() === 1 ? "message" : "messages"} waiting`}
      aria-live="polite"
    >
      <For each={props.messages} keyed={(message) => message.id}>
        {(message) => (
          <GuestMessage
            message={message()}
            name={props.name}
            settled={(button) => watch?.settled(button) === true}
          />
        )}
      </For>
    </ol>
  );
}

/** What a guest wrote, waiting for the owner to send or dismiss it. */
export function GuestPendingMessages(props: { parts: () => readonly HTMLElement[] }) {
  const threadState = useEntity(useProvider(OpenThread));
  const share = () => threadState().Thread?.guestShare;
  const waiting = () =>
    (share()?.messages.filter((message) => message.status === "pending") ??
      []) as readonly ThreadGuestMessage[];
  return (
    <Show when={waiting().length > 0}>
      <PendingList
        messages={waiting()}
        name={share()?.guestName ?? "Guest"}
        parts={() => props.parts()}
      />
    </Show>
  );
}
