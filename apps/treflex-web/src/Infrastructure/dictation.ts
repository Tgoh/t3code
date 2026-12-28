import {
  type MicrophoneEntry,
  openSpeechStream,
  throwIfVoiceTranscriptionAborted,
  VoiceInputController,
  voiceInputBlocksSubmission,
  type VoiceDraftSnapshot,
  type VoiceInputFailure,
  type VoiceInputPhase,
  type VoiceInputState,
  type VoiceRecorder,
  VoiceTranscriptionError,
  type VoiceTranscriber,
  type VoiceTranscriptionOptions,
  type PreparedVoiceTranscription,
  type VoiceStreamingSession,
  recordingFile,
} from "@t3tools/client-runtime/voice-input";
import {
  EnvironmentSpeechModels,
  EnvironmentSpeechStatus,
  SPEECH_STREAM_PATH,
  type SpeechAcceleration,
  type SpeechModelUnloadTimeout,
  type SpeechPostProcessingOptions,
  type SpeechStreamText,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import {
  cloudSpeechLanguages,
  effectiveSpeechLanguage,
  encodeSpeechPcmRequest,
  encodeSpeechWav,
} from "@t3tools/shared/speech";
import * as Schema from "effect/Schema";
import { defineEffect, type Effect, implementation, type ResourceImplementation } from "treflex";

import { ATTACH_RECORDING_EVENT, type IAttachRecording } from "../composerFocus";
import { requireCloudKey, transcribeInCloud } from "./cloudVoice";
import { chooseMicrophone, requestMicrophone } from "./microphones";
import type { ICloudDestination } from "./preferences";
import { isServerError, serverFetch } from "./serverError";
import { voiceJson, voicePost, voiceRequest } from "./voiceHttp";
import { type Wire, wireCodec } from "./wire";
import workletUrl from "./speech/pcmWorklet.ts?worker&url";

export interface IDictationDraft {
  Text: string;
  Start: number;
  End: number;
}

/** What was said, for a draft that may have changed since `Captured` was read. */
export interface ITranscript {
  Transcript: string;
  Captured: IDictationDraft;
  Locale: string;
}

/** A text field in a thread. */
export type IThreadField =
  | { Kind: "answer"; RequestId: string; QuestionId: string }
  | { Kind: "diffNote" | "fileNote"; NoteId: string };

/** A comment box on an issue or a pull request, which needn't be in a thread. */
export interface IPanelField {
  Kind: "issueComment" | "pullComment" | "pullReview" | "reply" | "lineComment";
  PanelId: string;
  /** Which conversation a reply is in, or the lines a comment is on; empty for the others. */
  Part: string;
  ProjectId: string;
  /** Names the issue or pull request while its box is off screen. */
  Title: string;
}

/** What a transcript goes into, when it isn't the message box. */
export type IDictationField = IThreadField | IPanelField;

export const isPanelField = (field: IDictationField): field is IPanelField => "PanelId" in field;

/** Stands in for the thread of an `IPanelField`; null would say nothing is recording. */
export const NO_THREAD = "";

/** Names a draft that can be dictated into; without a `field` it's the thread's message. */
export function draftOwner(threadId: string, field?: IDictationField | null): string {
  if (field == null) return threadId;
  if (isPanelField(field)) return JSON.stringify([field.Kind, field.PanelId, field.Part]);
  const name = field.Kind === "answer" ? [field.RequestId, field.QuestionId] : [field.NoteId];
  return JSON.stringify([threadId, field.Kind, ...name]);
}

export interface IDictationRequest {
  ThreadId: string;
  Field?: IDictationField | undefined;
  Draft: IDictationDraft;
  Options: SpeechTranscriptionOptions;
  Streaming: boolean;
  /** The service the server sends the recording to; without one, the server transcribes it. */
  Cloud?: ICloudDestination | undefined;
  /** Microphones in order of preference; without any, the system's default records. */
  Microphones?: readonly MicrophoneEntry[] | undefined;
  /** Has a model clean up the transcript, which sends it and the text around the caret there. */
  Cleanup?: SpeechPostProcessingOptions | undefined;
}

/** A recording that is attached to the draft rather than transcribed. */
export type IRecordingRequest = Pick<
  IDictationRequest,
  "ThreadId" | "Field" | "Draft" | "Microphones"
>;

export type IDictationMessage =
  | {
      Kind: "state";
      ThreadId: string | null;
      Phase: VoiceInputPhase;
      Error: string | null;
      ErrorCode?: VoiceInputState["errorCode"];
      ErrorAction: VoiceInputState["errorAction"];
    }
  | {
      Kind: "commit";
      ThreadId: string;
      Field?: IDictationField | undefined;
      Spoken: ITranscript;
    }
  /** The recording is in the draft's attachments. */
  | { Kind: "attached"; ThreadId: string }
  /** Cleanup failed, so the transcript goes in as it was heard. */
  | { Kind: "uncleaned"; Reason: string | null };

/** What the recording composer reads many times a second, kept out of state. */
export interface IDictationLive {
  level(): number;
  preview(): SpeechStreamText | null;
  subscribe(listener: () => void): () => void;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    dictation: {
      params: {};
      message: IDictationMessage;
      methods: {
        start(request: IDictationRequest): void;
        record(request: IRecordingRequest): void;
        /** The recorded draft as edited while recording. */
        edit(threadId: string, draft: IDictationDraft, field?: IDictationField): void;
        stop(): void;
        cancel(): void;
        /** Puts the transcript in as it was heard, without waiting for its cleanup. */
        skipCleanup(): void;
        /** Keeps a transcript that isn't being cleaned up yet from being sent for it. */
        forbidCleanup(): void;
      };
      value: IDictationLive;
    };
  }
}

