import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { wholeUploadPercent } from "@t3tools/client-runtime/upload-progress";
import {
  type ActiveTurnComposerAction,
  alternateComposerDispatchAction,
  resolveComposerDispatchMode,
} from "@t3tools/client-runtime/state/composer-dispatch";
import { composerShortcutEmpty } from "@t3tools/client-runtime/composer-shortcut-context";
import { isPasteAsTextShortcut } from "@t3tools/client-runtime/text-paste";
import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import {
  detectPastedSecrets,
  pastedSecretReference,
  pastedSecretReferenceFiles,
} from "@t3tools/client-runtime/secret-request";
import type { KeybindingCommand } from "@t3tools/contracts";
import { parseSideChatCommand } from "@t3tools/shared/composerTrigger";
import {
  useDispatch,
  useInFlight,
  useResource,
  useEntity,
  useProvider,
  useSelect,
} from "treflex-solid";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";

import {
  admitFiles,
  attachmentDetail,
  clipboardHtmlImageContent,
  clipboardImageNotReady,
  foldPastedText,
  imagesToAttachBesidePastedText,
  shouldHandleAttachmentPaste,
  splitTransferredFiles,
} from "./attachmentIntake";
import { AddSecretDialog, storeSecret } from "./AddSecretDialog";
import { namedText } from "./chipDocument";
import { useComposerChips } from "./ComposerChips";
import { ComposerCommandMenu, useComposerMenu } from "./ComposerCommandMenu";
import { ComposerEditor, type IComposerEditorHandle } from "./ComposerEditor";
import {
  EDIT_QUEUED_EVENT,
  FOCUS_COMPOSER_EVENT,
  type IEditQueued,
  type ITypedText,
  TOGGLE_DICTATION_EVENT,
  TYPE_INTO_COMPOSER_EVENT,
} from "./composerFocus";
import { formatContextTokens } from "./compaction";
import { dictationTakesEscape } from "./composerFocusRedirect";
import { ComposerContext, pressStripControl } from "./ComposerContext";
import {
  CompactToggle,
  type IPickerTarget,
  ModelPicker,
  PermissionsChip,
  RUNTIME_MODE_CONFIG,
} from "./ComposerMenus";
import { droppedThreadsText } from "./composerMentions";
import { applyMenuItem, type IMenuItem, insertReference, MENU_PLACEHOLDER } from "./composerMenu";
import { composerScrollKey, type IComposerScrollKey } from "./composerScroll";
import { StashButton, StashDrawer, useStashDrawer } from "./ComposerStash";
import { createTypingGuard } from "./composerTypingGuard";
import Dictation, {
  dictationBusy,
  cancelDictation,
  editDictation,
  recording,
  sendAfterDictation,
  startDictation as startDictationAction,
  stopDictation,
} from "./Dictation";
import { DictationPill, DictationPreview, MicButton, useVoiceOffered } from "./DictationControls";
import Environment, { startSideChat } from "./Environment";
import { loadEarlier } from "./HistoryWindow";
import {
  ArrowUp,
  Building,
  ChevronLeft,
  CornerUpRight,
  Eraser,
  File as FileIcon,
  ListPlus,
  Paperclip,
  Play,
  RefreshCw,
  X,
} from "./icons";
import type { IWireRuntimeMode } from "./Infrastructure/commandEffects";
import type { IFileStatus } from "./Infrastructure/composerFiles";
import {
  addPendingKeys,
  changePendingKeys,
  fillSecretCard,
  keysOwner,
  pendingKeys,
} from "./Infrastructure/pendingKeys";
import { arrowStep } from "./listNavigation";
import { runtimeModeCeiling } from "./modelOptions";
import { useNavigation } from "./navigation";
import { choosePreviousWorktree } from "./newThreadWorkspace";
import { useOverlays } from "./overlays";
import { duplicateKeys, PastedKeyChips } from "./PastedKeys";
import { cloneSendBlock, ProjectCloneBanner, useProjectClone } from "./ProjectClone";
import { type IPromptHistoryPosition, stepPromptHistory } from "./promptHistory";
import { advanceLabel, answerPlaceholder, type IAnswering, samePlace } from "./questions";
import { trace } from "./scrollTrace";
import { StageArt } from "./StageArt";
import { slashOffers } from "./slashCommands";
import { deleteStash, restoreStash, stashDraft } from "./Stash";
import { createStopClickGuard } from "./stopClickGuard";
import { onThreadDrop, THREAD_DROP_TARGET } from "./threadDrag";
import ThreadSession, {
  DEFAULT_RUNTIME_MODE,
  editFromHere,
  send as sendAction,
  addAttachments,
  approvalPlaceholder,
  beginQueuedEdit,
  canSteer,
  cancelHeldSend,
  compactionOffer,
  earlierPrompts,
  effectiveRuntimeMode,
  followUpBehavior,
  forkLatest,
  heldSend,
  holdSend,
  type ISendFollow,
  pendingApprovals,
  projectId,
  promptHistory,
  providerSendBlock,
  questionTarget,
  queueAction,
  queueShortcuts,
  removeAttachment,
  resumable,
  resumeStopped,
  retryAttachment,
  runtimeModes,
  setDraft,
  setFreshSession,
  setRuntimeMode,
  stepEffort,
  stopRun,
  stoppingRun,
} from "./ThreadSession";
import { Button, buttonVariants } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { BANNER, BANNER_TITLE } from "./ui/notice";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";
import { toastManager } from "./ui/toastStore";
import { raisesKeyboard } from "./ui/touch";
import {
  COARSE_POINTER_QUERY,
  composerCollapses,
  composerRequiresModifier,
  createMediaQuery,
  enterIsAlternate,
  enterSends,
  nextFrame,
  PHONE_QUERY,
  SHORT_TOUCH_QUERY,
} from "./viewport";
import { formatsMarkdown, sendShortcut } from "./Settings";

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD_LABEL = IS_MAC ? "⌘" : "Ctrl";

export const isAlternate = (event: MouseEvent | KeyboardEvent) =>
  IS_MAC ? event.metaKey : event.ctrlKey;

/** The strip at the foot of a thread that holds the composer, measured as --composer-height.
 * navigation.ts and ViewportDebug.tsx find it by `composer-lane`, which has no rule. */
export const COMPOSER_LANE =
  "composer-lane pointer-events-none absolute inset-x-0 bottom-0 z-20 mx-auto max-w-[calc(var(--chat-content-max-width)+2*var(--gutter))] px-(--gutter) pt-0 pb-[calc(var(--composer-gap,21px)+var(--safe-bottom))] *:pointer-events-auto in-[.chat-stage.with-details]:max-w-[calc(min(var(--chat-content-max-width),var(--details-lane,100vw))+2*var(--gutter))] in-[.chat-stage.with-details]:[translate:var(--details-shift)_0]";

/** The right panel while it shows a side thread, whose composer is the second one on screen. */
export const SIDE_PANE = "[data-side-pane]";

/** Where `/secret` was typed, which is where its key goes while the draft still reads `Text`. */
interface ISecretSpot {
  ThreadId: string;
  Text: string;
  At: number;
}

export const COMPOSER_SURFACE =
  "relative z-1 rounded-2xl border border-(--composer-outline) bg-[color-mix(in_srgb,var(--composer-surface)_var(--glass-opacity),transparent)] shadow-(--composer-shadow) backdrop-blur-(--glass-blur) backdrop-saturate-(--glass-saturation)";

const ROUND_BUTTON =
  "relative isolate inline-flex size-8 flex-none cursor-pointer items-center justify-center overflow-hidden rounded-full border-0 p-0 text-white shadow-[0_1px_2px_rgb(0_0_0/24%)] disabled:cursor-default disabled:opacity-64 disabled:shadow-none";
const HIDDEN_COLLAPSED = "in-data-collapsed:hidden";
const KEYS_BLOCK_SEND = "Secure or remove pending keys before sending.";

// iOS can fire mousedown after a prevented pointerdown, and its default blurs the prompt.
const keepFocus = (event: MouseEvent) => event.preventDefault();
const NOTE = "mx-4 my-1 text-[12px]";
const ERROR = `${NOTE} text-error-foreground ${HIDDEN_COLLAPSED}`;

