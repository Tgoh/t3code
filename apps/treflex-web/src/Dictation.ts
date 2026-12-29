import {
  type MicrophoneEntry,
  microphoneOrder,
  type VoiceInputErrorCode,
  type VoiceInputPhase,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";
import type {
  CloudSpeechProvider,
  EnvironmentSpeechStatus,
  PullRequestReviewVerdict,
  ReviewCommentContextRecord,
  SpeechPostProcessingOptions,
  SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { resolveSpeechVocabulary } from "@t3tools/shared/speech";
import {
  type ActionGenerator,
  type Entity,
  type OpenGenerator,
  type SelectorGenerator,
  attempt,
  generateGuid,
  getData,
  isEnded,
  open,
  openResource,
  parallel,
  publishToNearest,
  resource,
  select,
  handOff,
  transientKind,
  named,
  type ResourceDeliveryOf,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import type { IEnvironment } from "./Environment";
import type { IDispatchMode } from "./Infrastructure/commandEffects";
import {
  draftOwner,
  type IDictationDraft,
  type IDictationField,
  type IDictationMessage,
  isPanelField,
  type ITranscript,
  type IVoiceModel,
  voiceModelsEffect,
  voicePrewarmEffect,
  voiceStatusEffect,
} from "./Infrastructure/dictation";
import { clockNowEffect, type IVoiceDestination } from "./Infrastructure/preferences";
import { setPreferences } from "./Preferences";
import { storedClientSettingsEffect } from "./Infrastructure/settings";
import { ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";
import { sharedWords } from "./projectSettings";
import { isLoopbackHostname } from "./remoteOpen";
import { openView } from "./Settings";
import {
  effectiveModel,
  type ISendFollow,
  type IThreadSession,
  questionTarget,
  threadProjectId,
} from "./ThreadSession";
import { askList, followList, loadModels } from "./VoiceModels";

declare module "treflex" {
  interface ResourceRegistry {
    "Voice/Dictation": { type: "dictation" };
  }
  interface MessageRegistry {
    /** A transcript for a thread's draft, which only the environment can reach. */
    "Dictation/Commit": {
      ThreadId: string;
      Field: IDictationField | null;
      Submit: IFieldSubmit | null;
      Spoken: ITranscript;
      Mode: IDispatchMode | null;
      Approvals: string[];
      Follow: ISendFollow;
    };
    /** A recording is in a thread's draft, and a send was waiting for it. */
    "Dictation/Attached": {
      ThreadId: string;
      Mode: IDispatchMode;
      Approvals: string[];
      Follow: ISendFollow;
    };
  }
}

export interface IDictation extends Entity<IDictation> {
  Models: IVoiceModel[] | null;
  /** How the server transcribes, as Voice settings last read it. */
  Status: EnvironmentSpeechStatus | null;
}

export function getDefaultDictation(): Omit<IDictation, "$Id"> {
  return { Models: null, Status: null };
}

/** What a question's answer or a comment needs to be sent, as it was when that was asked for. */
export type IFieldSubmit =
  /** `BlockedIds` are the questions that can't be answered yet. */
  | { Kind: "answer"; BlockedIds: string[] }
  | { Kind: "diffNote"; Record: ReviewCommentContextRecord }
  | { Kind: "fileNote"; Contents: string }
  | { Kind: "issueComment" }
  | { Kind: "pullComment"; After: "close" | "reopen" | null }
  | { Kind: "pullReview"; Verdict: PullRequestReviewVerdict }
  | { Kind: "reply" }
  /** `Id` is the comment's in the review it's added to. */
  | { Kind: "lineComment"; Id: string };

export type IDictationErrorCode = VoiceInputErrorCode | "missing-model";

export interface IRecording {
  /**
   * The thread whose draft the recording goes into, whichever thread is on screen, or `NO_THREAD`.
   * Null while there's no recording.
   */
  ThreadId: string | null;
  /** What it goes into; null is the thread's message box. */
  Field: IDictationField | null;
  StartId: string | null;
  Phase: VoiceInputPhase;
  Error: string | null;
  /** Null for a failure with no short label, which `Error` alone describes. */
  ErrorCode: IDictationErrorCode | null;
  ErrorAction: VoiceInputState["errorAction"];
  StartedAt: number | null;
  /** A send made while recording, run once the transcript is in the draft. */
  SubmitMode: IDispatchMode | null;
  /** The approvals on screen as that send was made, which it declines. */
  SubmitApprovals: string[];
  SubmitFollow: ISendFollow;
  /** The same for a field: it's submitted once the transcript is in it. */
  FieldSubmit: IFieldSubmit | null;
  /** The transcript was refused, so the idle that follows it keeps the error showing. */
  HoldError: boolean;
  /** The recording itself goes into the draft, rather than its transcript. */
  Attaches: boolean;
  /** The held shortcut was let go before the microphone opened, so it stops once it does. */
  Released: boolean;
}

const IDLE: IRecording = {
  ThreadId: null,
  Field: null,
  StartId: null,
  Phase: "idle",
  Error: null,
  ErrorCode: null,
  ErrorAction: null,
  StartedAt: null,
  SubmitMode: null,
  SubmitApprovals: [],
  SubmitFollow: "stay",
  FieldSubmit: null,
  HoldError: false,
  Attaches: false,
  Released: false,
};

// A restore can't reopen a live microphone.
const recordingMark = transientKind("Voice/Recording", IDLE);

export const STALE_DRAFT =
  "The draft changed while voice input was running. The transcript was not added.";
/** A question was answered or a comment closed while its words were on their way. */
export const FIELD_GONE = "This draft is no longer available.";
export const MISSING_MODEL =
  "No transcription model is installed. Download one in Settings → Voice.";

/** Whether the failure kept the recording, which the next press transcribes again. */
export const keptRecording = (held: IRecording) => held.ErrorCode === "transcription-failed";

/** Whether the recording, or its error, belongs to this draft. */
export const recordsInto = (
  held: IRecording,
  threadId: string,
  field: IDictationField | null = null,
) =>
  held.Phase !== "idle" &&
  held.ThreadId !== null &&
  draftOwner(held.ThreadId, held.Field) === draftOwner(threadId, field);

/** Follows voiceInputBlocksSubmission in packages/client-runtime/src/voice-input/controller.ts. */
export const dictationBusy = (phase: VoiceInputPhase) =>
  phase === "preparing" ||
  phase === "recording" ||
  phase === "transcribing" ||
  phase === "post-processing";

export function* openDictation(draft: IDictation): ActionGenerator {
  yield* openResource(draft, "Voice/Dictation", { type: "dictation", action: Dictation });
}

function* fail(
  draft: IDictation,
  threadId: string,
  field: IDictationField | null,
  error: string,
  code: IDictationErrorCode,
  action: VoiceInputState["errorAction"],
): ActionGenerator {
  Object.assign(yield* recordingMark(draft), {
    ...IDLE,
    ThreadId: threadId,
    Field: field,
    Phase: "error",
    Error: error,
    ErrorCode: code,
    ErrorAction: action,
  });
}

/** The saved order of microphones, or undefined where the system's default is all it holds. */
function* microphones(draft: IEnvironment): ActionGenerator<MicrophoneEntry[] | undefined> {
  const settings = draft.Local.ClientSettings ?? (yield* storedClientSettingsEffect());
  const order = microphoneOrder(settings);
  return order.length > 1 ? plain([...order]) : undefined;
}

// Follows getTranscriptionOptions in apps/web/src/speech/voiceInputSession.ts.
function* recordingOptions(draft: IEnvironment, threadId: string, field: IDictationField | null) {
  const settings = draft.Local.ClientSettings ?? (yield* storedClientSettingsEffect());
  const projectId =
    field !== null && isPanelField(field)
      ? field.ProjectId
      : threadProjectId(
          draft.Replica,
          threadId,
          draft.Local.ThreadSessions[threadId]?.NewThreadProjectId,
        );
  const project = projectId === null ? undefined : draft.Replica.Shell.Projects[projectId];
  const cleansUp = draft.Local.Preferences.CleanupGrant !== null;
  const cue = cleansUp ? settings.speechCorrectionWord.trim() : "";
  const { speechCustomWords, speechHints } = resolveSpeechVocabulary({
    personal: settings.speechCustomWords,
    project: sharedWords(draft.Replica.Config ?? null, project),
    hints: [cue, project?.title ?? ""],
  });
  const spokenCue = cue === "" ? {} : { speechCorrectionWord: cue };
  const Options: SpeechTranscriptionOptions = {
    speechLanguage: settings.speechLanguage,
    speechTranslateToEnglish: settings.speechTranslateToEnglish,
    speechCustomWords,
    ...(speechHints.length > 0 ? { speechHints } : {}),
    speechRemoveFillerWords: settings.speechRemoveFillerWords,
    ...spokenCue,
    speechSilenceFiltering: settings.speechSilenceFiltering,
  };
  const Cleanup: SpeechPostProcessingOptions | undefined = cleansUp
    ? {
        speechCustomWords,
        speechPostProcessingPrompt: settings.speechPostProcessingPrompt,
        ...spokenCue,
      }
    : undefined;
  return plain({ Options, Cleanup, Streaming: settings.speechStreaming });
}

// Follows acceptsAudio in apps/web/src/components/chat/ChatComposer.tsx.
/** Whether the draft can go to its model with a recording attached. */
export function* takesRecording(draft: IThreadSession): SelectorGenerator<boolean> {
  if (draft.SeveralModels !== undefined || (yield* questionTarget(draft)) !== null) return false;
  const model = yield* effectiveModel(draft);
  const providers = (yield* getData(draft, "Replica"))?.Config?.providers ?? [];
  const provider = providers.find((held) => held.instanceId === model?.instanceId);
  return (
    provider?.models.some((held) => held.slug === model?.model && held.supportsAudioInput) === true
  );
}

// Follows start in apps/web/src/speech/useEnvironmentSpeechInput.ts: the destination's status is
// read fresh first, and a missing model points to Voice settings instead of recording.
export const startDictation = action(function* startDictation(
  draft: IEnvironment,
  threadId: string,
  text: IDictationDraft,
  field: IDictationField | null = null,
) {
  const state = yield* recordingMark(draft.Local.Dictation);
  if (state.Phase !== "idle" && state.Phase !== "error") return;
  const session = draft.Local.ThreadSessions[threadId];
  const takes = field === null && session !== undefined && (yield* select(takesRecording, session));
  const retries = recordsInto(state, threadId, field) && keptRecording(state);
  if (takes && draft.Local.Preferences.RawAudio === true && !retries) {
    Object.assign(state, { ...IDLE, ThreadId: threadId, Phase: "preparing", Attaches: true });
    yield* resource(draft.Local.Dictation, "Voice/Dictation").record({
      ThreadId: threadId,
      Draft: text,
      Microphones: yield* microphones(draft),
    });
    return;
  }
  const first = yield* select(startsUnasked, draft);
  if (first) yield* setPreferences(draft, { VoiceDestination: "server" });
  const destination = first ? "server" : draft.Local.Preferences.VoiceDestination;
  if (destination === null) {
    yield* openView(draft, { Kind: "settings", Page: "voice" });
    return;
  }
  if (destination === "off") return;
  if (takes && draft.Local.Preferences.RawAudio === null) {
    yield* setPreferences(draft, { RawAudio: false });
    yield* toast({
      Kind: "info",
      Title: "This model accepts audio. You can turn on raw audio in Voice settings.",
      Setting: { Label: "Voice settings", Page: "voice", SettingId: "voiceRawAudio" },
      Milliseconds: 8_000,
    });
  }
  const startId = yield* generateGuid();
  Object.assign(state, {
    ...IDLE,
    ThreadId: threadId,
    Field: field,
    StartId: startId,
    Phase: "preparing",
  });
  if (destination !== "server") {
    const options = yield* recordingOptions(draft, threadId, field);
    yield* resource(draft.Local.Dictation, "Voice/Dictation").start({
      ThreadId: threadId,
      Field: field ?? undefined,
      Draft: text,
      Microphones: yield* microphones(draft),
      Cloud: plain(destination),
      ...options,
    });
    return;
  }
  const asked = yield* askList(draft.Local.Dictation);
  const [read, list] = yield* open(
    parallel(
      attempt(voiceStatusEffect(), ServerError),
      attempt(voiceModelsEffect({ Benchmarks: false }), ServerError),
    ),
  );
  const dictation = draft.Local.Dictation;
  const [unread, status] = read;
  if (unread) {
    if (!(yield* stillPreparing(dictation, startId))) return;
    Object.assign(yield* recordingMark(dictation), IDLE);
    yield* toastFailure("Could not start voice input", unread);
    return;
  }
  let models: IVoiceModel[] | null = null;
  const [unlisted, listed] = list;
  if (!unlisted) {
    yield* followList(dictation, asked, listed);
    models = dictation.Models;
  }
  if (!(yield* stillPreparing(dictation, startId))) return;
  if (!status.supported) {
    Object.assign(yield* recordingMark(dictation), IDLE);
    yield* toast({
      Kind: "error",
      Title: "Voice input is not available",
      Description: status.reason,
      Setting: { Label: "Voice settings", Page: "voice", SettingId: "voiceDestination" },
    });
    return;
  }
  const missing =
    models === null ? status.state === "missing-model" : !models.some((model) => model.active);
  if (missing) {
    yield* fail(dictation, threadId, field, MISSING_MODEL, "missing-model", "settings");
    return;
  }
  const options = yield* recordingOptions(draft, threadId, field);
  yield* resource(dictation, "Voice/Dictation").start({
    ThreadId: threadId,
    Field: field ?? undefined,
    Draft: text,
    Microphones: yield* microphones(draft),
    ...options,
  });
});

// Follows prewarm in apps/web/src/speech/useEnvironmentSpeechInput.ts.
export const prewarmDictation = action(
  function* prewarmDictation(draft: IEnvironment): OpenGenerator {
    if (draft.Local.Preferences.VoiceDestination !== "server") return;
    if ((yield* recordingMark(draft.Local.Dictation)).Phase !== "idle") return;
    yield* open(voicePrewarmEffect());
  },
  { whileRunning: "ignore" },
);

function* stillPreparing(draft: IDictation, startId: string): ActionGenerator<boolean> {
  const state = yield* recordingMark(draft);
  return state.Phase === "preparing" && state.StartId === startId;
}

/**
 * The composer stays editable while recording, as stock's `allowDraftEdits` composer does, so
 * the transcript lands relative to the draft as it is when the recording ends.
 */
export const editDictation = action(function* editDictation(
  draft: IDictation,
  threadId: string,
  text: IDictationDraft,
  field: IDictationField | null = null,
): ActionGenerator {
  const state = yield* recordingMark(draft);
  if (!recordsInto(state, threadId, field) || !dictationBusy(state.Phase)) return;
  yield* resource(draft, "Voice/Dictation").edit(threadId, text, field ?? undefined);
});

export const stopDictation = action(function* stopDictation(draft: IDictation): ActionGenerator {
  if ((yield* recordingMark(draft)).Phase === "recording")
    yield* resource(draft, "Voice/Dictation").stop();
});

/** Ends the recording a held shortcut began, once the key is let go. */
export const releaseDictation = action(function* releaseDictation(
  draft: IDictation,
): ActionGenerator {
  const state = yield* recordingMark(draft);
  if (state.Phase === "preparing") state.Released = true;
  else if (state.Phase === "recording") yield* resource(draft, "Voice/Dictation").stop();
});

export const cancelDictation = action(function* cancelDictation(
  draft: IDictation,
): ActionGenerator {
  const state = yield* recordingMark(draft);
  if (state.Phase === "idle") return;
  Object.assign(state, IDLE);
  yield* resource(draft, "Voice/Dictation").cancel();
});

/** Follows submitAfterDictation in apps/web/src/speech/useEnvironmentSpeechInput.ts. */
export const sendAfterDictation = action(function* sendAfterDictation(
  draft: IDictation,
  threadId: string,
  mode: IDispatchMode,
  approvals: string[] = [],
  follow: ISendFollow = "stay",
): ActionGenerator {
  const state = yield* recordingMark(draft);
  if (!submittable(state, threadId, null) || state.SubmitMode !== null) return;
  state.SubmitMode = mode;
  state.SubmitApprovals = approvals;
  state.SubmitFollow = follow;
  if (state.Phase === "recording") yield* resource(draft, "Voice/Dictation").stop();
});

const submittable = (state: IRecording, threadId: string, field: IDictationField | null) =>
  recordsInto(state, threadId, field) && dictationBusy(state.Phase) && state.Phase !== "preparing";

/** Submits a question's answer or a comment once what's being said is in it. */
export const submitAfterDictation = action(function* submitAfterDictation(
  draft: IDictation,
  threadId: string,
  field: IDictationField,
  submit: IFieldSubmit,
): ActionGenerator {
  const state = yield* recordingMark(draft);
  if (!submittable(state, threadId, field) || state.FieldSubmit !== null) return;
  state.FieldSubmit = submit;
  if (state.Phase === "recording") yield* resource(draft, "Voice/Dictation").stop();
});

/**
 * A recording made for one destination never goes to another: changing it drops the recording at
 * once, a failed one kept for a retry included, as stock's revoked grant does.
 */
export const setVoiceDestination = action(function* setVoiceDestination(
  draft: IEnvironment,
  destination: IVoiceDestination,
): ActionGenerator {
  const changed = draft.Local.Preferences.VoiceDestination !== destination;
  yield* setPreferences(draft, { VoiceDestination: destination });
  if (changed && !(yield* recordingMark(draft.Local.Dictation)).Attaches)
    yield* cancelDictation(draft.Local.Dictation);
  if (destination === "server") yield* handOff(loadModels(draft.Local.Dictation));
});

/** Lets recordings go to a cloud service from now on. Only the person's own pick calls this. */
export const pickCloudVoice = action(function* pickCloudVoice(
  draft: IEnvironment,
  provider: CloudSpeechProvider,
  model: string | null,
): ActionGenerator {
  const Grant = yield* generateGuid();
  yield* setVoiceDestination(draft, { Provider: provider, Model: model, Grant });
});

// Follows useVoiceTranscriptionDestination in apps/web/src/speech/useEnvironmentSpeechInput.ts.
/**
 * Whether the first mic press picks the server and records: only where no destination is picked and
 * this browser is on the server's own machine, so that the audio never leaves it.
 */
export function* startsUnasked(draft: IEnvironment): SelectorGenerator<boolean> {
  return (
    draft.Local.Preferences.VoiceDestination === null &&
    isLoopbackHostname(draft.Hostname) &&
    (yield* transcribes(draft))
  );
}

/** Whether the server can transcribe as the destination asks; with none picked, by itself. */
export function* transcribes(draft: IEnvironment): SelectorGenerator<boolean> {
  const { VoiceDestination } = draft.Local.Preferences;
  const can = draft.Replica.Config?.environment.capabilities;
  if (VoiceDestination === "off") return false;
  return VoiceDestination === null || VoiceDestination === "server"
    ? can?.voiceTranscription === true
    : can?.cloudVoiceTranscription === true;
}

/** A recording already under way is still attached, as in stock; one still starting is dropped. */
export const setRawAudio = action(function* setRawAudio(
  draft: IEnvironment,
  on: boolean,
): ActionGenerator {
  yield* setPreferences(draft, { RawAudio: on });
  const state = yield* recordingMark(draft.Local.Dictation);
  if (!on && state.Attaches && state.Phase === "preparing")
    yield* cancelDictation(draft.Local.Dictation);
});

/** Turning cleanup off stops a transcript that hasn't been sent for it yet, as in stock. */
export const setCleanup = action(function* setCleanup(
  draft: IEnvironment,
  on: boolean,
): ActionGenerator {
  yield* setPreferences(draft, { CleanupGrant: on ? yield* generateGuid() : null });
  if (!on) yield* resource(draft.Local.Dictation, "Voice/Dictation").forbidCleanup();
});

export const skipCleanup = action(function* skipCleanup(draft: IDictation): ActionGenerator {
  if ((yield* recordingMark(draft)).Phase === "post-processing")
    yield* resource(draft, "Voice/Dictation").skipCleanup();
});

/** A deleted thread's recording has nowhere to go. */
export function* dropDictation(draft: IDictation, threadId: string): ActionGenerator {
  if ((yield* recordingMark(draft)).ThreadId === threadId) yield* cancelDictation(draft);
}

/** The controller emits idle after a commit; until then, the refusal's error has to outlast it. */
export const refuseTranscript = action(function* refuseTranscript(
  draft: IDictation,
  threadId: string,
  field: IDictationField | null = null,
): ActionGenerator {
  const state = yield* recordingMark(draft);
  const { Phase } = state;
  if (Phase === "preparing" || Phase === "recording") return;
  if (field === null) yield* fail(draft, threadId, null, STALE_DRAFT, "draft-changed", "retry");
  else yield* fail(draft, threadId, field, FIELD_GONE, "draft-unavailable", null);
  state.HoldError = Phase !== "idle" && Phase !== "error";
});

export function* recording(draft: IDictation): SelectorGenerator<IRecording> {
  return yield* recordingMark(draft);
}

export const Dictation = action(function* Dictation(
  draft: IDictation,
  message: ResourceDeliveryOf<"Voice/Dictation">,
) {
  if (isEnded(message)) {
    Object.assign(yield* recordingMark(draft), IDLE);
    return;
  }
  yield* apply(draft, message);
});

named("Voice", { Dictation });

const plain = <T>(held: T): T => JSON.parse(JSON.stringify(held)) as T;

function* apply(draft: IDictation, message: IDictationMessage): ActionGenerator {
  const state = yield* recordingMark(draft);
  if (message.Kind === "commit") {
    const mode = state.SubmitMode;
    const submit = plain(state.FieldSubmit);
    state.SubmitMode = null;
    state.FieldSubmit = null;
    yield* publishToNearest(draft, "Dictation/Commit", {
      ThreadId: message.ThreadId,
      Field: message.Field ?? null,
      Submit: submit,
      Spoken: message.Spoken,
      Mode: mode,
      Approvals: [...state.SubmitApprovals],
      Follow: state.SubmitFollow,
    });
    return;
  }
  if (message.Kind === "uncleaned") {
    const added = "The original transcript was added.";
    yield* toast({
      Kind: "warning",
      Title: "Transcript cleanup failed",
      Description: message.Reason === null ? added : `${message.Reason} ${added}`,
    });
    return;
  }
  if (message.Kind === "attached") {
    const mode = state.SubmitMode;
    if (mode === null) return;
    state.SubmitMode = null;
    yield* publishToNearest(draft, "Dictation/Attached", {
      ThreadId: message.ThreadId,
      Mode: mode,
      Approvals: [...state.SubmitApprovals],
      Follow: state.SubmitFollow,
    });
    return;
  }
  if (message.Phase === "idle" && state.HoldError) {
    state.HoldError = false;
    return;
  }
  // A cancel resets this state itself, so an idle arriving while preparing is a dismissed run's.
  if (message.Phase === "idle" && state.Phase === "preparing") return;
  const startedAt =
    message.Phase !== "recording" ? null : (state.StartedAt ?? (yield* clockNowEffect()));
  if (message.Phase === "idle") state.Field = null;
  if (message.Phase === "idle" || message.Phase === "error") state.FieldSubmit = null;
  Object.assign(state, {
    ThreadId: message.Phase === "idle" ? null : (message.ThreadId ?? state.ThreadId),
    Phase: message.Phase,
    Error: message.Error,
    ErrorCode: message.ErrorCode ?? null,
    ErrorAction: message.ErrorAction,
    StartedAt: startedAt,
    Attaches: message.Phase !== "idle" && state.Attaches,
    SubmitMode: message.Phase === "idle" || message.Phase === "error" ? null : state.SubmitMode,
  });
  if (message.Phase === "preparing" || !state.Released) return;
  state.Released = false;
  if (message.Phase === "recording") yield* handOff(stopDictation(draft));
}

export default createProvider<IDictation>("Dictation");