interface IVoiceStatusEffect extends Effect {
  $Type: "voiceStatus";
}

export const voiceStatusEffect = defineEffect<IVoiceStatusEffect, EnvironmentSpeechStatus>(
  "voiceStatus",
);

const decodeStatus = Schema.decodeUnknownSync(Schema.toCodecJson(EnvironmentSpeechStatus));
const encodeStatus = Schema.encodeSync(wireCodec(EnvironmentSpeechStatus));
const decodeModels = Schema.decodeUnknownSync(Schema.toCodecJson(EnvironmentSpeechModels));
const encodeModels = Schema.encodeSync(wireCodec(EnvironmentSpeechModels));

const voiceStatus = async (init: RequestInit) =>
  decodeStatus(await voiceJson<unknown>("/api/voice/status", init));

export const voiceStatusImpl = implementation(
  voiceStatusEffect,
  async (_effect, action) =>
    encodeStatus(await voiceStatus({ signal: action?.signal ?? null })) as EnvironmentSpeechStatus,
);

export type IVoiceEngineCommand =
  | { Command: "acceleration"; Value: SpeechAcceleration }
  | { Command: "unloadTimeout"; Value: SpeechModelUnloadTimeout }
  | { Command: "unload" };

interface IVoiceEngineEffect extends Effect {
  $Type: "voiceEngine";
  Do: IVoiceEngineCommand;
}

/** Changes how the server runs its transcription model. Answers with the status after it. */
export const voiceEngineEffect = defineEffect<IVoiceEngineEffect, EnvironmentSpeechStatus>(
  "voiceEngine",
);

async function runEngineCommand(command: IVoiceEngineCommand) {
  switch (command.Command) {
    case "acceleration":
      return decodeStatus(
        await voiceJson("/api/voice/acceleration", voicePost({ acceleration: command.Value })),
      );
    case "unloadTimeout":
      return decodeStatus(
        await voiceJson("/api/voice/model-unload-timeout", voicePost({ timeout: command.Value })),
      );
    case "unload":
      await voiceRequest("/api/voice/models/unload", { method: "POST" });
      return voiceStatus({});
  }
}

export const voiceEngineImpl = implementation(
  voiceEngineEffect,
  async ({ Do }) => encodeStatus(await runEngineCommand(Do)) as EnvironmentSpeechStatus,
);

interface IVoicePrewarmEffect extends Effect {
  $Type: "voicePrewarm";
}

export const voicePrewarmEffect = defineEffect<IVoicePrewarmEffect, void>("voicePrewarm");

