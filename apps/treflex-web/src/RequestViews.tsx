import {
  type ApprovalTextPart,
  approvalTextParts,
  PROJECT_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
} from "@t3tools/client-runtime/state/thread-requests";
import { mSource } from "gt-i18n";
import {
  useInFlight,
  useDispatch,
  useEntity,
  useProvider,
  useResource,
  useSelect,
} from "treflex-solid";
import type { JSX } from "@solidjs/web";
import { AuthSettingsWriteScope, sessionGrantsScope } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";

import { SIDE_PANE } from "./Composer";
import Dictation, { dictationBusy, recording } from "./Dictation";
import Environment from "./Environment";

import { ChevronDown, ShieldQuestion, Terminal, X } from "./icons";
import type { IApprovalDecision } from "./Infrastructure/commandEffects";
import { keysOwner, pendingKeys } from "./Infrastructure/pendingKeys";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { Markdown } from "./Markdown";
import OpenThread from "./OpenThread";
import { type IAnswering, type IQuestion, questionProgress, samePlace } from "./questions";
import RuntimeRequest, {
  canAnswer,
  Responding,
  answerError,
  answerRequest,
  dismissRequest,
  type IRuntimeRequest,
} from "./RuntimeRequest";
import ThreadSession from "./ThreadSession";
import { WORK_ICON } from "./TimelineRows";
import { viewOf } from "./turnItemView";
import { InlineButton } from "./ui/Button";
import { CheckboxMark } from "./ui/Checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Kbd } from "./ui/Kbd";
import { RadioMark } from "./ui/RadioGroup";
import { ScrollArea } from "./ui/ScrollArea";
import { cleanupRef } from "./ui/cleanupRef";
import { BANNER, BANNER_BODY, BANNER_FRAME, BANNER_TITLE, ERROR_TEXT } from "./ui/notice";
import {
  advanceQuestion,
  answerWithFiles,
  chooseQuestionOption,
  setQuestionCustomAnswer,
  setQuestionIndex,
} from "./ThreadSession";
import { requestItems, showsCopy } from "./OpenThread";

const APPROVAL_STATE = "inline-flex items-center gap-1 text-warning-foreground [&>svg]:size-3.5";
const APPROVAL_NOTE = "block font-sans text-xs text-warning-foreground";

const QUESTION_MARK = "flex h-5 flex-none items-center justify-center";
const QUESTION_NOTE = "mx-0 mt-1.5 mb-0 text-[0.75rem]";

// Follows ApprovalText in apps/web/src/components/chat/ApprovalText.tsx.
/**
 * What an approval asks to run, as it will run: characters a screen wouldn't draw show by name,
 * and text too long to show whole shows its beginning and its end.
 */
function ApprovalText(props: { text: string }) {
  const scan = createMemo(() => approvalTextParts(props.text));
  const [clipped, setClipped] = createSignal(false);
  const [endClipped, setEndClipped] = createSignal(false);
  const hidden = () => scan().hiddenLength;
  return (
    <>
      <ApprovalTextBox parts={scan().parts} onClipped={setClipped} />
      <Show
        when={hidden() > 0}
        fallback={
          <Show when={clipped()}>
            <span class={APPROVAL_NOTE}>Scroll to read all of it.</span>
          </Show>
        }
      >
        <span class={APPROVAL_NOTE}>
          … {hidden().toLocaleString()}{" "}
          {hidden() === 1
            ? "character in the middle is not shown."
            : "characters in the middle are not shown."}{" "}
          The text ends with:
        </span>
        <ApprovalTextBox parts={scan().tail} fromEnd onClipped={setEndClipped} />
        <Show when={clipped() || endClipped()}>
          <span class={APPROVAL_NOTE}>Scroll each part to read all of it.</span>
        </Show>
      </Show>
    </>
  );
}

