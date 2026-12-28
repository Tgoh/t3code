import { resolveThreadOrigin } from "@t3tools/client-runtime/thread-origin";
import { EnvironmentId } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { visibleThreadId } from "./checkout";
import Environment, { selectThread } from "./Environment";
import { Bot, MessagesSquare } from "./icons";
import { workflowsView } from "./Infrastructure/address";
import type { IWireProjection } from "./Infrastructure/wire";
import { useLinkedThread } from "./linkedThread";
import OpenThread from "./OpenThread";
import { openView } from "./Settings";
import { ROW_FOCUS } from "./TimelineRows";

export interface IOriginDivider {
  Label: "Context from" | "Subagent of" | "Step of the workflow run";
  /** The thread it came from, or null for a workflow run or one on a linked environment. */
  ThreadId: string | null;
  /** What it's called when no thread here says. */
  Title: string;
  /** The linked environment its parent is on. */
  Elsewhere: string | null;
  /** The workflow run it's a step of, and the environment that ran it. */
  Run: { Id: string; EnvironmentId: string } | null;
}

// Follows originLink and timelineOriginLink in apps/web/src/components/ChatView.tsx.
/** What stands above a side thread's first row. A fork or a launch has nothing there. */
export function originDivider(
  thread: IWireProjection["thread"],
  environmentId: string,
): IOriginDivider | null {
  const origin = resolveThreadOrigin(thread as never, EnvironmentId.make(environmentId));
  if (origin === null || origin.kind === "fork" || origin.kind === "launched") return null;
  if (origin.kind === "workflow")
    return {
      Label: "Step of the workflow run",
      ThreadId: null,
      Title: `${origin.run.workflow} · ${origin.run.step}`,
      Elsewhere: null,
      Run: { Id: origin.run.runId, EnvironmentId: origin.run.environmentId },
    };
  const here = origin.ref.environmentId === environmentId;
  return {
    Label: origin.kind === "side-chat" ? "Context from" : "Subagent of",
    ThreadId: here ? origin.ref.threadId : null,
    Title: origin.title?.trim() || "Parent thread",
    Elsewhere: here ? null : (thread.linkOrigin?.label ?? ""),
    Run: null,
  };
}

// Follows TimelineSystemDivider, and WorkLogButton and WorkLogRow in WorkLog.tsx, in
// apps/web/src/components/chat.
const ROW = "group/origin relative w-full min-w-0 rounded-md px-0.5 py-0.5 text-left";
const LINE =
  "flex min-h-6 min-w-0 items-start gap-1.5 text-sm leading-relaxed text-secondary-label select-none";

function Row(props: { divider: IOriginDivider; title: string; onOpen: (() => void) | null }) {
  const detail = () =>
    props.divider.Elsewhere === null
      ? props.title
      : `${props.title} on ${props.divider.Elsewhere || "another machine"}`;
  const action = () => (props.divider.Run === null ? "Open parent thread" : "Open run");
  const line = (): JSX.Element => (
    <span class={LINE}>
      <span
        class="flex size-6 shrink-0 items-center justify-center text-icon-muted"
        aria-hidden="true"
      >
        <Show
          when={props.divider.Label === "Context from"}
          fallback={<Bot class="size-4 shrink-0" />}
        >
          <MessagesSquare class="size-4 shrink-0" />
        </Show>
      </span>
      <span class="flex min-w-0 flex-1 flex-wrap items-baseline gap-1.5 wrap-anywhere group-data-open/origin:group-hover/origin:text-foreground">
        <span class="max-w-full shrink-0">{props.divider.Label}</span>
        <span class="min-w-0 truncate opacity-70" dir="auto">
          {detail()}
        </span>
      </span>
    </span>
  );
  return (
    <div class="py-1" data-origin>
      <Show when={props.onOpen} fallback={<div class={ROW}>{line()}</div>}>
        {(open) => (
          <button
            type="button"
            class={`${ROW} cursor-pointer transition-colors ${ROW_FOCUS}`}
            data-open
            aria-label={`${action()}: ${detail()}`}
            data-tip={action()}
            onClick={() => open()()}
          >
            {line()}
          </button>
        )}
      </Show>
    </div>
  );
}

function LinkedRow(props: { divider: IOriginDivider; threadId: string; onOpen: () => void }) {
  const threadState = useEntity(useProvider(OpenThread));
  const mainThreadId = useSelect(visibleThreadId, useProvider(Environment));
  const linked = useLinkedThread([props.threadId]);
  const beside = () => threadState().ThreadId !== mainThreadId();
  // Beside another thread, a side chat's parent is the one around it.
  const shown = () =>
    beside() && (props.divider.Label === "Context from" || props.threadId === mainThreadId());
  return (
    <Row
      divider={props.divider}
      title={linked.known()?.Title.trim() || props.divider.Title}
      onOpen={shown() ? null : props.onOpen}
    />
  );
}

/** The thread a side chat or subagent came from, or its workflow's run, above its first row. */
export function OriginDivider() {
  const threadState = useEntity(useProvider(OpenThread));
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const openRun = (run: NonNullable<IOriginDivider["Run"]>) =>
    void dispatch(openView, environment, workflowsView({ Run: run.Id, Env: run.EnvironmentId }));
  const divider = createMemo(
    () => {
      const { Thread, EnvironmentId: environmentId } = threadState();
      return Thread === null ? null : originDivider(Thread, environmentId);
    },
    { equals: (left, right) => JSON.stringify(left) === JSON.stringify(right) },
  );
  return (
    <Show when={divider()} keyed>
      {(held: IOriginDivider) => (
        <Show
          when={held.ThreadId}
          keyed
          fallback={
            <Row
              divider={held}
              title={held.Title}
              onOpen={held.Run === null ? null : () => openRun(held.Run!)}
            />
          }
        >
          {(threadId: string) => (
            <LinkedRow
              divider={held}
              threadId={threadId}
              onOpen={() => void dispatch(selectThread, environment, threadId)}
            />
          )}
        </Show>
      )}
    </Show>
  );
}
