import {
  ANOTHER_ADDRESS,
  linkDestination,
  linkRequestDefaultAccess,
  linkRequestDisplay,
  linkRequestTarget,
  linkRequestTargetName,
  offersLinkedEnvironments,
} from "@t3tools/client-runtime/link-request";
import {
  secretRequestAnswerInput,
  secretRequestDisplay,
  secretRequestInputs,
  type SecretRequestInput,
  secretRequestPrivacyLabel,
  secretRequestPrivacyNote,
  secretRequestReasonParts,
} from "@t3tools/client-runtime/secret-request";
import {
  feedbackCardPreview,
  feedbackConversationHint,
  feedbackPreviewFields,
  feedbackRequestDisplay,
  feedbackTraceLines,
  feedbackTraceSummary,
} from "@t3tools/client-runtime/feedback-request";
import { handoffRequestDisplay } from "@t3tools/client-runtime/handoff-request";
import {
  type AgentFeedbackPreview,
  AuthAccessWriteScope,
  type AuthEnvironmentScope,
  AuthMcpClientAccess,
  AuthOrchestrationOperateScope,
  type ServerConfig,
  sessionGrantsScope,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import {
  useInFlight,
  useProvider,
  useEntity,
  useDispatch,
  useSelect,
  createProvider,
} from "treflex-solid";
import { Dynamic, type JSX } from "@solidjs/web";
import {
  type Component,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { RUNTIME_MODE_CONFIG } from "./ComposerMenus";
import Environment from "./Environment";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Link,
  Lock,
  MessageSquare,
  Minus,
  MonitorUp,
  ShieldCheck,
  X,
} from "./icons";
import type { IHandoffAnswer } from "./Infrastructure/commandEffects";
import { takesPastedKey } from "./Infrastructure/pendingKeys";
import type { IWireTurnItem } from "./Infrastructure/wire";
import ItemRequest, {
  answerFeedback,
  answerHandoff,
  answerLink,
  answerSecret,
  handoffChoice,
  type IHandoffTargets,
  type IItemRequest,
  type ISecretReply,
  loadHandoffTargets,
  NO_HANDOFF_TARGETS,
  itemAnswerError,
} from "./ItemRequest";
import OpenThread, { showsCopy } from "./OpenThread";
import { Alert, AlertDescription, AlertTitle } from "./ui/Alert";
import { Button } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Switch as UiSwitch } from "./ui/Switch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Input } from "./ui/Input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { Dialog } from "./ui/Dialog";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "./ui/Wizard";

type IVisibility = "local" | "inherited" | "synthetic";
type SecretRequestItem = Extract<IWireTurnItem, { type: "secret_request" }>;
type LinkRequestItem = Extract<IWireTurnItem, { type: "link_request" }>;
type FeedbackRequestItem = Extract<IWireTurnItem, { type: "feedback_request" }>;
type HandoffRequestItem = Extract<IWireTurnItem, { type: "handoff_request" }>;

const CARD = "flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4";
const ERROR = "text-xs text-destructive";
const NOTE = "m-0 text-[0.75rem] text-muted-foreground";
const FIELD_LABEL = "block text-[0.75rem] font-medium text-foreground";

const ACCESS: Record<AuthMcpClientAccess, { Label: string; Description: string }> = {
  "read-only": {
    Label: "Read only",
    Description: "Read projects and threads. Cannot start, message or change anything.",
  },
  ...RUNTIME_MODE_CONFIG,
};
const accessLabel = (access: AuthMcpClientAccess) => ACCESS[access].Label;

// Follows WorkLogRow in apps/web/src/components/chat/WorkLog.tsx.
function OutcomeRow(props: { icon: Component; label: string; type: string; wrap?: boolean }) {
  return (
    <div
      class={`flex min-h-6 min-w-0 gap-1.5 p-0.5 text-[0.875rem] leading-6 text-secondary-label ${props.wrap ? "items-start" : "items-center"}`}
      data-item-type={props.type}
    >
      <span class="inline-flex size-6 flex-none items-center justify-center text-muted-foreground [&_svg]:size-3.5">
        <Dynamic component={props.icon} />
      </span>
      <span class={`min-w-0 ${props.wrap ? "wrap-anywhere" : "truncate"}`}>{props.label}</span>
    </div>
  );
}

/** A label written as an environment variable name, the only kind worth repeating as a prefix. */
const VARIABLE_NAME = /^[A-Z_][A-Z0-9_]{0,47}$/;

const asSecretAsk = (item: SecretRequestItem) => ({
  ...item,
  id: TurnItemId.make(item.id),
  threadId: ThreadId.make(item.threadId),
});