function useFocusRequests(focus: (threadId: string) => void) {
  onSettled(() => {
    const onRequest = (event: Event) => focus((event as CustomEvent<string>).detail);
    window.addEventListener(FOCUS_COMPOSER_EVENT, onRequest);
    return () => window.removeEventListener(FOCUS_COMPOSER_EVENT, onRequest);
  });
}

function useTypedText(take: (event: Event, typed: ITypedText) => void) {
  onSettled(() => {
    const onTyped = (event: Event) => take(event, (event as CustomEvent<ITypedText>).detail);
    window.addEventListener(TYPE_INTO_COMPOSER_EVENT, onTyped);
    return () => window.removeEventListener(TYPE_INTO_COMPOSER_EVENT, onTyped);
  });
}

function useDictationKeys(
  toggle: () => void,
  escape: (event: KeyboardEvent, composingIn: EventTarget | null) => void,
) {
  onSettled(() => {
    let composingIn: EventTarget | null = null;
    const onCompositionStart = (event: CompositionEvent) => {
      composingIn = event.target;
    };
    const onCompositionEnd = () => {
      composingIn = null;
    };
    const onKeyDown = (event: KeyboardEvent) => escape(event, composingIn);
    window.addEventListener(TOGGLE_DICTATION_EVENT, toggle);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("compositionstart", onCompositionStart, true);
    window.addEventListener("compositionend", onCompositionEnd, true);
    return () => {
      window.removeEventListener(TOGGLE_DICTATION_EVENT, toggle);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("compositionstart", onCompositionStart, true);
      window.removeEventListener("compositionend", onCompositionEnd, true);
    };
  });
}

/** Holds whether ⌘ or Ctrl is down, so the send button can show what a click would do. */
function useAlternateHeld() {
  const [held, setHeld] = createSignal(false);
  onSettled(() => {
    const update = (event: KeyboardEvent) => setHeld(isAlternate(event));
    const clear = () => setHeld(false);
    window.addEventListener("keydown", update);
    window.addEventListener("keyup", update);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", update);
      window.removeEventListener("keyup", update);
      window.removeEventListener("blur", clear);
    };
  });
  return held;
}

function SendButton(props: {
  running: boolean;
  alternate: boolean;
  followUp: ActiveTurnComposerAction;
  canSteer: boolean;
  sending: boolean;
  held: boolean;
  /** With nothing to send, it resumes the stopped run or held queue instead. */
  resumes: boolean;
  disabled: boolean;
  blocked: string | null;
  /** The tokens this send compacts first, already formatted. */
  compacts: string | null;
  /** The Send shortcut asks for a modifier, which moves the alternate send to Shift with it. */
  shiftAlternate: boolean;
  label?: string | undefined;
  class: string;
  onSend: (alternate: boolean) => void;
}) {
  const mode = () =>
    resolveComposerDispatchMode({
      running: props.running,
      alternateModifier: props.alternate,
      activeTurnDefault: props.followUp,
      canSteer: props.canSteer,
    });
  const alternateAction = () => alternateComposerDispatchAction(props.followUp);
  const label = () =>
    props.held
      ? "Sending when ready"
      : props.sending
        ? props.resumes
          ? "Resuming"
          : "Sending"
        : (props.blocked ??
          props.label ??
          (props.resumes ? "Resume thread" : null) ??
          (props.compacts !== null
            ? "Compact and send"
            : mode() === "queue"
              ? "Queue message"
              : mode() === "steer"
                ? "Steer message"
                : "Submit message"));
  const tip = () =>
    props.blocked ??
    (props.resumes ? "Resume thread" : null) ??
    (props.compacts !== null
      ? `Summarize ${props.compacts} tokens of history, then send`
      : props.running && props.canSteer
        ? `Click to ${props.followUp}, ${MOD_LABEL}-click or ${MOD_LABEL}+${props.shiftAlternate ? "Shift+" : ""}Enter to ${alternateAction()}`
        : undefined);
  return (
    <button
      type="submit"
      class={`${ROUND_BUTTON} bg-transparent hover:enabled:brightness-110 ${props.class}`}
      aria-label={label()}
      aria-busy={props.sending || props.held ? "true" : undefined}
      data-tip={tip()}
      disabled={props.disabled || props.held}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={(event) => {
        event.preventDefault();
        props.onSend(isAlternate(event));
      }}
    >
      <span class="pointer-events-none absolute inset-0 -z-10" aria-hidden="true">
        <StageArt compact />
      </span>
      <Show
        when={!props.sending && !props.held}
        fallback={<Spinner size="sm" aria-hidden="true" />}
      >
        <Show when={!props.resumes} fallback={<Play class="fill-current" />}>
          <Show when={mode() !== "auto"} fallback={<ArrowUp />}>
            <Show when={mode() === "queue"} fallback={<CornerUpRight />}>
              <ListPlus />
            </Show>
          </Show>
        </Show>
      </Show>
    </button>
  );
}

// Follows the upload overlays in apps/web/src/components/chat/ComposerAttachmentStrip.tsx.
function UploadStatus(props: {
  status: IFileStatus | undefined;
  name: string;
  tile?: boolean;
  onRetry: () => void;
}) {
  const progress = () => {
    const status = props.status;
    return status?.Phase === "uploading" ? `${wholeUploadPercent(status.Progress)}%` : null;
  };
  const failure = () => {
    const status = props.status;
    return status?.Phase === "failed" ? status.Error : null;
  };
  return (
    <>
      <Show when={progress()}>
        {(label) => (
          <span
            class={
              props.tile
                ? "pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground"
                : "flex-none text-[12px] text-secondary-label tabular-nums"
            }
          >
            {label()}
          </span>
        )}
      </Show>
      <Show when={failure()}>
        {(error) => (
          <span class={props.tile ? "absolute bottom-1 left-1 flex" : "flex flex-none"}>
            <Button
              variant={props.tile ? "overlay" : "ghost"}
              size="icon-xs"
              aria-label={`Retry upload for ${props.name}`}
              data-tip={error()}
              onClick={() => props.onRetry()}
            >
              <RefreshCw />
            </Button>
          </span>
        )}
      </Show>
    </>
  );
}

function useAttachmentIntake() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const sessionQuestionTarget = useSelect(questionTarget, session);
  const files = useResource(() => sessionState(), "Composer/Files");
  /** What counts against the limit where files go now: the message's, or its whole request's. */
  const attached = () => {
    const requestId = sessionQuestionTarget()?.Place?.RequestId;
    const { Attachments, QuestionFiles } = sessionState();
    return [
      ...(requestId === undefined ? Attachments : QuestionFiles),
      ...(files.value()?.Preparing ?? []),
    ].filter((file) => file.Question?.RequestId === requestId);
  };
  const addFiles = async (picked: File[], pastedText = false) => {
    if (picked.length === 0) return;
    const target = sessionQuestionTarget();
    if (target?.Place === null) {
      toastManager.add({ type: "error", title: "This question cannot accept attachments." });
      return;
    }
    const place = target === null ? {} : { Question: { ...target.Place } };
    const admitted = admitFiles(picked, {
      Reserved: attached().length,
      FileLimit: environmentState().FileAttachmentLimit,
      UploadRoute: environmentState().UploadRoute,
      PastedText: pastedText,
    });
    const accepted = admitted.Accepted.map((file) => ({ ...file, ...place }));
    const others = accepted.filter((file) => file.Kind === "file");
    const images = accepted.filter((file) => file.Kind === "image");
    // Images prepare for seconds, so other files are supplied first and show at once.
    for (const group of [others, images]) {
      if (group.length === 0) continue;
      if (group === images && target === null) dispatch(cancelHeldSend, session);
      const supplied = await files.supply(group);
      if (supplied === undefined) {
        dispatch(
          addAttachments,
          session,
          [],
          "Attachments aren't available right now. Try again.",
          0,
        );
        return;
      }
      const pasted = pastedText ? supplied.Picked[0] : undefined;
      dispatch(
        addAttachments,
        session,
        supplied.Picked,
        supplied.Error ?? admitted.Error,
        supplied.Preparing,
      );
      // Follows the large-paste toast in apps/web/src/components/chat/useComposerAttachmentIntake.ts.
      if (pasted !== undefined) {
        toastManager.add({
          type: "info",
          title: `Large paste attached as ${pasted.Name}`,
          description: `${formatAttachmentSize(pasted.SizeBytes, undefined, undefined)} · Use ${
            IS_MAC ? "⌘⇧V" : "Ctrl+Shift+V"
          } to keep a large paste inline.`,
          data: { hideCopyButton: true },
        });
      }
    }
    if (admitted.Accepted.length === 0) dispatch(addAttachments, session, [], admitted.Error);
  };
  const addFolders = (folders: File[]) => {
    const folder = folders.at(-1);
    if (folder === undefined) return;
    toastManager.add({
      type: "error",
      title: `Couldn't get the path of "${folder.name}"`,
      description: "Type the folder path with @ instead.",
    });
  };
  return { files, target: sessionQuestionTarget, attached, addFiles, addFolders };
}