function ApprovalTextBox(props: {
  parts: ReadonlyArray<ApprovalTextPart>;
  /** Opens scrolled to its last line: the end of the text is what this box is for. */
  fromEnd?: boolean;
  onClipped: (clipped: boolean) => void;
}) {
  const watch = cleanupRef((box: HTMLElement) => {
    const measure = () => {
      if (props.fromEnd) box.scrollTop = box.scrollHeight;
      props.onClipped(box.scrollHeight > box.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  });
  return (
    <code
      ref={watch}
      tabindex={0}
      class="block max-h-40 min-w-0 overflow-auto font-mono text-[0.75rem] leading-5 font-medium whitespace-pre-wrap wrap-anywhere text-foreground select-text [scrollbar-width:thin] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset"
    >
      <For each={props.parts}>
        {(part) =>
          part.named ? (
            <span class="rounded-xs bg-warning-surface text-warning-foreground">{part.text}</span>
          ) : (
            part.text
          )
        }
      </For>
    </code>
  );
}

export type IApprovalItem = Extract<IWireTurnItem, { type: "approval_request" }>;

/** The turn item behind the approval in the providers above. */
export function useApprovalItem() {
  const items = useSelect(requestItems, useProvider(OpenThread));
  const request = useEntity(useProvider(RuntimeRequest));
  return createMemo((): IApprovalItem | null => {
    const held = items()[request().id];
    return held?.type === "approval_request" ? held : null;
  });
}

export function ApprovalDetail(props: { item: IApprovalItem | null }) {
  return (
    <Show
      when={props.item?.pushHooks}
      fallback={<ApprovalText text={props.item?.prompt ?? props.item?.requestKind ?? ""} />}
    >
      {(hooks) => (
        <>
          <span class="block min-w-0 text-[0.75rem] font-medium wrap-anywhere text-foreground select-text">
            {mSource(PUSH_HOOKS_APPROVAL_QUESTION)}
          </span>
          <dl
            class="m-0 grid min-w-0 grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-muted-foreground"
            data-approval-detail="push-hooks"
          >
            <For each={pushHooksApprovalRows(hooks())}>
              {(row) => (
                <div class="contents">
                  <dt class="text-foreground/80">{row.label}</dt>
                  <dd class="m-0 min-w-0 wrap-anywhere select-text">
                    <Show when={row.name}>
                      <span class="me-2 text-foreground">{row.name}</span>
                    </Show>
                    <code class="font-mono text-foreground">{row.code}</code>
                  </dd>
                </div>
              )}
            </For>
          </dl>
        </>
      )}
    </Show>
  );
}

const PendingApprovalBody = () => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const request = useProvider(RuntimeRequest);
  const dispatch = useDispatch();
  const requestState = useEntity(request);
  const requestAnswerError = useSelect(answerError, request);
  const responding = useInFlight(Responding, () => requestState());
  const unconfirmed = useSelect(showsCopy, thread);
  const item = useApprovalItem();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const options = () => {
    const given = item()?.options;
    const canRemember = sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope);
    return given?.length
      ? given.filter((option) => option.scope !== "project" || canRemember)
      : ([
          { decision: "decline", label: "Decline" },
          { decision: "accept", label: "Approve" },
        ] as const);
  };
  return (
    <div class="p-0.5">
      <div class="flex min-w-0 items-start gap-1.5 text-sm leading-relaxed text-secondary-label">
        <span class={WORK_ICON}>
          <Terminal class="stroke-2 opacity-70 light:brightness-60" />
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">
          <ApprovalDetail item={item()} />
        </div>
      </div>
      <div class="ml-7.5 flex flex-wrap items-center gap-1.5 text-[0.75rem] leading-4 text-muted-foreground">
        <Show
          when={canAnswer(requestState())}
          fallback={
            <span class={APPROVAL_STATE}>
              Provider process is gone. Interrupt or restart the run to respond.
            </span>
          }
        >
          <span class={APPROVAL_STATE}>
            <ShieldQuestion />
            Waiting for approval
          </span>
          <For each={options()}>
            {(option) => (
              <>
                <span>·</span>
                <InlineButton
                  tone={option.decision === "accept" ? "default" : "muted"}
                  disabled={responding() || unconfirmed()}
                  onClick={() =>
                    dispatch(
                      answerRequest,
                      request,
                      threadState().EnvironmentId,
                      threadState().ThreadId,
                      option.decision as IApprovalDecision,
                      null,
                    )
                  }
                >
                  <span class="whitespace-normal">
                    {"scope" in option && option.scope === "project"
                      ? mSource(PROJECT_APPROVAL_LABEL)
                      : option.label}
                  </span>
                </InlineButton>
              </>
            )}
          </For>
        </Show>
      </div>
      <Show when={requestAnswerError()}>
        {(error) => <p class={ERROR_TEXT}>Couldn't answer: {error()}</p>}
      </Show>
    </div>
  );
};
export const PendingApproval = (props: { state: IRuntimeRequest }) => {
  return (
    <RuntimeRequest value={props.state}>
      <PendingApprovalBody />
    </RuntimeRequest>
  );
};

const UnansweredRequestBody = () => {
  const thread = useProvider(OpenThread);
  const threadRequestItems = useSelect(requestItems, thread);
  const request = useProvider(RuntimeRequest);
  const requestState = useEntity(request);
  const view = createMemo(() => {
    const held = threadRequestItems()[requestState().id];
    return held == null ? null : viewOf(held);
  });
  return (
    <div class={BANNER} data-tone="warning">
      <div class={BANNER_TITLE}>
        <ShieldQuestion />
        <strong>{view()?.Label ?? `Request: ${requestState().kind}`}</strong>
      </div>
      <Show when={view()?.Body?.replace(/\n?Status: \w+$/, "")}>
        {(body) => <pre class={BANNER_BODY}>{body()}</pre>}
      </Show>
      <p class={BANNER_BODY}>Answer this one in the stock client.</p>
    </div>
  );
};
export const UnansweredRequest = (props: { state: IRuntimeRequest }) => {
  return (
    <RuntimeRequest value={props.state}>
      <UnansweredRequestBody />
    </RuntimeRequest>
  );
};

const SHORTCUT_BLOCKERS =
  'select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]';

function isAnswerBox(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(SIDE_PANE) === null &&
    target.closest("[data-composer-editor]") !== null
  );
}

