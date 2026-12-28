import { sideThreadOpenIntentOf } from "@t3tools/client-runtime/side-thread";
import {
  fullAccessOverrideExplanation,
  PROJECT_APPROVAL_LABEL,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { mSource } from "gt-i18n";
import { createEffect, createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import Environment, { openSideThread } from "./Environment";
import { Ellipsis, TriangleAlert } from "./icons";
import type { IApprovalDecision } from "./Infrastructure/commandEffects";
import OpenThread from "./OpenThread";
import { ApprovalDetail, type IApprovalItem, useApprovalItem } from "./RequestViews";
import RuntimeRequest, {
  answerError,
  answerRequest,
  canAnswer,
  Responding,
} from "./RuntimeRequest";
import { childApprovals } from "./threadNow";
import ThreadSession from "./ThreadSession";
import { Button, InlineButton } from "./ui/Button";
import { MenuItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";

type IOption = Pick<NonNullable<IApprovalItem["options"]>[number], "label"> & {
  decision: string;
  scope?: string | undefined;
  warning?: string | undefined;
};

const DEFAULT_OPTIONS: readonly IOption[] = [
  { decision: "cancel", label: "Cancel" },
  { decision: "decline", label: "Decline" },
  { decision: "acceptForSession", label: "Always allow this session" },
  { decision: "accept", label: "Approve" },
];

const isPrimary = (option: IOption) =>
  option.decision === "decline" || option.decision === "accept";

/** How long the cards ignore a press after they appear or move. */
export const PRESS_GUARD_MS = 500;

const keepCaret = (event: MouseEvent) => event.preventDefault();

function ChildApproval(props: { title: string; settled: () => boolean }) {
  const thread = useEntity(useProvider(OpenThread));
  const request = useProvider(RuntimeRequest);
  const requestState = useEntity(request);
  const item = useApprovalItem();
  const failure = useSelect(answerError, request);
  const responding = useInFlight(Responding, () => requestState());
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [open, setOpen] = createSignal(false);
  const [trigger, setTrigger] = createSignal<HTMLElement>();
  const grants = (scope: Parameters<typeof sessionGrantsScope>[1]) =>
    sessionGrantsScope(environmentState().Session, scope);
  const live = () => canAnswer(requestState());
  const disabled = () => !live() || responding() || !grants(AuthOrchestrationOperateScope);
  const options = (): readonly IOption[] => {
    const given = item()?.options;
    return given?.length ? given : DEFAULT_OPTIONS;
  };
  const more = () =>
    options().filter(
      (option) =>
        !isPrimary(option) && (option.scope !== "project" || grants(AuthSettingsWriteScope)),
    );
  const answer = (option: IOption) => {
    if (disabled()) return;
    void dispatch(
      answerRequest,
      request,
      thread().EnvironmentId,
      thread().ThreadId,
      option.decision as IApprovalDecision,
      null,
    );
  };
  return (
    <section
      aria-label={`Approval from ${props.title}`}
      class="rounded-lg border border-border bg-background p-3 text-xs"
    >
      <p class="mb-2 font-medium wrap-anywhere">
        <span class="text-muted-foreground">Approval needed from</span>{" "}
        <InlineButton
          class="[--inline-button-text-align:start] [--inline-button-white-space:normal]"
          onMouseDown={keepCaret}
          onClick={(event) =>
            void dispatch(
              openSideThread,
              environment,
              thread().ThreadId,
              sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
            )
          }
        >
          {props.title}
        </InlineButton>
      </p>
      <ApprovalDetail item={item()} />
      <Show when={item()?.appName}>
        {(name) => <p class="mt-2 text-muted-foreground">{name()}</p>}
      </Show>
      <Show when={!live()}>
        <p class="mt-2 text-warning-foreground">
          Provider process is gone. Interrupt or restart the child thread to respond.
        </p>
      </Show>
      <Show when={item()?.reason}>
        {(reason) => <p class="mt-2 wrap-anywhere text-muted-foreground">{reason()}</p>}
      </Show>
      <Show when={item()?.fullAccessOverride}>
        {(override) => (
          <p class="mt-2 text-muted-foreground">{fullAccessOverrideExplanation(override())}</p>
        )}
      </Show>
      <div class="mt-2 flex flex-wrap gap-2">
        <For each={options().filter(isPrimary)}>
          {(option) => (
            <Button
              size="sm-multiline"
              variant={option.decision === "accept" ? "default" : "outline"}
              disabled={disabled()}
              aria-description={option.warning}
              data-tip={option.warning}
              onMouseDown={keepCaret}
              onClick={() => {
                if (props.settled()) answer(option);
              }}
            >
              <Show when={option.warning}>
                <TriangleAlert class="size-3 shrink-0" />
              </Show>
              <span>{option.label}</span>
            </Button>
          )}
        </For>
        <Show when={more().length > 0}>
          <Button
            ref={(element: HTMLButtonElement) => {
              setTrigger(element);
            }}
            size="icon-sm"
            variant="outline"
            disabled={disabled()}
            aria-label="More approval options"
            aria-haspopup="menu"
            aria-expanded={open() ? "true" : "false"}
            onClick={() => setOpen(!open())}
            onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
          >
            <Ellipsis />
          </Button>
          <Presence when={open() && trigger()}>
            {(anchor) => (
              <MenuPopup
                anchor={anchor()}
                side="top"
                align="end"
                width="content"
                label="More approval options"
                onClose={() => setOpen(false)}
              >
                <For each={more()}>
                  {(option) => (
                    <MenuItem
                      disabled={disabled()}
                      aria-description={option.warning}
                      data-tip={option.warning}
                      onClick={() => answer(option)}
                    >
                      <Show when={option.warning}>
                        <TriangleAlert class="size-3 text-warning-foreground" />
                      </Show>
                      <span class="min-w-0 wrap-break-word whitespace-normal">
                        {option.scope === "project"
                          ? mSource(PROJECT_APPROVAL_LABEL)
                          : option.label}
                      </span>
                    </MenuItem>
                  )}
                </For>
              </MenuPopup>
            )}
          </Presence>
        </Show>
      </div>
      <Show when={failure()}>
        {(error) => (
          <p role="alert" class="mt-2 text-error-foreground">
            {error()}
          </p>
        )}
      </Show>
    </section>
  );
}

// Follows ChildThreadApprovals in apps/web/src/components/chat/ChildThreadApprovals.tsx.
/** Approvals the thread's subagents and side chats wait for, above its message box. */
export function ChildThreadApprovals() {
  const approvals = useSelect(childApprovals, useProvider(ThreadSession));
  const environment = useEntity(useProvider(Environment));
  const keyOf = (entry: { ThreadId: string; RequestId: string }) =>
    `${entry.ThreadId}\n${entry.RequestId}`;
  let movedAt = 0;
  // The first card appears where the timeline was, and answering one puts the next one's Approve
  // under the same finger, so a press aimed at what was there before must not answer it.
  createEffect(
    () => approvals().map(keyOf).join("\n"),
    () => {
      movedAt = performance.now();
    },
  );
  const settled = () => performance.now() - movedAt >= PRESS_GUARD_MS;
  return (
    <Show when={approvals().length > 0}>
      <div class="mb-2 flex max-h-[min(20rem,40dvh)] flex-col gap-2 overflow-auto">
        <For each={approvals()} keyed={keyOf}>
          {(entry) => (
            <Show when={environment().Replica.OpenThreads[entry().ThreadId]}>
              {(thread) => (
                <Show when={thread().RuntimeRequests[entry().RequestId]}>
                  {(request) => (
                    <OpenThread value={thread()}>
                      <RuntimeRequest value={request()}>
                        <ChildApproval title={entry().Title} settled={settled} />
                      </RuntimeRequest>
                    </OpenThread>
                  )}
                </Show>
              )}
            </Show>
          )}
        </For>
      </div>
    </Show>
  );
}