const PREWARM_INTERVAL_MS = 2 * 60_000;

/**
 * Follows prewarmEnvironmentSpeech in packages/client-runtime/src/voice-input/environment.ts:
 * loads the model at most once per interval, and tries again sooner after a load that failed.
 */
export function voicePrewarmer(
  fetchFrom: (path: string, init?: RequestInit) => Promise<Response>,
  now: () => number,
) {
  let startedAt: number | null = null;
  const prepare = async () => {
    const response = await fetchFrom("/api/voice/status", { redirect: "error" });
    if (!response.ok) return false;
    const status = decodeStatus(await response.json());
    // An exclusive preparation would reject a recording started while the model loads.
    if (!status.supported || status.supportsConcurrentPreparation !== true) return true;
    if (status.modelUnloadTimeout === "immediately" || status.state === "missing-model")
      return false;
    const prepared = await fetchFrom("/api/voice/models/prepare", {
      method: "POST",
      redirect: "error",
    });
    return prepared.ok;
  };
  return async () => {
    const attempt = now();
    if (startedAt !== null && attempt - startedAt < PREWARM_INTERVAL_MS) return;
    startedAt = attempt;
    const settled = await prepare().catch(() => false);
    if (!settled && startedAt === attempt) startedAt = null;
  };
}

export const voicePrewarmImpl = implementation(
  voicePrewarmEffect,
  voicePrewarmer(serverFetch, () => performance.now()),
);

export type IVoiceModel = Wire<EnvironmentSpeechModels["models"][number]>;

interface IVoiceModelsEffect extends Effect {
  $Type: "voiceModels";
  /** Asks for each model's reference scores too, which only this request answers with. */
  Benchmarks: boolean;
}

/** The server's model catalog, for Voice settings. */
export const voiceModelsEffect = defineEffect<IVoiceModelsEffect, IVoiceModel[]>("voiceModels");

export const voiceModelsImpl = implementation(voiceModelsEffect, async ({ Benchmarks }, action) =>
  modelList(
    await voiceJson(`/api/voice/models${Benchmarks ? "?benchmarks=1" : ""}`, {
      signal: action?.signal ?? null,
    }),
  ),
);

interface IVoiceModelLinkEffect extends Effect {
  $Type: "voiceModelLink";
  Path: string;
}

/** Uses the model files at a path on the server's disk where they are. Answers with the catalog. */
export const voiceModelLinkEffect = defineEffect<IVoiceModelLinkEffect, IVoiceModel[]>(
  "voiceModelLink",
);

export const voiceModelLinkImpl = implementation(voiceModelLinkEffect, async ({ Path }) =>
  modelList(await voiceJson("/api/voice/models/link", voicePost({ path: Path }))),
);

interface IVoiceModelCommandEffect extends Effect {
  $Type: "voiceModelCommand";
  Command: "download" | "select" | "cancel" | "remove";
  ModelId: string;
}

export interface IVoiceModelCommandResult {
  Models: IVoiceModel[];
  /** A download someone cancelled before it finished; older servers never say so. */
  Cancelled: boolean;
}

/** Answers with the catalog after the command. A download answers once it has finished. */
export const voiceModelCommandEffect = defineEffect<
  IVoiceModelCommandEffect,
  IVoiceModelCommandResult
>("voiceModelCommand");

export const voiceModelCommandImpl = implementation(voiceModelCommandEffect, async (effect) => {
  const body = await voiceJson<unknown>(
    `/api/voice/models/${effect.Command}`,
    voicePost({ modelId: effect.ModelId }),
  );
  return {
    Models: modelList(body),
    Cancelled: (body as { cancelled?: unknown } | null)?.cancelled === true,
  };
});

const modelList = (catalog: unknown) =>
  (encodeModels(decodeModels(catalog)) as { models: IVoiceModel[] }).models;

export interface IDictationHooks {
  request(): IDictationRequest | null;
  microphones(): readonly MicrophoneEntry[] | undefined;
  onLevel(level: number): void;
  onText(text: SpeechStreamText): void;
  onError(failure: VoiceInputFailure): void;
}