// Follows answerBoxShortcutDigit in apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx.
// The digit comes from event.code; numpad is left out (Alt+numpad enters character codes on
// Windows), and on macOS an Option+digit that types printable ASCII (UK `#`) keeps typing.
function answerBoxShortcutDigit(event: KeyboardEvent): number {
  if (event.metaKey || event.shiftKey) return Number.NaN;
  const isMac = isMacPlatform(navigator.platform);
  const optionDigit = event.altKey && !event.ctrlKey;
  const controlDigit = event.ctrlKey && !event.altKey && isMac;
  if (!optionDigit && !controlDigit) return Number.NaN;
  if (optionDigit && isMac && /^[!-/:-~]$/.test(event.key)) return Number.NaN;
  const match = /^Digit([1-9])$/.exec(event.code);
  return match ? Number(match[1]) : Number.NaN;
}

const PendingQuestionBody = (
  props: {
    composer: (answering: IAnswering) => JSX.Element;
  } & { state: IRuntimeRequest },
) => {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const threadRequestItems = useSelect(requestItems, thread);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const request = useProvider(RuntimeRequest);
  const requestState = useEntity(request);
  const requestAnswerError = useSelect(answerError, request);
  const sendingAnswer = useInFlight(Responding, () => requestState());
  const uploadingAnswer = useInFlight(answerWithFiles, () => sessionState());
  const responding = () => sendingAnswer() || uploadingAnswer();
  const files = useResource(() => sessionState(), "Composer/Files");
  const preparing = () => files.value()?.Preparing ?? [];
  const requestId = untrack(() => requestState().id);
  const voice = useSelect(recording, useProvider(Dictation));
  const attached = (questionId: string) => {
    const place = { RequestId: requestId, QuestionId: questionId };
    return sessionState().QuestionFiles.filter((file) => samePlace(file.Place, place));
  };
  const filesBlocked = (questionId: string) =>
    attached(questionId).some((file) => files.value()?.Status[file.Id] !== undefined) ||
    preparing().some((image) =>
      samePlace(image.Place, { RequestId: requestId, QuestionId: questionId }),
    );
  const keysBlocked = (questionId: string) => {
    const place = { RequestId: requestId, QuestionId: questionId };
    return pendingKeys(keysOwner(sessionState().ThreadId, place)).length > 0;
  };
  const item = createMemo(() => {
    const held = threadRequestItems()[requestId];
    return held?.type === "user_input_request" ? held : null;
  });
  const questions = () => item()?.questions ?? [];
  const progress = createMemo(() =>
    questionProgress(
      questions(),
      sessionState().QuestionAnswers[requestId],
      sessionState().QuestionIndex[requestId] ?? 0,
      (questionId) => ({
        Count: attached(questionId).length,
        Busy: filesBlocked(questionId) || keysBlocked(questionId),
      }),
    ),
  );
  /** The questions that can't be answered yet, given that `optionId`'s files leave with its pick. */
  const blockedIds = (optionId?: string) =>
    questions()
      .map(({ id }) => id)
      .filter((id) => keysBlocked(id) || (id !== optionId && filesBlocked(id)));
  const canRespond = () => canAnswer(requestState());
  const unconfirmed = useSelect(showsCopy, thread);
  const held = () => responding() || unconfirmed();
  const locked = () => !canRespond() || held();
  const dismissible = () =>
    item()?.responseMode === "message" || requestState().responseCapability.type === "message";
  const [collapsedId, setCollapsedId] = createSignal<string | null>(null);
  const collapsed = () => {
    const id = collapsedId();
    return id !== null && id === progress().Question?.id;
  };

  /** An answer being dictated holds back the request, not the move to its next question. */
  const dictatedIds = () => {
    const { ThreadId, Field, Phase } = voice();
    const own =
      ThreadId === sessionState().ThreadId &&
      Field?.Kind === "answer" &&
      Field.RequestId === requestId;
    return own && dictationBusy(Phase) && progress().IsLastQuestion ? [Field.QuestionId] : [];
  };
  const advance = () => {
    if (held()) return;
    const blocked = [...blockedIds(), ...dictatedIds()];
    void dispatch(advanceQuestion, session, requestId, questions(), blocked);
  };
  const answering: IAnswering = {
    requestId,
    progress,
    responding,
    unconfirmed,
    canRespond,
    setCustomAnswer: (text) => {
      const question = progress().Question;
      if (question !== null) dispatch(setQuestionCustomAnswer, session, requestId, question, text);
    },
    blockedIds: () => blockedIds(),
    advance,
    previous: () =>
      dispatch(setQuestionIndex, session, requestId, Math.max(progress().QuestionIndex - 1, 0)),
  };

  const choose = (question: IQuestion, optionValue: string) => {
    if (!locked())
      void dispatch(
        chooseQuestionOption,
        session,
        requestId,
        questions(),
        question.id,
        optionValue,
        preparing(),
        [...blockedIds(question.id), ...dictatedIds()],
      );
  };
  const selected = (optionValue: string) =>
    progress().CustomAnswer.trim() === "" && progress().SelectedOptionValues.includes(optionValue);

  let options: HTMLDivElement | undefined;
  let content: HTMLDivElement | undefined;

  // Closing the question removes its focused box, whose `focusout` then fires inside the disposal.
  const [answerBoxFocused, setAnswerBoxFocused] = createSignal(false, { ownedWrite: true });
  const badgePrefix = () =>
    answerBoxFocused() && !locked() && !collapsed()
      ? isMacPlatform(navigator.platform)
        ? "⌥"
        : "Alt+"
      : "";

  onSettled(() => {
    const onFocusChange = () => setAnswerBoxFocused(isAnswerBox(document.activeElement));
    const onKeyDown = (event: KeyboardEvent) => {
      const question = progress().Question;
      if (question === null || locked() || collapsed() || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof Element && target.closest(SIDE_PANE)) return;
      // Focus starts in the answer box, where a bare digit types, so a modifier picks there.
      let digit: number;
      if (isAnswerBox(target)) digit = answerBoxShortcutDigit(event);
      else {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
        if (target instanceof HTMLElement && target.closest(SHORTCUT_BLOCKERS)) return;
        digit = Number.parseInt(event.key, 10);
      }
      if (Number.isNaN(digit) || digit < 1 || digit > 9) return;
      const option = question.options[digit - 1];
      if (option === undefined) return;
      event.preventDefault();
      if (event.repeat) return;
      choose(question, option.value ?? option.label);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusChange);
    document.addEventListener("focusout", onFocusChange);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusChange);
      document.removeEventListener("focusout", onFocusChange);
    };
  });

  createEffect(
    () => progress().Question?.id,
    () => {
      const scroller = content?.closest("[data-slot=scroll-area-viewport]");
      if (scroller) scroller.scrollTop = 0;
    },
    { defer: true },
  );
  // The next question's options replace the focused one, so focus would fall to <body>.
  const keepFocus = (event: FocusEvent) => {
    const lost = event.target;
    if (!(lost instanceof Element) || event.relatedTarget !== null) return;
    queueMicrotask(() => {
      if (lost.isConnected || !options?.isConnected) return;
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      (
        options.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        options.querySelector<HTMLElement>("button")
      )?.focus();
    });
  };

  return (
    <>
      <Show when={progress().Question}>
        {(question) => (
          <Collapsible
            class={`${BANNER_FRAME} pb-4`}
            open={!collapsed()}
            onOpenChange={(open) => setCollapsedId(open ? null : question().id)}
          >
            <CollapsibleTrigger
              class="group/head flex w-full items-center gap-2 border-0 bg-transparent py-1.5 pr-3 pl-4 text-start [font-family:inherit] text-[length:inherit] leading-6 text-inherit"
              data-tip={
                collapsed()
                  ? "Show the question and its options"
                  : "Hide the question and its options"
              }
            >
              <span class="max-w-[50%] flex-none truncate text-muted-foreground group-aria-expanded/head:max-w-none group-aria-expanded/head:flex-1">
                {question().header}
              </span>
              <Show when={collapsed()}>
                <span class="text-muted-foreground">·</span>
                <span class="min-w-0 flex-1 truncate text-secondary-label">
                  {question().question}
                </span>
              </Show>
              <span class="ml-auto flex flex-none items-center gap-1 text-muted-foreground [&_svg]:size-4 [&_svg]:[transition:transform_150ms]">
                <Show when={questions().length > 1}>
                  <span class="px-1 text-[0.75rem] tabular-nums">
                    {progress().QuestionIndex + 1}/{questions().length}
                  </span>
                </Show>
                <ChevronDown class="group-aria-[expanded=false]/head:[transform:rotate(180deg)]" />
                <Show when={dismissible()}>
                  <span
                    role="button"
                    tabindex={0}
                    class="inline-flex size-6 items-center justify-center rounded-[6px] hover:bg-accent hover:text-foreground"
                    aria-label="Dismiss question without answering"
                    data-tip="Dismiss question without answering"
                    aria-disabled={held() ? "true" : "false"}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!held())
                        dispatch(
                          dismissRequest,
                          request,
                          threadState().EnvironmentId,
                          threadState().ThreadId,
                        );
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      event.stopPropagation();
                      if (!held())
                        dispatch(
                          dismissRequest,
                          request,
                          threadState().EnvironmentId,
                          threadState().ThreadId,
                        );
                    }}
                  >
                    <X />
                  </span>
                </Show>
              </span>
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <ScrollArea
                radius="none"
                scrollFade
                overlayScrollbars
                class="max-h-[min(50vh,28rem)]"
              >
                <div ref={content} class="pt-0 pr-4 pb-1 pl-6 wrap-anywhere sm:pl-5.5">
                  <div class="pt-0.5 text-foreground/85 [&_.chat-markdown]:text-inherit!">
                    <Markdown text={question().question} fromUser />
                  </div>
                  <div ref={options} class="mt-1.5 -ml-2 sm:-ml-1.5" onFocusOut={keepFocus}>
                    <For each={question().options}>
                      {(option, index) => {
                        const value = () => option.value ?? option.label;
                        return (
                          <div>
                            <button
                              type="button"
                              class="flex w-full cursor-pointer items-start gap-2.5 rounded-[6px] border-0 bg-transparent py-1.5 pr-0 pl-2 text-start sm:pl-1.5 [font:inherit] text-[color-mix(in_srgb,var(--foreground)_70%,transparent)] hover:enabled:not-aria-pressed:bg-[color-mix(in_srgb,var(--muted)_30%,transparent)] focus-visible:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_25%,transparent)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:text-foreground"
                              aria-pressed={selected(value()) ? "true" : "false"}
                              disabled={locked()}
                              onClick={() => choose(question(), value())}
                            >
                              <span class={`${QUESTION_MARK} min-w-0`}>
                                <Show
                                  when={question().multiSelect}
                                  fallback={<RadioMark checked={selected(value())} />}
                                >
                                  <CheckboxMark checked={selected(value())} variant="contrast" />
                                </Show>
                              </span>
                              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                                <span class="text-[0.875rem] leading-5 font-medium">
                                  {option.label}
                                </span>
                                <Show when={option.description !== option.label}>
                                  <span class="text-2xs text-secondary-label">
                                    {option.description}
                                  </span>
                                </Show>
                              </span>
                              <Show when={index() < 9}>
                                <span class="flex h-5 min-w-7 flex-none items-center justify-end sm:min-w-6">
                                  <Kbd>{`${badgePrefix()}${index() + 1}`}</Kbd>
                                </span>
                              </Show>
                            </button>
                            <Show when={option.preview}>
                              {(preview) => (
                                <div class="pt-0 pr-2 pb-1.5 pl-9 text-foreground/70 sm:pl-8 [&_.chat-markdown]:text-xs! [&_.chat-markdown]:text-inherit! [&_.chat-markdown_pre:has(>code)]:text-(length:--font-size-code,12px)!">
                                  <Markdown text={preview()} fromUser />
                                </div>
                              )}
                            </Show>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                  <Show when={requestAnswerError()}>
                    {(error) => (
                      <p class={`${QUESTION_NOTE} text-error-foreground`}>
                        Couldn't answer: {error()}
                      </p>
                    )}
                  </Show>
                </div>
              </ScrollArea>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </Show>
      {props.composer(answering)}
    </>
  );
};
export const PendingQuestion = (
  props: {
    composer: (answering: IAnswering) => JSX.Element;
  } & { state: IRuntimeRequest },
) => {
  return (
    <RuntimeRequest value={props.state}>
      <PendingQuestionBody {...props} />
    </RuntimeRequest>
  );
};