/** The thread's drop target for files, with stock's "Drop files to attach" overlay. */
export function FileDropSection(props: {
  /** A maximized panel covers it. It keeps a full width, since a thread at none loses its scroll. */
  away?: boolean;
  children: JSX.Element;
}) {
  const intake = useAttachmentIntake();
  const [dragActive, setDragActive] = createSignal(false);
  const isFileDrag = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
  const movedWithin = (event: DragEvent & { currentTarget: HTMLElement }) =>
    event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget);
  onSettled(() => {
    // Escape can cancel a drag without a dragleave.
    const clear = () => setDragActive(false);
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
    };
  });
  return (
    <section
      class={`flex h-full min-w-0 flex-col ${props.away === true ? "invisible absolute inset-0" : "relative flex-1"}`}
      inert={props.away === true}
      onDragEnter={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        if (!movedWithin(event)) setDragActive(true);
      }}
      onDragOver={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        event.dataTransfer!.dropEffect = "copy";
        setDragActive(true);
      }}
      onDragLeave={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        if (!movedWithin(event)) setDragActive(false);
      }}
      onDrop={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        setDragActive(false);
        const { files, folders } = splitTransferredFiles(event.dataTransfer!);
        intake.addFolders(folders);
        void intake.addFiles(files);
      }}
    >
      <Show when={dragActive()}>
        <div class="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/60 bg-primary/[0.035]">
          <div
            role="status"
            class="flex items-center gap-2 rounded-full border border-primary/25 bg-background/95 px-4 py-2.5 text-[14px] font-medium text-foreground shadow-[0_10px_15px_-3px_rgb(0_0_0/10%)] [&_svg]:text-primary"
          >
            <Paperclip />
            Drop files to attach
          </div>
        </div>
      </Show>
      {props.children}
    </section>
  );
}

// Follows heldComposerSendBannerItem in apps/web/src/components/chat/ComposerHeldSendBanner.tsx.
function HeldSendBanner(props: { preparing: number; onCancel: () => void }) {
  const label = () =>
    props.preparing === 0
      ? "Sending message"
      : props.preparing === 1
        ? "Sending once image is ready"
        : `Sending once ${props.preparing} images are ready`;
  return (
    <div class={BANNER}>
      <div class={BANNER_TITLE}>
        <Spinner size="xs" aria-hidden="true" />
        <strong aria-live="polite">{label()}</strong>
        <span class="font-normal text-muted-foreground">Edit or press Esc to cancel</span>
        <Button
          size="xs"
          variant="ghost"
          class="ml-auto"
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => props.onCancel()}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

// Follows the managed-runtime-mode banner in apps/web/src/components/chat/ChatComposer.tsx.
function PolicyCeilingBanner(props: {
  denial: string;
  fallback: IWireRuntimeMode | null;
  onSwitch: (mode: IWireRuntimeMode) => void;
}) {
  return (
    <div class={BANNER} data-tone="warning">
      <div class={`${BANNER_TITLE} flex-wrap`}>
        <Building class="size-4 flex-none" />
        <strong class="min-w-0 flex-[1_1_15rem]" aria-live="polite">
          {props.denial}
        </strong>
        <Show when={props.fallback}>
          {(mode) => (
            <Button
              size="xs"
              variant="ghost"
              class="ml-auto"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => props.onSwitch(mode())}
            >
              Switch to {RUNTIME_MODE_CONFIG[mode()].Label}
            </Button>
          )}
        </Show>
      </div>
    </div>
  );
}

// Follows freshSessionBannerItem in apps/web/src/components/chat/ComposerFreshSession.tsx.
function FreshSessionBanner(props: { onKeep: () => void }) {
  return (
    <div class={BANNER}>
      <div class={BANNER_TITLE}>
        <Eraser class="size-4 flex-none" />
        <strong class="min-w-0 truncate" aria-live="polite">
          Your next message starts a fresh session
        </strong>
        <span
          class="w-0 min-w-0 grow truncate font-normal text-muted-foreground max-sm:sr-only"
          data-tip="The agent won't see earlier messages in this thread."
        >
          The agent won't see earlier messages in this thread.
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          class="ml-auto"
          aria-label="Keep the current session"
          data-tip="Keep the current session"
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => props.onKeep()}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}

function StopButton(props: { stopping: boolean; class: string; onStop: () => void }) {
  return (
    <button
      type="button"
      class={`${ROUND_BUTTON} bg-destructive/90 hover:enabled:bg-destructive ${props.class}`}
      aria-label={props.stopping ? "Stopping" : "Stop generation"}
      data-tip={props.stopping ? "Stopping" : "Stop generation"}
      disabled={props.stopping}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={() => props.onStop()}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
        <rect x="2" y="2" width="8" height="8" rx="1.5" />
      </svg>
    </button>
  );
}

function AnswerActions(props: { question: IAnswering }) {
  const progress = () => props.question.progress();
  const responding = () => props.question.responding();
  return (
    <>
      <Show when={progress().QuestionIndex > 0}>
        <Button
          variant="outline"
          size="icon-sm"
          class="ml-[5px]"
          aria-label="Previous question"
          data-tip="Previous question"
          disabled={responding()}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => props.question.previous()}
        >
          <ChevronLeft class="size-3.5" />
        </Button>
      </Show>
      <button
        type="submit"
        class="ml-2 h-7 flex-none cursor-pointer whitespace-nowrap rounded-full border-0 bg-primary px-3 py-0 text-[14px] font-medium text-primary-foreground shadow-[0_1px_2px_color-mix(in_srgb,var(--primary)_24%,transparent)] hover:enabled:bg-[color-mix(in_srgb,var(--primary)_90%,var(--background))] disabled:cursor-default disabled:opacity-64 disabled:shadow-none"
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        disabled={
          !props.question.canRespond() ||
          responding() ||
          (progress().IsLastQuestion ? progress().Answers === null : !progress().CanAdvance)
        }
      >
        {advanceLabel(progress(), responding())}
      </button>
    </>
  );
}