/** A card an agent asked for in the timeline, by its turn item. */
export function ItemRequestRow(props: { id: string; item: IWireTurnItem }) {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const visibility = (): IVisibility => threadState().Rows[props.id]?.visibility ?? "local";
  const entity = () => threadState().ItemRequests[props.id];
  const of = <T extends IWireTurnItem["type"]>(type: T) =>
    props.item.type === type ? (props.item as Extract<IWireTurnItem, { type: T }>) : null;
  return (
    <Switch>
      <Match when={of("secret_request")}>
        {(item) => <SecretCard item={item()} visibility={visibility()} entity={entity()} />}
      </Match>
      <Match when={of("link_request")}>
        {(item) => <LinkCard item={item()} visibility={visibility()} entity={entity()} />}
      </Match>
      <Match when={of("feedback_request")}>
        {(item) => <FeedbackCard item={item()} visibility={visibility()} entity={entity()} />}
      </Match>
      <Match when={of("handoff_request")}>
        {(item) => <HandoffCard item={item()} visibility={visibility()} entity={entity()} />}
      </Match>
    </Switch>
  );
}

const ASK_CARD = "flex min-w-0 flex-col rounded-xl border border-border/60 bg-card p-1";
const ASK_HEADER = "flex min-h-9 min-w-0 items-center gap-2 px-2.5 pb-1";
const ASK_TITLE = "m-0 min-w-0 flex-1 text-sm font-medium text-foreground";
const ASK_BODY =
  "flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-background px-2.5 pt-2 pb-2.5";
const ASK_NOTE = "m-0 min-w-0 px-1 text-xs text-muted-foreground";
const ASK_ERROR = "m-0 px-1 text-xs text-destructive";
const ASK_ACTIONS = "flex flex-wrap items-center justify-end gap-1";

const SECRET_TITLE = "flex-1 truncate text-sm font-medium text-foreground";

function useGrants(scope: AuthEnvironmentScope): () => boolean {
  const environmentState = useEntity(useProvider(Environment));
  return () => sessionGrantsScope(environmentState().Session, scope);
}

const outcomeLabel = (shown: { kind: "pending" } | { label: string }) =>
  "label" in shown ? shown.label : "";

const FEEDBACK_TITLE = "Feedback for the T3 team";

// Follows FeedbackRequestCard in apps/web/src/components/chat/FeedbackRequestCard.tsx.
function FeedbackCard(props: {
  item: FeedbackRequestItem;
  visibility: IVisibility;
  entity: IItemRequest | undefined;
}) {
  const display = () => feedbackRequestDisplay(props.item, props.visibility);
  const pending = () => (display().kind === "pending" ? props.entity : undefined);
  const [open, setOpen] = createSignal(false);
  return (
    <Show
      when={pending()}
      fallback={
        <Collapsible open={open()} onOpenChange={setOpen} data-item-type={props.item.type}>
          <CollapsibleTrigger class="flex min-h-6 w-full min-w-0 items-center gap-1.5 border-0 bg-transparent p-0.5 text-start text-[0.875rem] leading-6 text-secondary-label">
            <span class="inline-flex size-6 flex-none items-center justify-center text-muted-foreground [&_svg]:size-3.5">
              <Dynamic
                component={(() => {
                  const shown = display();
                  if (shown.kind !== "answered") return Lock;
                  return shown.outcome === "sent" ? Check : Minus;
                })()}
              />
            </span>
            <span class="min-w-0 flex-1 truncate">
              {FEEDBACK_TITLE} · {outcomeLabel(display())}
            </span>
            <ChevronDown class="size-3.5 flex-none text-muted-foreground" aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div class="pt-2 pb-1 pl-5">
              <FeedbackPreview preview={props.item.preview} />
            </div>
          </CollapsiblePanel>
        </Collapsible>
      }
    >
      {(entity) => <PendingFeedback state={entity()} item={props.item} />}
    </Show>
  );
}

const PendingFeedbackBody = (props: { item: FeedbackRequestItem } & { state: IItemRequest }) => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const request = useProvider(ItemRequest);
  const dispatch = useDispatch();
  const requestState = useEntity(request);
  const requestItemAnswerError = useSelect(itemAnswerError, request);
  const answering = useInFlight([answerFeedback], () => requestState());
  const unconfirmed = useSelect(showsCopy, thread);
  const mayAnswer = useGrants(AuthOrchestrationOperateScope);
  const busy = () => answering() || unconfirmed() || !mayAnswer();
  const [includeConversation, setIncludeConversation] = createSignal(false);
  const send = (reply: "send" | "decline") =>
    void dispatch(
      answerFeedback,
      request,
      threadState().EnvironmentId,
      threadState().ThreadId,
      reply,
      includeConversation(),
    );
  return (
    <section data-item-type={props.item.type} aria-label={FEEDBACK_TITLE} class={ASK_CARD}>
      <div class={ASK_HEADER}>
        <MessageSquare aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
        <h3 class={ASK_TITLE}>Send this report to the T3 team?</h3>
      </div>
      <div class={ASK_BODY}>
        <p class={ASK_NOTE}>
          This is everything that leaves your machine. Nothing is sent unless you press Send.
        </p>
        <Show when={props.item.conversationTrace}>
          {(trace) => (
            <label class="flex min-w-0 items-center justify-between gap-3 px-1">
              <span class="flex min-w-0 flex-col">
                <span class="text-sm text-foreground">Include the conversation</span>
                <span class="text-xs text-muted-foreground">
                  {feedbackConversationHint(trace())}
                </span>
              </span>
              <UiSwitch
                size="sm"
                checked={includeConversation()}
                onCheckedChange={setIncludeConversation}
                disabled={busy()}
              />
            </label>
          )}
        </Show>
        <div class="px-1">
          <FeedbackPreview preview={feedbackCardPreview(props.item, includeConversation())} />
        </div>
        <Show
          when={requestItemAnswerError()}
          fallback={
            <Show when={!mayAnswer()}>
              <p class={ASK_NOTE}>
                Only someone who can run agents on this machine can send or decline it.
              </p>
            </Show>
          }
        >
          {(error) => (
            <p role="alert" class={ASK_ERROR}>
              {error()}
            </p>
          )}
        </Show>
        <div class={ASK_ACTIONS}>
          <Button type="button" disabled={busy()} onClick={() => send("send")}>
            Send
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            disabled={busy()}
            onClick={() => send("decline")}
          >
            Don't send
          </Button>
        </div>
      </div>
    </section>
  );
};
const PendingFeedback = (props: { item: FeedbackRequestItem } & { state: IItemRequest }) => {
  return (
    <ItemRequest value={props.state}>
      <PendingFeedbackBody {...props} />
    </ItemRequest>
  );
};