export interface IDictationPlatform {
  recorder: VoiceRecorder;
  transcriber: VoiceTranscriber;
  cancelRecording(): void;
  deleteRecording(uri: string): void;
  /** Adds what was recorded to the thread's draft. */
  attachRecording(threadId: string, uri: string, signal: AbortSignal): Promise<void>;
  cleanUp(
    transcript: string,
    draft: IDictationDraft,
    options: SpeechPostProcessingOptions,
    signal: AbortSignal,
  ): Promise<string>;
}

const CLEANUP_CONTEXT = 1_024;

// Follows cleanupContext in apps/web/src/speech/voiceInputSession.ts.
/** The draft near its caret or selection, which is all of it that a cleanup sends. */
function nearCaret({ text, selection }: VoiceDraftSnapshot): IDictationDraft {
  const start = Math.max(0, Math.min(selection.start, text.length));
  const end = Math.max(start, Math.min(selection.end, text.length));
  const before = text.slice(Math.max(0, start - CLEANUP_CONTEXT), start);
  const selected = text.slice(start, Math.min(end, start + CLEANUP_CONTEXT));
  return {
    Text: before + selected + text.slice(end, end + CLEANUP_CONTEXT),
    Start: before.length,
    End: before.length + selected.length,
  };
}

/**
 * One microphone for the whole client. The recording belongs to the draft that started it,
 * so it keeps going when another thread is selected and its transcript lands in that draft.
 */
export function createDictation(
  makePlatform: (hooks: IDictationHooks) => IDictationPlatform,
  emit: (message: IDictationMessage) => void,
) {
  let request: IDictationRequest | IRecordingRequest | null = null;
  const owns = (threadId: string, field: IDictationField | undefined) =>
    request !== null && draftOwner(request.ThreadId, request.Field) === draftOwner(threadId, field);
  const transcribed = () => (request !== null && "Options" in request ? request : null);
  let level = 0;
  let preview: SpeechStreamText | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();
  const publish = (next: { level?: number; preview?: SpeechStreamText | null }) => {
    if (next.level !== undefined) level = next.level;
    if (next.preview !== undefined) preview = next.preview;
    for (const listener of listeners) listener();
  };
  let controller!: VoiceInputController;
  let captured: IDictationDraft | null = null;
  let prepared: PreparedVoiceTranscription | null = null;
  const platform = makePlatform({
    request: transcribed,
    microphones: () => request?.Microphones,
    onLevel: (next) => publish({ level: next }),
    onText: (text) => {
      if (!disposed) publish({ preview: text });
    },
    onError: (failure) => {
      if (!disposed) void controller.interruptRecording(failure);
    },
  });
  controller = new VoiceInputController({
    retryFailedRecording: true,
    recorder: platform.recorder,
    getTranscriber: () => ({
      prepare: async (options) => (prepared = await platform.transcriber.prepare(options)),
    }),
    getRecordingHandler: () => {
      if (request === null || transcribed() !== null) return null;
      const { ThreadId } = request;
      return async (uri, { signal }) => {
        await platform.attachRecording(ThreadId, uri, signal);
        if (!disposed && !signal.aborted) emit({ Kind: "attached", ThreadId });
      };
    },
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => undefined,
    releaseRecording: async () => platform.cancelRecording(),
    deleteRecording: platform.deleteRecording,
    postProcess: (transcript, { signal, draft }) => {
      const cleanup = transcribed()?.Cleanup;
      return cleanup === undefined
        ? null
        : platform.cleanUp(transcript, nearCaret(draft), cleanup, signal);
    },
    onPostProcessingError: (error) => {
      if (!disposed)
        emit({ Kind: "uncleaned", Reason: isServerError(error) ? error.message : null });
    },
    // The composer stays editable while recording and reports each edit, so this is the live draft.
    readDraft: () => {
      if (request === null) return null;
      const { ThreadId, Field, Draft } = request;
      // The controller's own captured draft is private: it's the last one read before it records.
      if (!["recording", "transcribing", "post-processing"].includes(controller.currentState.phase))
        captured = Draft;
      return {
        ownerKey: draftOwner(ThreadId, Field),
        text: Draft.Text,
        selection: { start: Draft.Start, end: Draft.End },
      };
    },
    commitDraft: (_text, _selection, rebase) => {
      if (request === null || captured === null || prepared === null) return;
      const { ThreadId, Field } = request;
      const empty = {
        ownerKey: draftOwner(ThreadId, Field),
        text: "",
        selection: { start: 0, end: 0 },
      };
      // Put in an empty draft, the text is the transcript alone.
      const alone = rebase?.(empty);
      if (alone?.kind !== "commit") return;
      emit({
        Kind: "commit",
        ThreadId,
        Field,
        Spoken: { Transcript: alone.text, Captured: captured, Locale: prepared.locale },
      });
    },
    onStateChange: (state) => {
      if (disposed) return;
      if (state.phase !== "recording" && state.phase !== "transcribing")
        publish({ level: 0, preview: null });
      emit({
        Kind: "state",
        ThreadId: state.phase === "idle" ? null : (request?.ThreadId ?? null),
        Phase: state.phase,
        Error: state.error,
        ErrorCode: state.errorCode,
        ErrorAction: state.errorAction,
      });
    },
  });
  return {
    live: {
      level: () => level,
      preview: () => preview,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } satisfies IDictationLive,
    start(next: IDictationRequest | IRecordingRequest): Promise<void> {
      if (disposed) return Promise.resolve();
      const state = controller.currentState;
      if (voiceInputBlocksSubmission(state) && !owns(next.ThreadId, next.Field))
        return Promise.resolve();
      request = next;
      publish({ level: 0, preview: null });
      return controller.start();
    },
    edit(threadId: string, draft: IDictationDraft, field?: IDictationField) {
      if (request !== null && owns(threadId, field)) request = { ...request, Draft: draft };
    },
    stop: () => controller.stop(),
    cancel: () => controller.cancel(),
    skipCleanup: () => controller.skipPostProcessing(),
    forbidCleanup() {
      if (request !== null && "Cleanup" in request) request = { ...request, Cleanup: undefined };
    },
    dispose() {
      controller.dispose();
      disposed = true;
      listeners.clear();
    },
  };
}