export function Composer(props: {
  active?: boolean;
  onSend?: () => void;
  onScrollKey?: (key: IComposerScrollKey) => void;
  question?: IAnswering;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentSendShortcut = useSelect(sendShortcut, environment);
  const environmentFormatsMarkdown = useSelect(formatsMarkdown, environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionStoppingRun = useSelect(stoppingRun, session);
  const sessionProjectId = useSelect(projectId, session);
  const sessionHeldSend = useSelect(heldSend, session);
  const sessionCompactionOffer = useSelect(compactionOffer, session);
  const sessionFollowUpBehavior = useSelect(followUpBehavior, session);
  const sessionCanSteer = useSelect(canSteer, session);
  const sessionPromptHistory = useSelect(promptHistory, session);
  const sessionEarlierPrompts = useSelect(earlierPrompts, session);
  const sessionEffectiveRuntimeMode = useSelect(effectiveRuntimeMode, session);
  const sessionRuntimeModes = useSelect(runtimeModes, session);
  const sessionProviderSendBlock = useSelect(providerSendBlock, session);
  const sessionPendingApprovals = useSelect(pendingApprovals, session);
  const sessionApprovalPlaceholder = useSelect(approvalPlaceholder, session);
  const sessionResumable = useSelect(resumable, session);
  const sessionQueueShortcuts = useSelect(queueShortcuts, session);
  const resuming = useInFlight(resumeStopped, () => sessionState());
  const sendingMessage = useInFlight(sendAction, () => sessionState());
  const forkingSide = useInFlight(startSideChat, () => environmentState());
  const sending = () =>
    sendingMessage() || (forkingSide() && parseSideChatCommand(held().Draft) !== null);
  const [pickerTarget, setPickerTarget] = createSignal<IPickerTarget | null>(null);
  const [permissionsOpen, setPermissionsOpen] = createSignal(false);
  const [secretSpot, setSecretSpot] = createSignal<ISecretSpot | null>(null);
  const rewinding = useInFlight(editFromHere, () => sessionState());
  const held = () => sessionState();
  const intake = useAttachmentIntake();
  const files = intake.files;
  const asked = () => {
    const question = props.question?.progress().Question;
    return question == null ? null : question;
  };
  const answering = () => (asked() === null ? undefined : props.question);
  const shownPlace = () => {
    const question = asked();
    return question === null
      ? null
      : { RequestId: props.question!.requestId, QuestionId: question.id };
  };
  const owner = () => keysOwner(held().ThreadId, shownPlace());
  const keys = () => pendingKeys(owner());
  const shownFiles = () => {
    const shown = shownPlace();
    return shown === null
      ? held().Attachments
      : held().QuestionFiles.filter((file) => samePlace(file.Question, shown));
  };
  const images = () => shownFiles().filter((file) => file.Kind === "image");
  const otherFiles = () => shownFiles().filter((file) => file.Kind === "file");
  const preparing = () =>
    (files.value()?.Preparing ?? []).filter((image) => samePlace(image.Question, shownPlace()));
  const fileStatus = (id: string) => files.value()?.Status[id];
  const preview = (id: string) => files.value()?.Previews[id];
  const [pasteAsTextUntil, setPasteAsTextUntil] = createSignal(0);
  const noProvider = () => environmentState().Replica.Providers.length === 0;
  const approvalAsked = () => !answering() && sessionApprovalPlaceholder() !== null;
  const placeholder = () => {
    const question = asked();
    if (question !== null) return answerPlaceholder(question);
    if (noProvider()) return "Enable a provider in Settings to send a message";
    return sessionApprovalPlaceholder() ?? MENU_PLACEHOLDER;
  };
  const text = () => answering()?.progress().CustomAnswer ?? held().Draft;
  const answerLocked = () => {
    const question = asked();
    return (
      question !== null && (question.allowCustomAnswer === false || !props.question!.canRespond())
    );
  };
  const isDraft = () => held().NewThreadProjectId !== null;
  const stopping = () => sessionStoppingRun();
  const stopGuard = createStopClickGuard();
  createEffect(
    () => props.active === true,
    (active) => stopGuard.settled(active),
  );
  const guardStopLanding = cleanupRef((toolbar: HTMLDivElement) => {
    const swallow = (event: MouseEvent) => {
      if (!stopGuard.swallows()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    toolbar.addEventListener("click", swallow, true);
    return () => toolbar.removeEventListener("click", swallow, true);
  });
  const clone = useProjectClone(() => sessionProjectId());
  const ceiling = createMemo(() =>
    runtimeModeCeiling(
      environmentState().Replica.Config,
      sessionEffectiveRuntimeMode(),
      sessionRuntimeModes(),
    ),
  );
  // A dictated send goes from the transcript's arrival, so it can't wait for images.
  const blocked = () =>
    cloneSendBlock(clone()) ??
    (keys().length > 0 ? KEYS_BLOCK_SEND : null) ??
    (dictating() && preparing().length > 0 ? "Waiting for images to finish preparing" : null) ??
    ceiling()?.Denial ??
    sessionProviderSendBlock();
  const sendHeld = () => sessionHeldSend();
  const canSend = () =>
    blocked() === null && !sending() && !resuming() && !sendHeld() && holdsMessage();
  const holdsMessage = () =>
    held().Draft.trim() !== "" || held().Attachments.length > 0 || preparing().length > 0;
  const resumes = () =>
    !answering() &&
    !dictating() &&
    !holdsMessage() &&
    keys().length === 0 &&
    sessionResumable() !== null;
  const canResume = () => resumes() && !resuming() && blocked() === null;
  const [unseen, setUnseen] = createSignal<ReadonlySet<string>>(new Set());
  const typingGuard = createTypingGuard(setUnseen);
  onCleanup(() => typingGuard.dispose());
  createEffect(
    () => sessionPendingApprovals(),
    (ids) => typingGuard.requests(ids),
  );
  const shownApprovals = () => sessionPendingApprovals().filter((id) => !unseen().has(id));
  // Follows followUpBehavior in apps/web/src/components/chat/ChatComposer.tsx: a send declines the
  // approvals shown, so it steers the run that waits on them.
  const followUp = () => (shownApprovals().length > 0 ? "steer" : sessionFollowUpBehavior());
  const phone = createMediaQuery(`${PHONE_QUERY}, ${SHORT_TOUCH_QUERY}`);
  const [focused, setFocused] = createSignal(false);
  const overlays = useOverlays();
  const navigation = useNavigation();
  const voiceOffered = useVoiceOffered();
  const dictation = useProvider(Dictation);
  const dictationRecording = useSelect(recording, dictation);
  const voice = () => dictationRecording();
  const ownsVoice = () => voice().ThreadId === held().ThreadId && voice().Phase !== "idle";
  const dictating = () => ownsVoice() && dictationBusy(voice().Phase);
  const submittingVoice = () => dictating() && voice().SubmitMode !== null;
  const voiceElsewhere = () => !ownsVoice() && dictationBusy(voice().Phase);
  const collapsed = () =>
    !answering() &&
    !ownsVoice() &&
    keys().length === 0 &&
    composerCollapses({
      Phone: phone(),
      Focused: focused(),
      Draft: held().Draft,
      HasAttachments: held().Attachments.length > 0,
    });
  let form!: HTMLFormElement;
  let editor!: IComposerEditorHandle;
  // Follows isInSideChatPane in stock: window-wide requests go to the side pane's composer only
  // while focus is in that pane, and to the thread's own composer otherwise.
  const owns = () =>
    (form.closest(SIDE_PANE) !== null) === (document.activeElement?.closest(SIDE_PANE) != null);
  // Focuses within the tap, since iOS raises the keyboard only for focus inside a user gesture.
  const expand = () => {
    trace("composer expand");
    setFocused(true);
    // The collapsed composer hides the editor, which can't take focus until it shows.
    flush();
    editor.focusEnd();
  };
  useFocusRequests((threadId) => {
    if (threadId === held().ThreadId) expand();
  });
  // A tap on a control would take focus from the prompt and drop the on-screen keyboard.
  const keepPromptFocus = (event: MouseEvent) => {
    if (phone()) event.preventDefault();
  };
  const collapseFrame = nextFrame();
  const collapseIfLeft = () => {
    if (form.contains(document.activeElement)) return;
    // Menus portal out of the form, and an open one still belongs to the composer.
    if (overlays.open()) return;
    trace("composer left");
    setFocused(false);
    typingGuard.leave();
  };
  const coarsePointer = createMediaQuery(COARSE_POINTER_QUERY);
  const alternateHeld = useAlternateHeld();
  const running = () => props.active === true;
  const requiresModifier = () => composerRequiresModifier(environmentSendShortcut(), held().Draft);
  const compactTokens = () => (answering() || resumes() ? null : sessionCompactionOffer());
  const compacts = () => {
    const tokens = compactTokens();
    return tokens === null || held().KeepFullHistory ? null : formatContextTokens(tokens);
  };
  const send = (alternate = false, follow: ISendFollow = "stay") => {
    if (keys().length > 0) toastManager.add({ type: "info", title: KEYS_BLOCK_SEND });
    const question = answering();
    if (question !== undefined) {
      question.advance();
      return;
    }
    if (blocked() !== null) return;
    const mode = resolveComposerDispatchMode({
      running: running(),
      alternateModifier: alternate,
      activeTurnDefault: followUp(),
      canSteer: sessionCanSteer(),
    });
    const approvals = shownApprovals();
    if (dictating()) {
      props.onSend?.();
      typingGuard.release();
      void dispatch(sendAfterDictation, dictation, held().ThreadId, mode, approvals, follow);
      return;
    }
    if (resumes()) {
      if (resuming() || sending() || rewinding() || stopGuard.swallows()) return;
      props.onSend?.();
      dispatch(resumeStopped, session);
      return;
    }
    if (!canSend()) return;
    props.onSend?.();
    typingGuard.release();
    if (preparing().length > 0) dispatch(holdSend, session, mode, approvals, follow);
    else dispatch(sendAction, session, mode, approvals, follow);
    if (phone()) editor.blur();
  };
  const stop = () => {
    stopGuard.stopClicked();
    dispatch(stopRun, session);
  };
  const startDictation = () => {
    const text = held().Draft;
    const { start, end } = editor.focused()
      ? editor.selection()
      : { start: text.length, end: text.length };
    void dispatch(startDictationAction, environment, held().ThreadId, {
      Text: text,
      Start: start,
      End: end,
    });
  };
  const [cursor, setCursor] = createSignal<number | null>(0);
  const menu = useComposerMenu(() => held().Draft, cursor);
  const chips = useComposerChips(menu.skills);
  useDictationKeys(
    () => {
      if (!owns() || answering() || !voiceOffered()) return;
      if (dictating()) {
        if (voice().Phase === "recording") void dispatch(stopDictation, dictation);
      } else if (!voiceElsewhere()) startDictation();
    },
    (event, composingIn) => {
      if (!dictating()) return;
      const layerOpen = overlays.open() || menu.open() !== null;
      if (!dictationTakesEscape(event, layerOpen, composingIn)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void dispatch(cancelDictation, dictation);
    },
  );

  const showsPermissions = () =>
    isDraft() || sessionEffectiveRuntimeMode() !== DEFAULT_RUNTIME_MODE;
  const controlsHidden = () => phone() && ownsVoice();
  const openPicker = (at: IPickerTarget["At"]) => {
    if (controlsHidden()) return false;
    if (pickerTarget() !== null) {
      setPickerTarget(at === "models" ? null : { At: at });
      return true;
    }
    overlays.press(document.body);
    setPickerTarget({ At: at });
    return true;
  };
  const openPermissions = () => {
    if (!showsPermissions() || collapsed() || pickerTarget() !== null)
      return openPicker("permissions");
    if (controlsHidden()) return false;
    const open = permissionsOpen();
    overlays.press(document.body);
    setPermissionsOpen(!open);
    return true;
  };
  const sendNextQueued = () => {
    const { Next: runId } = sessionQueueShortcuts();
    if (runId === null) return false;
    if (held().QueuedEdits[runId] === undefined)
      dispatch(queueAction, session, { Kind: "sendNow", RunId: runId });
    return true;
  };
  const editLastQueued = () => {
    const { Editable: runId } = sessionQueueShortcuts();
    const { start, end } = editor.selection();
    if (runId === null || start !== 0 || end !== 0) return false;
    dispatch(beginQueuedEdit, session, runId);
    const detail: IEditQueued = { ThreadId: held().ThreadId, RunId: runId };
    window.dispatchEvent(new CustomEvent(EDIT_QUEUED_EVENT, { detail }));
    return true;
  };
  const changeEffort = (direction: 1 | -1) => {
    if (noProvider() || answering()) return false;
    dispatch(stepEffort, session, direction);
    return true;
  };
  const stash = useStashDrawer({
    restore: (entryId) => {
      const threadId = held().ThreadId;
      void dispatch(restoreStash, environment, threadId, entryId).then(() => {
        if (phone() || !form.isConnected || held().ThreadId !== threadId) return;
        flush();
        editor.focusEnd();
      });
    },
    remove: (entryId) => void dispatch(deleteStash, environment, entryId),
  });
  const stashShown = () =>
    stash.open() && !answering() && !ownsVoice() && !collapsed() && menu.open() === null;
  // Follows handleStashShortcut in apps/web/src/components/chat/useComposerStash.ts.
  const runStash = (target: EventTarget | null) => {
    if (answering() || rewinding() || sending() || ownsVoice()) return;
    if (
      target instanceof HTMLElement &&
      !form.contains(target) &&
      (target.isContentEditable || target.matches("input, textarea, select"))
    )
      return;
    if (keys().length > 0) {
      toastManager.add({
        type: "info",
        title: "Secure or remove pending keys before stashing.",
      });
      return;
    }
    if (holdsMessage()) {
      stash.close();
      void dispatch(stashDraft, environment, held().ThreadId);
      return;
    }
    const [only, ...others] = stash.entries();
    if (only !== undefined && others.length === 0 && !stash.open()) {
      stash.restore(only.Id);
      return;
    }
    if (!editor.focused()) expand();
    stash.toggle();
  };
  // Follows composerShortcutCommands in apps/web/src/components/chat/composerShortcuts.ts, and the
  // queue commands in apps/web/src/components/ChatView.tsx.
  const runShortcut = (command: KeybindingCommand, event: KeyboardEvent): boolean => {
    switch (command) {
      case "modelPicker.toggle":
        return openPicker("models");
      case "composer.effort":
        return openPicker("effort");
      case "composer.mode":
        return openPermissions();
      case "composer.workspace":
      case "composer.branch":
        pressStripControl(form.parentElement, command, () => overlays.press(document.body));
        return true;
      case "composer.previousWorktree":
        void dispatch(choosePreviousWorktree, session).then((chosen) => {
          if (chosen === true) editor.focus();
        });
        return true;
      case "composer.increaseEffort":
        return changeEffort(1);
      case "composer.decreaseEffort":
        return changeEffort(-1);
      case "thread.steerQueuedMessage":
        return sendNextQueued();
      case "thread.editQueuedMessage":
        return editLastQueued();
      case "composer.stash":
        runStash(event.target);
        return true;
      default:
        return false;
    }
  };
  onSettled(() =>
    navigation.addComposer({
      owns,
      context: () => ({
        composerEmpty: composerShortcutEmpty({
          editingQueuedMessage: false,
          pendingQuestion: asked() !== null,
          hasNonPromptContent: held().Attachments.length > 0,
          preparingImages: preparing().length > 0,
          pendingDraftWork: keys().length > 0,
          dictating: dictating(),
          prompt: held().Draft,
        }),
        composerRequiresModifier: requiresModifier(),
        modelPickerOpen: pickerTarget() !== null,
        turnRunning: running(),
      }),
      run: runShortcut,
    }),
  );
  // The editor would take these keys before the app's shortcuts see them.
  const onQueueKey = (event: KeyboardEvent): boolean => {
    if (event.isComposing || event.keyCode === 229) return false;
    const command = navigation.command(event);
    if (command !== "thread.steerQueuedMessage" && command !== "thread.editQueuedMessage")
      return false;
    if (event.repeat) return sessionQueueShortcuts().Next !== null;
    return runShortcut(command, event);
  };

  // Follows composerSubmissionIntentForKey in apps/web/src/composer-logic.ts, and submitComposer in
  // apps/web/src/components/chat/ChatComposer.tsx for an empty box.
  const onFollowKey = (event: KeyboardEvent): boolean => {
    if (event.isComposing || event.keyCode === 229 || event.repeat) return false;
    const command = navigation.command(event);
    const follow: ISendFollow =
      command === (isDraft() ? "composer.sendBackground" : "composer.sendAndNewThread")
        ? "background"
        : command === "composer.sendAndNextThread" && !isDraft()
          ? "next"
          : "stay";
    if (follow === "stay") return false;
    const empty = !answering() && !holdsMessage() && keys().length === 0;
    if (follow === "next" && empty && sendNextQueued()) return true;
    send(false, form.closest(SIDE_PANE) === null ? follow : "stay");
    return true;
  };

  /** A null `caret` is one where no menu may open. */
  const moveCaret = (text: string, caret: number | null) => {
    setCursor(caret);
    if (!answering() && caret !== null) menu.search(text, caret);
  };
  const writeDraft = (text: string, start: number, end: number) => {
    typingGuard.typed();
    stash.close();
    dispatch(setDraft, session, text);
    if (dictating())
      void dispatch(editDictation, dictation, held().ThreadId, {
        Text: text,
        Start: start,
        End: end,
      });
  };
  const replaceDraft = (text: string, caret: number) => {
    editor.replace(text, caret);
    moveCaret(text, caret);
    const question = answering();
    if (question === undefined) writeDraft(text, caret, caret);
    else question.setCustomAnswer(text);
  };
  const pick = (item: IMenuItem) => {
    const trigger = menu.open();
    if (trigger === null || item.Blocked) return;
    const next = applyMenuItem(held().Draft, trigger, item.Insert);
    if (item.BuiltIn === "fork") {
      menu.dismiss();
      void dispatch(forkLatest, session, held().Draft, next.Text);
      return;
    }
    replaceDraft(next.Text, next.Cursor);
    if (item.BuiltIn === "model") {
      setPickerTarget({ At: "models" });
      return;
    }
    if (item.BuiltIn === "secret") {
      // The dialog gives focus back with preventScroll, which on iOS leaves the box under the keyboard.
      if (raisesKeyboard()) editor.blur();
      setSecretSpot({ ThreadId: held().ThreadId, Text: next.Text, At: next.Cursor });
      return;
    }
    if (item.BuiltIn === "clear") dispatch(setFreshSession, session, true);
    editor.focus();
  };
  const shownSecretSpot = () => {
    const spot = secretSpot();
    return spot?.ThreadId === held().ThreadId && !answering() ? spot : null;
  };
  const insertSecret = (spot: ISecretSpot, name: string, file: string) => {
    const draft = held().Draft;
    const next = insertReference(
      draft,
      draft === spot.Text ? spot.At : draft.length,
      pastedSecretReference(name, file),
    );
    replaceDraft(next.Text, next.Cursor);
  };

  // Follows offerToStorePastedSecret and saveKeys in apps/web/src/components/chat/ChatComposer.tsx.
  const offers = useSelect(slashOffers, session);
  const [securingIn, setSecuringIn] = createSignal<string | null>(null);
  const storingSecret = useInFlight(storeSecret, () => sessionState());
  const securing = () => securingIn() !== null || storingSecret();
  const savedNames = () => pastedSecretReferenceFiles(text()).map((entry) => entry.name);
  // Typed text can't stand in for the options such a question requires, so a key can't go there.
  const onlyOptionsAnswer = () => {
    const question = asked();
    return (
      question?.multiSelect === true &&
      question.required === true &&
      question.minSelections !== undefined
    );
  };
  /** Holds the keys in a paste back from the draft, and says whether it took the paste. */
  const holdKeys = (plainText: string, selection: { start: number; end: number }): boolean => {
    const paste = detectPastedSecrets(plainText);
    if (paste === null) return false;
    const { secrets, text: rest } = paste;
    const { ThreadId: threadId } = held();
    if (secrets.length === 1 && rest === "" && fillSecretCard(threadId, secrets[0]!.value))
      return true;
    if (!offers().Secret) return false;
    if (sendHeld()) dispatch(cancelHeldSend, session);
    addPendingKeys(onlyOptionsAnswer() ? threadId : owner(), secrets);
    if (onlyOptionsAnswer()) {
      toastManager.add({
        type: "info",
        title:
          "This answer requires a selection. Review the pasted keys in your draft after answering.",
      });
      if (rest === "") return true;
    }
    if (rest !== "" || selection.start !== selection.end) {
      const draft = editor.text();
      replaceDraft(
        draft.slice(0, selection.start) + rest + draft.slice(selection.end),
        selection.start + rest.length,
      );
    }
    return true;
  };
  // On a touch screen this would raise the keyboard over a box the person had left.
  const returnToPrompt = () => {
    if (!raisesKeyboard()) editor.focus();
  };
  const removeKey = (id: number) => {
    changePendingKeys(owner(), (all) => all.filter((key) => key.Id !== id));
    returnToPrompt();
  };
  const pasteKeyAsIs = (id: number) => {
    const key = keys().find((item) => item.Id === id);
    if (key === undefined) return;
    const draft = text();
    const next = draft + leadingBoundary(draft, draft.length) + key.Text;
    replaceDraft(next, next.length);
    removeKey(id);
  };
  const renameKey = (id: number, name: string) =>
    changePendingKeys(owner(), (all) =>
      all.map((key) => (key.Id === id ? { ...key, Name: name } : key)),
    );
  /** Drops whatever holds the key's name before it: a saved key in the draft, or a pending one. */
  const replaceExistingKey = (id: number) => {
    const name = keys().find((key) => key.Id === id)?.Name;
    if (name === undefined) return;
    const draft = text();
    const saved = pastedSecretReferenceFiles(draft).find((entry) => entry.name === name);
    if (saved !== undefined) {
      replaceDraft(draft.slice(0, saved.start) + draft.slice(saved.end), saved.start);
      return;
    }
    const first = keys().find((key) => key.Name === name);
    if (first !== undefined && first.Id !== id)
      changePendingKeys(owner(), (all) => all.filter((key) => key !== first));
  };
  const secureKeys = async () => {
    const from = owner();
    const pending = keys();
    if (securing() || duplicateKeys(pending, savedNames()).size > 0) return;
    setSecuringIn(from);
    const saved = new Map<number, string>();
    try {
      for (const key of pending) {
        const file = await dispatch(storeSecret, session, key.Value);
        if (!form.isConnected || owner() !== from) return;
        if (!pendingKeys(from).includes(key)) continue;
        if (file == null) {
          toastManager.add({ type: "error", title: "Could not secure all keys. Try again." });
          break;
        }
        saved.set(key.Id, file);
      }
      const names = savedNames();
      const ready = pending.filter((key) => saved.has(key.Id) && !names.includes(key.Name));
      if (ready.length === 0) return;
      const draft = text();
      const references = ready.map((key) => pastedSecretReference(key.Name, saved.get(key.Id)!));
      const next = insertReference(draft, draft.length, references.join(" "));
      replaceDraft(next.Text, next.Cursor);
      changePendingKeys(from, (all) => all.filter((key) => !ready.includes(key)));
      returnToPrompt();
    } finally {
      setSecuringIn(null);
      collapseFrame(collapseIfLeft);
    }
  };
  const onMenuKey = (event: KeyboardEvent): boolean => {
    if (!focused() || menu.open() === null || event.isComposing) return false;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        if (menu.items().length === 0) return false;
        menu.move(arrowStep(event.key)!);
        return true;
      case "Enter":
      case "Tab": {
        if (event.shiftKey) return false;
        const item = menu.highlighted();
        if (item === undefined) return false;
        pick(item);
        return true;
      }
      case "Escape":
        menu.dismiss();
        return true;
    }
    return false;
  };
  const [historyPosition, setHistoryPosition] = createSignal<IPromptHistoryPosition | null>(null);
  const [loadingEarlier, setLoadingEarlier] = createSignal(false);
  const dispatch = useDispatch();
  const onHistoryKey = (event: KeyboardEvent): boolean => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
    if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.isComposing)
      return false;
    if (held().Attachments.length > 0) return false;
    const current = held().Draft;
    if (historyPosition() === null && current.length > 0) return false;
    const direction = event.key === "ArrowUp" ? "backward" : "forward";
    if (!editor.caretOnEdge(direction === "backward" ? "start" : "end")) return false;
    if (direction === "forward") setLoadingEarlier(false);
    else if (loadingEarlier()) return true;
    const position = historyPosition();
    const recall = () => {
      const step = stepPromptHistory({
        Direction: direction,
        Entries: sessionPromptHistory(),
        Position: position,
        Current: current,
      });
      if (step === null) return false;
      setHistoryPosition(step.Position);
      replaceDraft(step.Prompt, step.Prompt.length);
      return true;
    };
    if (recall()) return true;
    const earlier = direction === "backward" ? sessionEarlierPrompts() : null;
    if (earlier === null) return false;
    setLoadingEarlier(true);
    void dispatch(loadEarlier, earlier).finally(() => {
      flush();
      if (!loadingEarlier()) return;
      setLoadingEarlier(false);
      if (historyPosition() === position && held().Draft === current && editor.focused()) recall();
    });
    return true;
  };

  const onPaste = (event: ClipboardEvent): boolean => {
    const data = event.clipboardData;
    if (submittingVoice()) return true;
    if (data === null) return false;
    const bypass = event.timeStamp <= pasteAsTextUntil();
    setPasteAsTextUntil(0);
    const plainText = data.getData("text/plain");
    return (
      pasteFiles(data, bypass) ||
      (!bypass && holdKeys(plainText, editor.selection())) ||
      foldPaste(plainText, bypass, editor.selection())
    );
  };
  /**
   * Attaches pasted files and folders, and says whether it took the paste. Follows
   * routeComposerPaste in apps/web/src/components/chat/ChatComposer.tsx.
   */
  const pasteFiles = (data: DataTransfer, bypass: boolean): boolean => {
    const { files: pasted, folders, unreadyImages } = splitTransferredFiles(data);
    const types = Array.from(data.types);
    if (clipboardImageNotReady({ types, files: pasted, folders, unreadyImages })) {
      dispatch(
        addAttachments,
        session,
        [],
        "The pasted image has not finished copying. Paste again in a moment.",
      );
      return true;
    }
    const plainText = data.getData("text/plain");
    const htmlImageContent =
      pasted.length > 0 && plainText.length > 0
        ? clipboardHtmlImageContent(data.getData("text/html"))
        : "none";
    if (
      folders.length > 0 ||
      (pasted.length > 0 &&
        shouldHandleAttachmentPaste({
          files: pasted,
          plainText,
          bypassAutoAttachment: bypass,
          htmlIsOnlyImage: htmlImageContent === "only-image",
        }))
    ) {
      intake.addFolders(folders);
      void intake.addFiles(pasted);
      return true;
    }
    const beside = imagesToAttachBesidePastedText({
      files: pasted,
      plainText,
      bypassAutoAttachment: bypass,
      htmlHasImageAndText: htmlImageContent === "image-and-text",
    });
    if (beside.length > 0) void intake.addFiles(beside);
    return false;
  };
  /** Turns a long paste into an attachment, and says whether it did instead of leaving it inline. */
  const foldPaste = (
    plainText: string,
    bypass: boolean,
    selection: { start: number; end: number },
  ): boolean => {
    if (asked()?.initialAnswer !== undefined || intake.target()?.Place === null) return false;
    const attached = intake.attached();
    const decision = foldPastedText({
      Text: plainText,
      Bypass: bypass,
      DraftLength: editor.text().length,
      Selection: selection,
      AttachedNames: attached.map((file) => file.Name),
      Reserved: attached.length,
      FileLimit: environmentState().FileAttachmentLimit,
    });
    if (decision.Kind === "inline") return false;
    if (decision.Kind === "refuse") {
      toastManager.add({
        type: "error",
        title: decision.Title,
        description: decision.Description,
        data: { hideCopyButton: true },
      });
    } else void intake.addFiles([decision.File], true);
    return true;
  };
  useTypedText((event, typed) => {
    if (!owns() || rewinding() || answerLocked() || submittingVoice()) return;
    event.preventDefault();
    expand();
    const end = editor.text().length;
    if (typed.Data !== undefined && pasteFiles(typed.Data, typed.Bypass)) return;
    if (typed.Text === "") return;
    if (typed.Paste) {
      if (!typed.Bypass && holdKeys(typed.Text, { start: end, end })) return;
      if (foldPaste(typed.Text, typed.Bypass, { start: end, end })) return;
    }
    editor.insertAtEnd(typed.Text, typed.Paste);
  });
  // Follows useThreadContextDrop's caller in apps/web/src/components/chat/ChatComposer.tsx.
  const takesThreads = cleanupRef((element: HTMLFormElement) =>
    onThreadDrop(element, (threads) => {
      if (rewinding() || answerLocked() || submittingVoice()) {
        toastManager.add({
          type: "error",
          title: "Unable to add thread",
          description: "The composer is busy; try again once it is ready.",
        });
        return;
      }
      const { EnvironmentId: environmentId } = environmentState();
      editor.insertAtEnd(droppedThreadsText(environmentId, editor.text(), threads), true);
    }),
  );

  return (
    <>
      <Show when={cloneSendBlock(clone()) !== null && clone()}>
        {(shown) => <ProjectCloneBanner clone={shown()} />}
      </Show>
      <Show when={held().FreshSession && sessionPendingApprovals().length === 0}>
        <FreshSessionBanner onKeep={() => dispatch(setFreshSession, session, false)} />
      </Show>
      <Show when={!answering() && ceiling()}>
        {(shown) => (
          <PolicyCeilingBanner
            denial={shown().Denial}
            fallback={shown().Fallback}
            onSwitch={(mode) => dispatch(setRuntimeMode, session, mode)}
          />
        )}
      </Show>
      <Show when={sendHeld()}>
        <HeldSendBanner
          preparing={preparing().length}
          onCancel={() => {
            dispatch(cancelHeldSend, session);
            editor.focus();
          }}
        />
      </Show>
      <form
        ref={(element) => {
          form = element;
          takesThreads(element);
        }}
        {...THREAD_DROP_TARGET}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !sendHeld() || event.defaultPrevented) return;
          if (event.isComposing) return;
          event.preventDefault();
          dispatch(cancelHeldSend, session);
        }}
        class={`${COMPOSER_SURFACE} data-thread-over:inset-ring data-thread-over:inset-ring-primary/70 data-thread-over:bg-accent/45`}
        data-collapsed={collapsed() ? "" : undefined}
        inert={rewinding()}
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        onFocusIn={(event) => {
          setFocused(true);
          if (event.target === editor.element && !answering()) menu.scan();
          typingGuard.focus();
        }}
        onFocusOut={() => collapseFrame(collapseIfLeft)}
      >
        <Show when={collapsed()}>
          <div class="flex items-center gap-2 pt-2 pr-2 pl-3" ref={guardStopLanding}>
            <button
              type="button"
              class="min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-[14px] data-placeholder:text-muted-foreground"
              data-placeholder={held().Draft.trim() === "" ? "" : undefined}
              aria-label="Expand composer"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={expand}
            >
              {namedText(held().Draft) || placeholder()}
            </button>
            <Show
              when={props.active && !canSend() && !sendHeld()}
              fallback={
                <SendButton
                  running={running()}
                  alternate={alternateHeld()}
                  followUp={followUp()}
                  canSteer={sessionCanSteer()}
                  sending={sending() || resuming()}
                  held={sendHeld()}
                  resumes={resumes()}
                  disabled={!canSend() && !canResume()}
                  blocked={blocked()}
                  compacts={compacts()}
                  shiftAlternate={requiresModifier()}
                  // The collapsed composer hides the compact toggle, so it opens rather than sends.
                  label={compacts() === null ? undefined : "Open composer to compact and send"}
                  class="ml-0"
                  onSend={(alternate) => (compacts() === null ? send(alternate) : expand())}
                />
              }
            >
              <StopButton stopping={stopping()} class="ml-0" onStop={stop} />
            </Show>
          </div>
        </Show>
        <Show when={images().length > 0 || preparing().length > 0}>
          <ul class={`m-0 flex list-none flex-wrap gap-2 px-3 pt-3 pb-0 ${HIDDEN_COLLAPSED}`}>
            <For each={images()}>
              {(file) => (
                <li class="relative size-14 overflow-hidden rounded-xl">
                  <Show
                    when={preview(file.Id)}
                    fallback={
                      <span
                        class="flex size-full items-center justify-center bg-muted outline -outline-offset-1 outline-(--media-ring) [&_svg]:size-5"
                        role="img"
                        aria-label={file.Name}
                      >
                        <FileIcon />
                      </span>
                    }
                  >
                    {(url) => (
                      <img
                        src={url()}
                        alt={file.Name}
                        class="block size-full object-cover outline -outline-offset-1 outline-(--media-ring)"
                      />
                    )}
                  </Show>
                  <UploadStatus
                    status={fileStatus(file.Id)}
                    name={file.Name}
                    tile
                    onRetry={() => dispatch(retryAttachment, session, file.Id)}
                  />
                  <span class="absolute right-1 top-1 flex">
                    <Button
                      variant="media-close"
                      size="icon-xs"
                      aria-label={`Remove ${file.Name}`}
                      data-tip={`Remove ${file.Name}`}
                      onClick={() => dispatch(removeAttachment, session, file.Id)}
                    >
                      <X />
                    </Button>
                  </span>
                </li>
              )}
            </For>
            <For each={preparing()}>
              {(image) => (
                <li class="relative size-14 overflow-hidden rounded-xl bg-muted outline -outline-offset-1 outline-(--media-ring)">
                  <span class="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground">
                    Preparing
                  </span>
                  <span class="absolute right-1 top-1 flex">
                    <Button
                      variant="media-close"
                      size="icon-xs"
                      aria-label={`Remove ${image.Name}`}
                      data-tip={`Remove ${image.Name}`}
                      onClick={() => dispatch(removeAttachment, session, image.Id)}
                    >
                      <X />
                    </Button>
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={otherFiles().length > 0}>
          <ul
            class={`m-0 flex list-none flex-col gap-0.5 pt-2.5 pr-3 pb-0 pl-3.5 [&_svg]:size-3.5 ${HIDDEN_COLLAPSED}`}
          >
            <For each={otherFiles()}>
              {(file) => (
                <li class="flex min-w-0 items-center gap-2 text-[14px]">
                  <FileIcon />
                  <span class="min-w-0 flex-1 truncate">
                    {file.PastedText ? "Pasted text" : file.Name}
                  </span>
                  <span class="flex-none text-[12px] text-secondary-label">
                    {attachmentDetail(file.Name, file.SizeBytes, file.PastedText)}
                  </span>
                  <UploadStatus
                    status={fileStatus(file.Id)}
                    name={file.Name}
                    onRetry={() => dispatch(retryAttachment, session, file.Id)}
                  />
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove ${file.Name}`}
                    data-tip={`Remove ${file.Name}`}
                    onClick={() => dispatch(removeAttachment, session, file.Id)}
                  >
                    <X />
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={held().AttachmentError}>
          <p class={ERROR}>{held().AttachmentError}</p>
        </Show>
        <Show when={focused() && !answering() && menu.open()}>
          {(trigger) => <ComposerCommandMenu menu={menu} trigger={trigger()} onPick={pick} />}
        </Show>
        <Show when={stashShown()}>
          <StashDrawer drawer={stash} />
        </Show>
        <ComposerEditor
          ref={(handle) => {
            editor = handle;
          }}
          class={HIDDEN_COLLAPSED}
          markdown={environmentFormatsMarkdown()}
          isShortcut={(event) => navigation.command(event) !== null}
          draftKey={answering() ? null : held().ThreadId}
          held={sendHeld()}
          placeholder={placeholder()}
          truncatePlaceholder={approvalAsked()}
          value={text()}
          disabled={answerLocked()}
          readOnly={submittingVoice()}
          chips={chips}
          onChange={(value, { start, end }, edited, literal) => {
            moveCaret(value, literal ? null : start);
            if (!edited) return;
            const question = answering();
            if (question === undefined) writeDraft(value, start, end);
            else question.setCustomAnswer(value);
          }}
          onPaste={onPaste}
          onKeyDown={(event) => {
            if (isPasteAsTextShortcut(event, IS_MAC)) setPasteAsTextUntil(event.timeStamp + 1_000);
            if (event.key === "Escape" && sendHeld() && !event.isComposing) {
              dispatch(cancelHeldSend, session);
              return true;
            }
            if ((stashShown() || !stash.open()) && stash.onKey(event)) return true;
            if (onQueueKey(event) || onFollowKey(event)) return true;
            if (!answering() && (onMenuKey(event) || onHistoryKey(event))) return true;
            if (props.onScrollKey !== undefined && !(focused() && menu.open() !== null)) {
              const area = editor.element;
              const { start, end } = editor.selection();
              const scrollKey = composerScrollKey(
                {
                  Key: event.key,
                  Alt: event.altKey,
                  Ctrl: event.ctrlKey,
                  Meta: event.metaKey,
                  Shift: event.shiftKey,
                  Composing: event.isComposing,
                  KeyCode: event.keyCode,
                  DefaultPrevented: event.defaultPrevented,
                },
                {
                  Text: editor.text(),
                  SelectionStart: start,
                  SelectionEnd: end,
                  ScrollTop: area.scrollTop,
                  ScrollHeight: area.scrollHeight,
                  ClientHeight: area.clientHeight,
                },
              );
              if (scrollKey !== null) {
                props.onScrollKey(scrollKey);
                return true;
              }
            }
            const modifier = composerRequiresModifier(environmentSendShortcut(), editor.text());
            if (!enterSends(event, coarsePointer(), modifier, running())) return false;
            send(enterIsAlternate(event, modifier, IS_MAC));
            return true;
          }}
        />
        <Show when={keys().length > 0}>
          <PastedKeyChips
            items={keys()}
            savedNames={savedNames()}
            busy={securing()}
            onRemove={removeKey}
            onPlain={pasteKeyAsIs}
            onRename={renameKey}
            onReplace={replaceExistingKey}
            onLeave={() => collapseFrame(collapseIfLeft)}
          />
        </Show>
        <Show when={held().SendError}>
          <p class={ERROR}>Couldn't send: {held().SendError}</p>
        </Show>
        <Show when={held().StopError}>
          <p class={ERROR}>Couldn't stop: {held().StopError}</p>
        </Show>
        <Show when={held().RewindError}>
          <p class={ERROR}>{held().RewindError}</p>
        </Show>
        <Show when={held().ForkError}>
          <p class={ERROR}>Couldn't fork this response: {held().ForkError}</p>
        </Show>
        <Show when={held().SideChatError}>
          <p class={ERROR}>Couldn't start a side chat: {held().SideChatError}</p>
        </Show>
        <Show when={ownsVoice()}>
          <DictationPreview />
        </Show>
        <div
          class="flex min-h-8 items-center gap-1 px-2 pt-px pb-[7px] in-data-collapsed:pt-0 in-data-collapsed:[&>:not(.model-trigger)]:hidden"
          onPointerDown={keepPromptFocus}
          onMouseDown={keepPromptFocus}
          ref={guardStopLanding}
        >
          <Show when={asked()?.allowCustomAnswer !== false && !(phone() && ownsVoice())}>
            <label
              class={buttonVariants({ variant: "ghost", size: "icon-sm" })}
              data-tip="Attach files"
            >
              <Paperclip class="translate-y-px" />
              <input
                type="file"
                class="hidden"
                aria-label="Attach files"
                multiple
                disabled={files.status().state !== "live" || intake.target()?.Place === null}
                onChange={(event) => {
                  void intake.addFiles(Array.from(event.currentTarget.files ?? []));
                  event.currentTarget.value = "";
                }}
              />
            </label>
            <Show when={!answering() && stash.entries().length > 0}>
              <StashButton
                drawer={stash}
                onToggle={() => {
                  // The drawer takes its keys from the editor; on a phone that would raise the keyboard.
                  if (!phone() && !editor.focused()) editor.focus();
                  stash.toggle();
                }}
              />
            </Show>
            <Show when={keys().length > 0}>
              <Button
                size="xs"
                class="flex-none"
                disabled={securing() || duplicateKeys(keys(), savedNames()).size > 0}
                onClick={() => void secureKeys()}
              >
                {keys().length === 1 ? "Secure key" : `Secure all (${keys().length})`}
              </Button>
            </Show>
          </Show>
          <span class="flex-1" />
          <Show when={!(phone() && ownsVoice())}>
            <ModelPicker target={pickerTarget()} onTarget={setPickerTarget} />
            <Show when={compactTokens()}>{(tokens) => <CompactToggle tokens={tokens()} />}</Show>
            <Show when={!isDraft() && showsPermissions()}>
              <PermissionsChip open={permissionsOpen()} onOpenChange={setPermissionsOpen} />
            </Show>
          </Show>
          <Show when={!answering() && voiceOffered()}>
            <Show
              when={ownsVoice()}
              fallback={
                <MicButton
                  shortcut={navigation.shortcut("composer.dictation")}
                  disabled={voiceElsewhere()}
                  onStart={startDictation}
                />
              }
            >
              <DictationPill dictation={voice()} onRetry={startDictation} />
            </Show>
          </Show>
          <Show when={answering()}>{(question) => <AnswerActions question={question()} />}</Show>
          <Show when={props.active}>
            <StopButton stopping={stopping()} class="ml-[5px]" onStop={stop} />
          </Show>
          <Show when={!answering() && (!props.active || canSend() || dictating() || sendHeld())}>
            <SendButton
              running={running()}
              alternate={alternateHeld()}
              followUp={followUp()}
              canSteer={sessionCanSteer()}
              sending={sending() || resuming()}
              held={sendHeld()}
              resumes={resumes()}
              disabled={
                !canSend() && !canResume() && !(dictating() && voice().Phase !== "preparing")
              }
              blocked={blocked()}
              compacts={compacts()}
              shiftAlternate={requiresModifier()}
              class="ml-[5px]"
              onSend={send}
            />
          </Show>
        </div>
      </form>
      <ComposerContext
        running={running()}
        onPress={keepPromptFocus}
        onLeave={() => collapseFrame(collapseIfLeft)}
        focusPrompt={() => editor.focus()}
        permissions={
          <PermissionsChip context open={permissionsOpen()} onOpenChange={setPermissionsOpen} />
        }
      />
      <Presence when={shownSecretSpot()} keyed>
        {(spot) => (
          <AddSecretDialog
            takenNames={[...savedNames(), ...keys().map((key) => key.Name)]}
            onAdd={(name, file) => insertSecret(spot(), name, file)}
            onClose={() => {
              setSecretSpot(null);
              collapseFrame(collapseIfLeft);
            }}
          />
        )}
      </Presence>
    </>
  );
}