function FeedbackPreview(props: { preview: AgentFeedbackPreview }) {
  const [open, setOpen] = createSignal(false);
  return (
    <div class="flex min-w-0 flex-col gap-2">
      <dl class="m-0 grid min-w-0 grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <For each={feedbackPreviewFields(props.preview)}>
          {(field) => (
            <div class="contents">
              <dt class="text-muted-foreground">{field.label}</dt>
              <dd class="m-0 min-w-0 wrap-anywhere text-foreground">{field.value}</dd>
            </div>
          )}
        </For>
      </dl>
      <Show when={props.preview.trace}>
        {(trace) => (
          <Collapsible open={open()} onOpenChange={setOpen}>
            <CollapsibleTrigger class="flex items-center gap-1 border-0 bg-transparent p-0 text-xs text-muted-foreground hover:text-foreground">
              <ChevronDown class="size-3.5" aria-hidden="true" />
              {feedbackTraceSummary(trace())}
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <ol class="m-0 mt-2 flex max-h-80 min-w-0 list-none flex-col gap-1 overflow-y-auto p-0 font-mono text-xs">
                <For each={feedbackTraceLines(trace())}>
                  {(entry) => (
                    <li class="min-w-0">
                      <span class="text-muted-foreground">{entry.line}</span>
                      <Show when={entry.text}>
                        {(text) => (
                          <p class="mt-0.5 mb-1 whitespace-pre-wrap wrap-anywhere text-foreground">
                            {text()}
                          </p>
                        )}
                      </Show>
                    </li>
                  )}
                </For>
              </ol>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </Show>
    </div>
  );
}

const HANDOFF_TITLE = "Move this thread";

// Follows HandoffRequestCard in apps/web/src/components/chat/HandoffRequestCard.tsx.
function HandoffCard(props: {
  item: HandoffRequestItem;
  visibility: IVisibility;
  entity: IItemRequest | undefined;
}) {
  const display = () => handoffRequestDisplay(props.item, props.visibility);
  const pending = () => (display().kind === "pending" ? props.entity : undefined);
  return (
    <Show
      when={pending()}
      fallback={
        <OutcomeRow
          type={props.item.type}
          icon={(() => {
            const shown = display();
            if (shown.kind !== "answered") return Lock;
            return shown.accepted ? Check : Minus;
          })()}
          label={`${HANDOFF_TITLE} · ${outcomeLabel(display())}`}
        />
      }
    >
      {(entity) => <PendingHandoff state={entity()} item={props.item} />}
    </Show>
  );
}

const PendingHandoffBody = (props: { item: HandoffRequestItem } & { state: IItemRequest }) => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const request = useProvider(ItemRequest);
  const dispatch = useDispatch();
  const requestState = useEntity(request);
  const requestItemAnswerError = useSelect(itemAnswerError, request);
  const answering = useInFlight([answerHandoff], () => requestState());
  const unconfirmed = useSelect(showsCopy, thread);
  const environmentState = useEntity(useProvider(Environment));
  const granted = useGrants(AuthOrchestrationOperateScope);
  const mayMove = () =>
    granted() && offersLinkedEnvironments(environmentState().Replica.Config as ServerConfig | null);
  const busy = () => answering() || unconfirmed() || !mayMove();
  const targets = useProvider(HandoffTargetsProvider, () => ({ ...NO_HANDOFF_TARGETS }));
  const targetsState = useEntity(targets);
  onSettled(() => {
    void dispatch(loadHandoffTargets, targets, threadState().EnvironmentId, threadState().ThreadId);
  });
  const [picked, setPicked] = createSignal<string | null>(null);
  const [pickedProject, setPickedProject] = createSignal<{
    EnvironmentId: string;
    ProjectId: string;
  } | null>(null);
  const choice = createMemo(() =>
    handoffChoice(targetsState().Options, props.item, picked(), pickedProject()),
  );
  const answer = (reply: IHandoffAnswer) =>
    void dispatch(
      answerHandoff,
      request,
      threadState().EnvironmentId,
      threadState().ThreadId,
      reply,
    );
  const error = () => requestItemAnswerError() ?? targetsState().Error;
  return (
    <section data-item-type={props.item.type} aria-label={HANDOFF_TITLE} class={ASK_CARD}>
      <div class={ASK_HEADER}>
        <MonitorUp aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
        <h3 class={ASK_TITLE}>Move this thread to another machine?</h3>
      </div>
      <div class={ASK_BODY}>
        <p class={ASK_NOTE}>
          It moves with its conversation and its code, uncommitted changes included. This copy
          becomes read-only.
        </p>
        <Select
          value={choice().Target?.environmentId ?? null}
          disabled={busy() || targetsState().Options.length === 0}
          onValueChange={setPicked}
        >
          <SelectTrigger size="sm" aria-label="Machine to continue on">
            <SelectValue
              placeholder={
                !targetsState().Loaded && targetsState().Error === null
                  ? "Asking linked machines…"
                  : "Choose a machine"
              }
            >
              {choice().Target?.label}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <For each={targetsState().Options}>
              {(option) => {
                const available = () => option.reason === null || option.projectSelectionRequired;
                return (
                  <SelectItem value={option.environmentId} disabled={!available()}>
                    {available() ? option.label : `${option.label}: ${option.reason}`}
                  </SelectItem>
                );
              }}
            </For>
          </SelectPopup>
        </Select>
        <Show when={choice().NeedsProject && choice().Choices.length > 0}>
          <Select
            value={choice().Project?.id ?? null}
            disabled={busy()}
            onValueChange={(projectId) => {
              const target = choice().Target;
              if (target !== null)
                setPickedProject({ EnvironmentId: target.environmentId, ProjectId: projectId });
            }}
          >
            <SelectTrigger size="sm" aria-label="Choose a project">
              <SelectValue placeholder="Choose a project">{choice().Project?.title}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              <For each={choice().Choices}>
                {(project) => (
                  <SelectItem value={project.id}>
                    {project.title} · {project.workspaceRoot}
                  </SelectItem>
                )}
              </For>
            </SelectPopup>
          </Select>
        </Show>
        <Show when={choice().NeedsProject && choice().Choices.length === 0}>
          <p class={ASK_NOTE}>
            {choice().Target?.reason ?? "No project is available on this machine."}
          </p>
        </Show>
        <Show
          when={error()}
          fallback={
            <Show when={!mayMove()}>
              <p class={ASK_NOTE}>
                Only someone who can run agents on this machine can move it or decline.
              </p>
            </Show>
          }
        >
          {(message) => (
            <p role="alert" class={ASK_ERROR}>
              {message()}
            </p>
          )}
        </Show>
        <div class={ASK_ACTIONS}>
          <Button
            type="button"
            disabled={busy() || !choice().CanMove}
            onClick={() => {
              const target = choice().Target;
              if (target !== null && choice().CanMove)
                answer({
                  Kind: "move",
                  EnvironmentId: target.environmentId,
                  ProjectId: choice().ProjectId,
                });
            }}
          >
            Move
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            disabled={busy()}
            onClick={() => answer({ Kind: "decline" })}
          >
            Not now
          </Button>
        </div>
      </div>
    </section>
  );
};
const PendingHandoff = (props: { item: HandoffRequestItem } & { state: IItemRequest }) => {
  return (
    <ItemRequest value={props.state}>
      <PendingHandoffBody {...props} />
    </ItemRequest>
  );
};

const HandoffTargetsProvider = createProvider<IHandoffTargets>("HandoffTargets", {
  component: true,
});

// Follows SecretRequestCard in apps/web/src/components/chat/SecretRequestCard.tsx.
function SecretCard(props: {
  item: SecretRequestItem;
  visibility: IVisibility;
  entity: IItemRequest | undefined;
}) {
  const display = () => secretRequestDisplay(props.item, props.visibility);
  const pending = () => {
    const shown = display();
    return shown.kind === "pending" ? props.entity : undefined;
  };
  return (
    <Show
      when={pending()}
      fallback={
        <OutcomeRow
          type={props.item.type}
          wrap
          icon={(() => {
            const shown = display();
            if (shown.kind !== "answered") return Lock;
            return shown.outcome === "saved" ? Check : Minus;
          })()}
          label={(() => {
            const shown = display();
            return shown.kind === "pending"
              ? props.item.label
              : `${props.item.label} · ${shown.label}`;
          })()}
        />
      }
    >
      {(entity) => <SecretForm state={entity()} item={props.item} />}
    </Show>
  );
}

const SecretFormBody = (props: { item: SecretRequestItem } & { state: IItemRequest }) => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const request = useProvider(ItemRequest);
  const dispatch = useDispatch();
  const requestState = useEntity(request);
  const requestItemAnswerError = useSelect(itemAnswerError, request);
  const answering = useInFlight([answerSecret], () => requestState());
  const unconfirmed = useSelect(showsCopy, thread);
  const busy = () => answering() || unconfirmed();
  const formId = createUniqueId();
  const errorId = createUniqueId();
  const privacyId = createUniqueId();
  const inputs = () => secretRequestInputs(props.item);
  const multiple = () => props.item.fields !== undefined;
  const inputId = (index: number) => `${formId}-${index}`;
  // Typed values stay in the inputs, outside state; only whether every one is filled is tracked.
  const elements = new Map<string, HTMLInputElement>();
  const [complete, setComplete] = createSignal(false);
  const typedValues = () =>
    Object.fromEntries(inputs().map((input) => [input.key, elements.get(input.key)?.value ?? ""]));
  const refreshComplete = () =>
    setComplete(
      secretRequestAnswerInput(asSecretAsk(props.item), { type: "save", values: typedValues() }) !==
        null,
    );
  onSettled(() =>
    takesPastedKey(threadState().ThreadId, (value) => {
      if (busy()) return false;
      const empty = inputs().find(
        (input) => input.secret && !elements.get(input.key)?.value.trim(),
      );
      const element = empty && elements.get(empty.key);
      if (element === undefined) return false;
      element.value = value;
      refreshComplete();
      element.focus();
      return true;
    }),
  );
  const reason = () => secretRequestReasonParts(props.item);
  const prefix = () =>
    !multiple() && VARIABLE_NAME.test(props.item.label) ? props.item.label : null;
  const describedBy = () =>
    requestItemAnswerError() === null ? privacyId : `${privacyId} ${errorId}`;

  const send = async (reply: ISecretReply) => {
    // A password field that leaves the page with text in it can prompt to save a login, so the
    // inputs are emptied before the card closes; a failed answer puts the values back.
    const typed = typedValues();
    for (const element of elements.values()) element.value = "";
    setComplete(false);
    const sent = await dispatch(
      answerSecret,
      request,
      threadState().EnvironmentId,
      threadState().ThreadId,
      props.item,
      reply,
    );
    if (sent === true) return;
    for (const [key, element] of elements) element.value = typed[key] ?? "";
    refreshComplete();
  };

  const field = (input: SecretRequestInput, index: number) => {
    const [revealed, setRevealed] = createSignal(false);
    const toggleRevealed = () => {
      const element = elements.get(input.key);
      const start = element?.selectionStart ?? null;
      const end = element?.selectionEnd ?? null;
      setRevealed((current) => !current);
      flush();
      // Chromium moves the caret to the start when a focused input's type changes, unless the
      // new type is laid out before the selection is put back.
      element?.getBoundingClientRect();
      element?.setSelectionRange(start, end);
    };
    const control = (
      <InputGroup>
        <Show when={prefix()}>{(name) => <VariablePrefix prefix={name()} />}</Show>
        <InputGroupInput
          ref={(element: HTMLInputElement) => elements.set(input.key, element)}
          id={inputId(index)}
          // Edge adds its own reveal button to password inputs; this field has its own toggle.
          class="[&_input::-ms-reveal]:hidden"
          // A CSS-masked text field still exposes its value to screen readers.
          type={input.secret && !revealed() ? "password" : "text"}
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
          data-1p-ignore=""
          data-lpignore="true"
          data-bwignore=""
          placeholder={input.placeholder}
          disabled={busy()}
          aria-invalid={requestItemAnswerError() !== null ? "true" : undefined}
          aria-describedby={describedBy()}
          onInput={refreshComplete}
        />
        <Show when={input.secret}>
          <InputGroupAddon align="inline-end">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={`Show ${input.label}`}
              aria-pressed={revealed() ? "true" : "false"}
              disabled={busy()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={toggleRevealed}
            >
              <Show when={revealed()} fallback={<Eye aria-hidden="true" />}>
                <EyeOff aria-hidden="true" />
              </Show>
            </Button>
          </InputGroupAddon>
        </Show>
      </InputGroup>
    );
    if (!multiple()) return control;
    return (
      <div class="flex min-w-0 flex-col gap-1">
        <label
          for={inputId(index)}
          class="px-1 text-xs font-medium wrap-anywhere text-muted-foreground"
        >
          {input.label}
        </label>
        {control}
      </div>
    );
  };

  return (
    <form
      class={ASK_CARD}
      data-item-type={props.item.type}
      autocomplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy()) void send({ type: "save", values: typedValues() });
      }}
      // On click, not pointerdown, so the click that follows doesn't take focus back; a click
      // that ends a text selection leaves it, so the reason can still be copied. The privacy
      // popover is outside the form, but its clicks bubble here.
      onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        if (!event.currentTarget.contains(event.target)) return;
        if (event.target.closest("input, button, a")) return;
        if (window.getSelection()?.isCollapsed === false) return;
        const empty = inputs().findIndex((input) => !elements.get(input.key)?.value.trim());
        document.getElementById(inputId(Math.max(empty, 0)))?.focus();
      }}
    >
      <div class="flex min-h-9 min-w-0 items-center gap-2 px-2.5 py-1.5">
        <KeyRound aria-hidden="true" class="size-4 shrink-0 text-warning" />
        <Show
          when={multiple()}
          fallback={
            <label for={inputId(0)} dir="auto" class={SECRET_TITLE}>
              {props.item.label}
            </label>
          }
        >
          <p dir="auto" class={SECRET_TITLE}>
            {props.item.label}
          </p>
        </Show>
        <span id={privacyId} class="sr-only">
          {secretRequestPrivacyNote(props.item)}
        </span>
        <SecretPrivacy item={props.item} describedBy={privacyId} />
      </div>
      <div class={ASK_BODY}>
        <Show when={reason().before !== "" || reason().link !== null}>
          <p class="min-w-0 px-1 text-sm wrap-anywhere whitespace-pre-line text-muted-foreground">
            {reason().before}
            <Show when={reason().link}>
              {(link) => (
                <a
                  href={link().href}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-tip={link().href}
                  class="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-4"
                >
                  {link().host}
                  <ArrowUpRight aria-hidden="true" class="size-3.5 shrink-0" />
                </a>
              )}
            </Show>
            {reason().after}
          </p>
        </Show>
        <Show when={multiple()}>
          <div class="flex min-w-0 flex-col gap-2">
            <For each={inputs()}>{(input, index) => field(input, index())}</For>
          </div>
        </Show>
        <div class="flex min-w-0 flex-wrap items-center gap-1.5">
          <Show when={!multiple()}>
            <div class={prefix() === null ? "min-w-40 flex-1" : "min-w-0 grow basis-72"}>
              {field(inputs()[0]!, 0)}
            </div>
          </Show>
          <div class="ms-auto flex max-w-full flex-wrap items-center justify-end gap-1">
            <Button type="submit" disabled={busy() || !complete()}>
              Save securely
            </Button>
            <Button
              type="button"
              variant="ghost-muted"
              disabled={busy()}
              onClick={() => void send({ type: "decline" })}
            >
              Decline
            </Button>
          </div>
        </div>
        <Show when={requestItemAnswerError()}>
          {(error) => (
            <p id={errorId} role="alert" class={ASK_ERROR}>
              {error()}
            </p>
          )}
        </Show>
      </div>
    </form>
  );
};
const SecretForm = (props: { item: SecretRequestItem } & { state: IItemRequest }) => {
  return (
    <ItemRequest value={props.state}>
      <SecretFormBody {...props} />
    </ItemRequest>
  );
};