const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);

// iOS can leave a context created outside a tap suspended; a capture that never starts says so.
async function resumeContext(context: AudioContext) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      context.resume(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("The microphone didn't start. Tap the mic again.")),
          5_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeRecording(
  uri: string,
  { Options: options, Cloud }: IDictationRequest,
  { signal }: VoiceTranscriptionOptions,
) {
  try {
    const pcm = new Uint8Array(await (await fetch(uri, { signal })).arrayBuffer());
    if (Cloud !== undefined) {
      const text = await transcribeInCloud(Cloud, pcm, options, signal);
      throwIfVoiceTranscriptionAborted(signal);
      return text;
    }
    const result = await voiceJson<{ text: string }>("/api/voice/transcribe", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: encodeSpeechPcmRequest(pcm, options),
      signal,
    });
    throwIfVoiceTranscriptionAborted(signal);
    return result.text;
  } catch (cause) {
    throwIfVoiceTranscriptionAborted(signal);
    if (isVoiceTranscriptionError(cause)) throw cause;
    throw new VoiceTranscriptionError({
      code: "transcription-failed",
      message:
        Cloud !== undefined && isServerError(cause)
          ? cause.message
          : "Voice transcription failed. Check Settings → Voice.",
      cause,
    });
  }
}

async function speechStreamUrl(signal: AbortSignal) {
  const { ticket } = await voiceJson<{ ticket: string }>("/api/auth/websocket-ticket/media", {
    method: "POST",
    signal,
  });
  const url = new URL(SPEECH_STREAM_PATH, location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("wsTicket", ticket);
  return url.toString();
}

// Follows createBrowserVoiceInputPlatform in apps/web/src/speech/browserVoiceInput.ts for an
// environment destination, with plain cookie-session fetches in place of the HTTP API client.
async function prepareTranscription(
  hooks: IDictationHooks,
  options: VoiceTranscriptionOptions,
  canStream: () => boolean,
  /** Settles once audio flows, or once it never will; `canStream` tells which. */
  recording: Promise<void>,
): Promise<PreparedVoiceTranscription & { streaming?: IFeedingStream }> {
  const request = hooks.request();
  if (request === null)
    throw new VoiceTranscriptionError({
      code: "unavailable",
      message: "Voice input has no draft to record into.",
    });
  const recordingOptions = request.Options;
  const unavailable = (cause: unknown): never => {
    throwIfVoiceTranscriptionAborted(options.signal);
    throw new VoiceTranscriptionError({
      code: "unavailable",
      message: cause instanceof Error ? cause.message : "Could not reach voice transcription.",
    });
  };
  const transcribe = (uri: string, transcription: VoiceTranscriptionOptions) =>
    transcribeRecording(uri, request, transcription);
  if (request.Cloud !== undefined) {
    await requireCloudKey(request.Cloud.Provider, options.signal).catch(unavailable);
    throwIfVoiceTranscriptionAborted(options.signal);
    const locale = effectiveSpeechLanguage(cloudSpeechLanguages, recordingOptions.speechLanguage);
    return { locale, transcribe };
  }
  const status = await voiceStatus({ signal: options.signal }).catch(unavailable);
  throwIfVoiceTranscriptionAborted(options.signal);
  if (!status.supported)
    throw new VoiceTranscriptionError({ code: "unavailable", message: status.reason });
  const language = status.languages
    ? effectiveSpeechLanguage(
        {
          languages: status.languages,
          supportsLanguageDetection: status.supportsLanguageDetection ?? false,
        },
        recordingOptions.speechLanguage,
      )
    : "auto";
  const nativeStreaming = status.supportsStreaming && request.Streaming;
  const locale =
    !nativeStreaming && status.supportsTranslation && recordingOptions.speechTranslateToEnglish
      ? "en"
      : language;
  const batch = { locale, transcribe };
  if (
    !canStream() ||
    (status.supportsStreaming ? !nativeStreaming : !status.supportsBufferedStreaming)
  )
    return batch;
  // The environment closes a stream that hears nothing for 15 seconds, and the browser's
  // microphone prompt can stay open longer than that.
  await recording;
  if (!canStream()) return batch;
  const url = await speechStreamUrl(options.signal);
  if (!canStream()) return batch;
  return {
    locale,
    transcribe,
    streaming: openSpeechStream({
      url,
      canSend: () => true,
      options: recordingOptions,
      signal: options.signal,
      onText: hooks.onText,
      onError: (error) => hooks.onError({ message: error.message }),
    }),
  };
}

// Follows createTarget's attachRecording in apps/web/src/speech/useEnvironmentSpeechInput.ts.
async function attachRecording(threadId: string, uri: string, signal: AbortSignal) {
  const samples = new Float32Array(await (await fetch(uri, { signal })).arrayBuffer());
  signal.throwIfAborted();
  const request: IAttachRecording = {
    ThreadId: threadId,
    File: recordingFile(encodeSpeechWav(samples), Date.now()),
    Taken: null,
  };
  window.dispatchEvent(new CustomEvent(ATTACH_RECORDING_EVENT, { detail: request }));
  if (request.Taken === null)
    throw new VoiceTranscriptionError({
      code: "unavailable",
      message: "This draft is no longer available.",
    });
  if (!(await request.Taken)) throw new Error("The recording was not attached.");
}

type IFeedingStream = VoiceStreamingSession & { readonly feed: (pcm: Float32Array) => void };

/** A track can mute for a moment (a device renegotiating) and recover with the take intact. */
const MUTE_GRACE_MS = 1_000;

const MICROPHONE_FAILED: VoiceInputFailure = {
  message: "Microphone processing failed.",
  code: "microphone-failed",
};

// Follows createBrowserPcmCapture in apps/web/src/speech/browserPcmCapture.ts.
export function browserDictationPlatform(hooks: IDictationHooks): IDictationPlatform {
  let stream: MediaStream | undefined;
  let recordingUri: string | null = null;
  let chunks: Float32Array<ArrayBuffer>[] = [];
  let audioContext: AudioContext | undefined;
  let worklet: AudioWorkletNode | undefined;
  let signal: AbortSignal | undefined;
  let stopAcceptingAudio: (() => void) | undefined;
  let feed: ((pcm: Float32Array) => void) | undefined;
  let recordingStarted: (() => void) | undefined;
  let muteTimeout: ReturnType<typeof setTimeout> | undefined;
  let stopped:
    | { readonly resolve: () => void; readonly reject: (error: Error) => void }
    | undefined;

  const cleanupCapture = () => {
    clearTimeout(muteTimeout);
    muteTimeout = undefined;
    worklet?.disconnect();
    worklet?.port.close();
    worklet = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    void audioContext?.close();
    audioContext = undefined;
    stopped?.resolve();
    stopped = undefined;
    chunks = [];
    stopAcceptingAudio?.();
    stopAcceptingAudio = undefined;
    feed = undefined;
    recordingStarted?.();
    recordingStarted = undefined;
    hooks.onLevel(0);
  };

  const recorder: VoiceRecorder = {
    get uri() {
      return recordingUri;
    },
    prepareToRecordAsync: async (captureSignal) => {
      if (!captureSignal) throw new Error("Voice transcription is not prepared.");
      signal = captureSignal;
      captureSignal.throwIfAborted();
      if (recordingUri) URL.revokeObjectURL(recordingUri);
      recordingUri = null;
      chunks = [];
      const captured = await new Promise<MediaStream>((resolve, reject) => {
        const onAbort = () => reject(captureSignal.reason);
        captureSignal.addEventListener("abort", onAbort, { once: true });
        const opening = chooseMicrophone(hooks.microphones());
        opening
          .then((id) => requestMicrophone(id, captureSignal))
          .then(
            (media) => {
              captureSignal.removeEventListener("abort", onAbort);
              if (captureSignal.aborted) media.getTracks().forEach((track) => track.stop());
              else resolve(media);
            },
            (error: unknown) => {
              captureSignal.removeEventListener("abort", onAbort);
              reject(error);
            },
          );
      });
      stream = captured;
      try {
        const onTrackSilenced = () => {
          clearTimeout(muteTimeout);
          muteTimeout = undefined;
          if (captureSignal.aborted) return;
          hooks.onError({
            message: "The microphone disconnected.",
            code: "microphone-disconnected",
          });
        };
        const onTrackMuted = () => {
          muteTimeout ??= setTimeout(onTrackSilenced, MUTE_GRACE_MS);
        };
        for (const track of captured.getTracks()) {
          track.addEventListener("ended", onTrackSilenced, { once: true });
          // A muted track stays live but delivers only silence.
          track.addEventListener("mute", onTrackMuted);
          track.addEventListener("unmute", () => {
            clearTimeout(muteTimeout);
            muteTimeout = undefined;
          });
          // No event fires for a state the track already had when the stream arrived.
          if (track.readyState === "ended") onTrackSilenced();
          else if (track.muted) onTrackMuted();
        }
        const context = new AudioContext();
        audioContext = context;
        await context.audioWorklet.addModule(workletUrl);
        captureSignal.throwIfAborted();
        const node = new AudioWorkletNode(context, "t3-pcm-capture", { channelCount: 1 });
        worklet = node;
        node.port.onmessage = ({
          data,
        }: MessageEvent<Float32Array<ArrayBuffer> | number | "stopped">) => {
          if (captureSignal.aborted) return;
          if (data === "stopped") {
            stopped?.resolve();
            return;
          }
          if (typeof data === "number") {
            hooks.onLevel(data);
            return;
          }
          if (feed) feed(data);
          else chunks.push(data);
        };
        node.onprocessorerror = () => {
          stopped?.reject(new Error(MICROPHONE_FAILED.message));
          hooks.onError(MICROPHONE_FAILED);
        };
        context.createMediaStreamSource(captured).connect(node);
        // The processor emits silence, keeping the graph active without microphone playback.
        node.connect(context.destination);
        await resumeContext(context);
        captureSignal.throwIfAborted();
        // Registered after resume so only a context that later leaves "running" is reported;
        // the identity check skips the "closed" change from our own cleanup.
        context.addEventListener("statechange", () => {
          if (audioContext !== context || context.state === "running") return;
          stopped?.reject(new Error(MICROPHONE_FAILED.message));
          hooks.onError(MICROPHONE_FAILED);
        });
      } catch (error) {
        cleanupCapture();
        throw error;
      }
    },
    record: () => {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
      worklet?.port.postMessage("start");
      recordingStarted?.();
      recordingStarted = undefined;
    },
    stop: async () => {
      if (!worklet) return;
      if (signal?.aborted) {
        cleanupCapture();
        return;
      }
      const pending = new Promise<void>((resolve, reject) => {
        stopped = { resolve, reject };
      });
      const timeout = setTimeout(
        () => stopped?.reject(new Error("Microphone capture did not stop.")),
        5_000,
      );
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
      worklet.port.postMessage("stop");
      try {
        await pending;
        if (!feed && chunks.length) {
          recordingUri = URL.createObjectURL(
            new Blob(chunks, { type: "application/octet-stream" }),
          );
        }
      } finally {
        clearTimeout(timeout);
        cleanupCapture();
      }
    },
  };

  return {
    recorder,
    cancelRecording: cleanupCapture,
    deleteRecording: (uri) => {
      URL.revokeObjectURL(uri);
      if (recordingUri === uri) recordingUri = null;
    },
    attachRecording,
    cleanUp: async (transcript, draft, options, signal) => {
      const body = {
        options,
        transcript,
        draft: { text: draft.Text, selection: { start: draft.Start, end: draft.End } },
      };
      const cleaned = await voiceJson<{ text: string }>("/api/voice/post-process", {
        ...voicePost(body),
        signal,
      });
      return cleaned.text;
    },
    transcriber: {
      // Returns at once, so the microphone prompt opens while the destination is still read.
      prepare: async (options) => {
        let acceptingAudio = true;
        stopAcceptingAudio = () => {
          acceptingAudio = false;
        };
        const canStream = () => acceptingAudio && !options.signal.aborted;
        let started!: () => void;
        const recording = new Promise<void>((resolve) => {
          started = resolve;
        });
        recordingStarted = started;
        options.signal.addEventListener("abort", started, { once: true });
        let streaming: VoiceStreamingSession | undefined;
        let destination: PreparedVoiceTranscription | undefined;
        const pending = prepareTranscription(hooks, options, canStream, recording)
          .then((prepared) => {
            options.signal.throwIfAborted();
            destination = prepared;
            if (canStream() && prepared.streaming) {
              streaming = prepared.streaming;
              feed = prepared.streaming.feed;
              for (const chunk of chunks) feed(chunk);
              chunks = [];
            }
            return prepared;
          })
          .catch((cause: unknown) => {
            const error = new VoiceTranscriptionError({
              code: "preparation-failed",
              message: isVoiceTranscriptionError(cause)
                ? cause.message
                : "Could not prepare voice transcription.",
              cause,
            });
            if (canStream()) hooks.onError({ message: error.message });
            throw error;
          });
        void pending.catch(() => {});
        return {
          get locale() {
            return destination?.locale ?? "auto";
          },
          get streaming() {
            return streaming;
          },
          async transcribe(uri, transcriptionOptions) {
            const prepared = await pending;
            return prepared.transcribe(uri, transcriptionOptions);
          },
        };
      },
    },
  };
}

/** Whether this browser can capture: a secure origin with the microphone and audio worklets. */
export function canCaptureVoice(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    navigator.mediaDevices?.getUserMedia !== undefined &&
    typeof AudioWorkletNode !== "undefined"
  );
}

export const dictation: ResourceImplementation<"dictation"> = (_params, r) => {
  const session = createDictation(browserDictationPlatform, (message) => void r.emit(message));
  r.methods({
    start: (_ctx, request) => void session.start(request),
    record: (_ctx, request) => void session.start(request),
    edit: (_ctx, threadId, draft, field) => session.edit(threadId, draft, field),
    stop: () => void session.stop(),
    cancel: () => session.cancel(),
    skipCleanup: () => session.skipCleanup(),
    forbidCleanup: () => session.forbidCleanup(),
  });
  r.expose(session.live);
  r.signal.addEventListener("abort", () => session.dispose());
};