const HOVER_OPEN_MS = 300;
// Long enough to cross the gap between the trigger and the popup.
const HOVER_CLOSE_MS = 150;

/** Who can read the value, in short; a hover or a press opens the whole note. */
function SecretPrivacy(props: { item: SecretRequestItem; describedBy: string }) {
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  const [opened, setOpened] = createSignal<"hover" | "press" | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = (next: () => void, delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(next, delay);
  };
  const enter = (event: PointerEvent) => {
    if (event.pointerType === "mouse")
      settle(() => setOpened((current) => current ?? "hover"), HOVER_OPEN_MS);
  };
  const leave = (event: PointerEvent) => {
    if (event.pointerType === "mouse")
      settle(() => setOpened((current) => (current === "hover" ? null : current)), HOVER_CLOSE_MS);
  };
  const close = () => {
    clearTimeout(timer);
    setOpened(null);
  };
  onCleanup(() => clearTimeout(timer));
  return (
    <>
      <button
        ref={setTrigger}
        type="button"
        class="-mx-1 max-w-3/5"
        aria-haspopup="dialog"
        aria-expanded="false"
        aria-describedby={props.describedBy}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onClick={() => {
          clearTimeout(timer);
          setOpened((current) => (current === "press" ? null : "press"));
        }}
      >
        <span class="flex min-h-6 cursor-pointer items-center gap-1.5 px-1 text-xs text-muted-foreground hover:text-foreground">
          <ShieldCheck class="size-3.5 shrink-0" aria-hidden="true" />
          <span class="truncate">{secretRequestPrivacyLabel(props.item)}</span>
        </span>
      </button>
      <Presence when={opened() !== null && trigger()}>
        {(anchor) => (
          <PopoverPopup
            anchor={anchor()}
            side="top"
            align="end"
            width="sm"
            padding="compact"
            touchBackdrop
            label={props.item.label}
            // Opened by hover, it leaves focus where it is, such as in the field being typed in.
            initialFocus={() =>
              untrack(opened) === "hover" ? (document.activeElement as HTMLElement | null) : null
            }
            onClose={close}
            onPointerEnter={enter}
            onPointerLeave={leave}
          >
            <p class="text-sm font-medium wrap-anywhere">{props.item.label}</p>
            <p class="text-xs text-muted-foreground">{secretRequestPrivacyNote(props.item)}</p>
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}

/** The variable's name before the value; the title above shows it whole when this is cut. */
function VariablePrefix(props: { prefix: string }) {
  return (
    <InputGroupAddon class="max-w-1/2 min-w-0 shrink-0">
      <p class="min-w-0 truncate border-e border-border pe-3 font-mono text-sm text-muted-foreground">
        {props.prefix}
      </p>
    </InputGroupAddon>
  );
}

/** Whether the agent left the machine for the user to pick. */
const picksMachine = (item: LinkRequestItem) =>
  item.environmentId === undefined && item.url === undefined;

// Follows LinkRequestCard in apps/web/src/components/chat/LinkRequestCard.tsx.
function LinkCard(props: {
  item: LinkRequestItem;
  visibility: IVisibility;
  entity: IItemRequest | undefined;
}) {
  const display = () => linkRequestDisplay(props.item, props.visibility, accessLabel);
  const pending = () => (display().kind === "pending" ? props.entity : undefined);
  return (
    <Show
      when={pending()}
      fallback={
        <OutcomeRow
          type={props.item.type}
          icon={(() => {
            const shown = display();
            if (shown.kind !== "answered") return Link;
            return shown.outcome === "linked" ? Check : shown.outcome === "failed" ? X : Minus;
          })()}
          label={(() => {
            const shown = display();
            return shown.kind === "pending" ? "" : shown.label;
          })()}
        />
      }
    >
      {(entity) => <PendingLink state={entity()} item={props.item} />}
    </Show>
  );
}

const PendingLinkBody = (props: { item: LinkRequestItem } & { state: IItemRequest }) => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const request = useProvider(ItemRequest);
  const dispatch = useDispatch();
  const requestState = useEntity(request);
  const requestItemAnswerError = useSelect(itemAnswerError, request);
  const answering = useInFlight([answerLink], () => requestState());
  const unconfirmed = useSelect(showsCopy, thread);
  const busy = () => answering() || unconfirmed();
  const mayAnswer = useGrants(AuthAccessWriteScope);
  // Each open is its own; an answer that lands after a close and reopen leaves the new one open.
  const [opened, setOpened] = createSignal<number | null>(null);
  let opens = 0;
  return (
    <div class={CARD} data-item-type={props.item.type}>
      <div class="flex min-w-0 flex-col gap-1">
        <p class="m-0 text-[0.875rem] font-medium text-foreground">
          {picksMachine(props.item)
            ? "Link a machine to this environment"
            : `Link ${linkRequestTargetName(props.item)} to this environment`}
        </p>
        <Show when={props.item.reason.trim()}>
          <p class="m-0 text-[0.875rem] text-muted-foreground">{props.item.reason}</p>
        </Show>
      </div>
      <Show when={opened() === null && requestItemAnswerError()}>
        {(error) => (
          <p role="alert" class={ERROR}>
            {error()}
          </p>
        )}
      </Show>
      <Show
        when={mayAnswer()}
        fallback={<p class={NOTE}>Only a session that manages access here can answer this.</p>}
      >
        <div class="flex min-w-0 items-center justify-end gap-2">
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={busy()}
            onClick={() =>
              void dispatch(
                answerLink,
                request,
                threadState().EnvironmentId,
                threadState().ThreadId,
                {
                  type: "decline",
                },
              )
            }
          >
            Decline
          </Button>
          <Button size="xs" disabled={busy()} onClick={() => setOpened((opens += 1))}>
            {picksMachine(props.item) ? "Choose machine…" : "Review link…"}
          </Button>
        </div>
      </Show>
      <Presence when={opened()} keyed>
        {(open) => (
          <LinkDialog
            item={props.item}
            onClose={() => {
              if (opened() === open()) setOpened(null);
            }}
          />
        )}
      </Presence>
    </div>
  );
};
const PendingLink = (props: { item: LinkRequestItem } & { state: IItemRequest }) => {
  return (
    <ItemRequest value={props.state}>
      <PendingLinkBody {...props} />
    </ItemRequest>
  );
};

type ILinkStep = "machine" | "access";

function LinkDialog(props: { item: LinkRequestItem; onClose: () => void }) {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const request = useProvider(ItemRequest);
  const dispatch = useDispatch();
  const requestState = useEntity(request);
  const requestItemAnswerError = useSelect(itemAnswerError, request);
  const busy = useInFlight([answerLink], () => requestState());
  const formId = createUniqueId();
  const { pickMachine, target, targetName, asksAddress, url, defaultAccess } = untrack(() => {
    const item = props.item;
    const machine = picksMachine(item);
    const picked = linkRequestTarget(item, [], machine ? ANOTHER_ADDRESS : null);
    return {
      pickMachine: machine,
      target: picked,
      targetName: picked.kind === "machine" ? picked.label : linkRequestTargetName(item),
      asksAddress: item.url === undefined,
      url: item.url,
      defaultAccess: linkRequestDefaultAccess(item),
    };
  });
  const steps: ILinkStep[] = asksAddress ? ["machine", "access"] : ["access"];
  const [step, setStep] = createSignal<ILinkStep>(steps[0]!);
  const [address, setAddress] = createSignal(url ?? "");
  const [access, setAccess] = createSignal(defaultAccess);
  const [pairingCode, setPairingCode] = createSignal("");
  const [attempted, setAttempted] = createSignal(false);
  const machineReady = () => target.kind !== "none" && address().trim().length > 0;
  const ready = () => machineReady() && pairingCode().trim().length > 0;
  const finishesHere = () => step() === "access";

  const submit = async () => {
    if (busy() || !ready()) return;
    setAttempted(true);
    const sent = await dispatch(
      answerLink,
      request,
      threadState().EnvironmentId,
      threadState().ThreadId,
      {
        type: "link",
        target: { url: address() },
        access: access(),
        pairingCode: pairingCode(),
      },
    );
    if (sent === true) props.onClose();
  };

  return (
    <Dialog
      onClose={() => {
        // An answer that lands after a close would still link.
        if (!busy()) props.onClose();
      }}
    >
      <WizardPopup>
        <WizardHeader
          title={pickMachine ? "Link a machine" : `Link ${targetName}`}
          description="Agents here can then launch, message and wait on threads there. Revoke it in that machine's Sharing & access."
        >
          <Show when={steps.length > 1}>
            <WizardSteps
              steps={["Machine", "Access"]}
              currentStep={steps.indexOf(step())}
              summaries={[target.kind === "none" ? null : targetName, null]}
              showSummaries
              isStepDisabled={(index) => busy() || (index === 1 && !machineReady())}
              onStepChange={(index) => {
                const next = steps[index];
                if (next !== undefined) setStep(next);
              }}
            />
          </Show>
        </WizardHeader>
        <WizardPanel holdHeight={busy()}>
          <form
            id={formId}
            class="space-y-4"
            autocomplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              if (finishesHere()) void submit();
              else if (machineReady()) setStep("access");
            }}
          >
            <Show
              when={step() === "machine"}
              fallback={
                <>
                  <AddressWarning address={address()} />
                  <label class="flex flex-col gap-1.5">
                    <span class={FIELD_LABEL}>Pairing code</span>
                    <Input
                      data-broadcast-field
                      value={pairingCode()}
                      onInput={(event) => setPairingCode(event.currentTarget.value)}
                      placeholder="Paste the code"
                      disabled={busy()}
                      autocomplete="one-time-code"
                      spellcheck="false"
                    />
                    <span class={NOTE}>
                      Create a link on {targetName}: Settings → Sharing & access → Authorized
                      clients → Create link, then paste its code here.
                    </span>
                  </label>
                  <AccessPicker value={access()} onChange={setAccess} disabled={busy()} />
                </>
              }
            >
              <label class="flex flex-col gap-1.5">
                <span class={FIELD_LABEL}>Address</span>
                <Input
                  value={address()}
                  onInput={(event) => setAddress(event.currentTarget.value)}
                  placeholder="https://machine.tailnet.ts.net"
                  disabled={busy()}
                  spellcheck="false"
                />
                <Show when={target.kind === "machine"}>
                  <span class={NOTE}>
                    This app has no address for {targetName} that another machine can reach. Enter
                    its https or Tailscale address.
                  </span>
                </Show>
              </label>
            </Show>
            <Show when={attempted() && requestItemAnswerError()}>
              {(error) => (
                <p role="alert" class={ERROR}>
                  {error()}
                </p>
              )}
            </Show>
          </form>
        </WizardPanel>
        <WizardFooter>
          <Show
            when={step() === "access" && steps.length > 1}
            fallback={
              <Button variant="outline" disabled={busy()} onClick={props.onClose}>
                Cancel
              </Button>
            }
          >
            <Button variant="outline" disabled={busy()} onClick={() => setStep("machine")}>
              Back
            </Button>
          </Show>
          <Button
            form={formId}
            type="submit"
            disabled={busy() || (finishesHere() ? !ready() : !machineReady())}
          >
            {busy() ? "Linking…" : finishesHere() ? "Link" : "Continue"}
          </Button>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}

function AddressWarning(props: { address: string }) {
  return (
    <Alert variant="warning">
      <AlertTitle>Check this address</AlertTitle>
      <AlertDescription>
        This app cannot confirm it is one of your machines. The pairing code you paste is sent
        there.
        <span class="block break-all">{linkDestination(props.address)}</span>
      </AlertDescription>
    </Alert>
  );
}

// Follows LinkAccessPicker in apps/web/src/components/settings/LinkAccessPicker.tsx.
function AccessPicker(props: {
  value: AuthMcpClientAccess;
  onChange: (access: AuthMcpClientAccess) => void;
  disabled: boolean;
}): JSX.Element {
  const labelId = createUniqueId();
  return (
    <div class="flex flex-col gap-1.5">
      <span id={labelId} class={FIELD_LABEL}>
        What agents here may do there
      </span>
      <Select
        value={props.value}
        disabled={props.disabled}
        onValueChange={(value) => props.onChange(value as AuthMcpClientAccess)}
      >
        <SelectTrigger aria-labelledby={labelId}>
          <SelectValue>{ACCESS[props.value].Label}</SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          <For each={AuthMcpClientAccess.literals}>
            {(option) => <SelectItem value={option}>{ACCESS[option].Label}</SelectItem>}
          </For>
        </SelectPopup>
      </Select>
      <p class={NOTE}>
        {ACCESS[props.value].Description} An agent never gets more access there than its own mode
        here. Below full access, it can change only threads this link started, not that machine's
        own threads, projects or settings.
      </p>
    </div>
  );
}
