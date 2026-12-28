import {
  type VoiceInputFailure,
  VoiceTranscriptionError,
} from "@t3tools/client-runtime/voice-input";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import {
  browserDictationPlatform,
  createDictation,
  type IDictationHooks,
  type IDictationMessage,
  type IDictationPlatform,
  type IDictationRequest,
  voicePrewarmer,
} from "./dictation";
import { serverFailure } from "./serverError";
import { voiceFailureMessage } from "./voiceHttp";

describe("prewarm", () => {
  const READY = {
    supported: true,
    state: "ready",
    modelId: "parakeet",
    model: "Parakeet",
    size: 1,
    supportsStreaming: false,
    supportsTranslation: false,
    supportsConcurrentPreparation: true,
    acceleration: "auto",
    benchmarkTier: "cpu",
    modelUnloadTimeout: "min_5",
    gpuDevices: [],
  };

  function server(status: object, prepareOk = true) {
    const paths: string[] = [];
    const fetch = async (path: string) => {
      paths.push(path);
      return path === "/api/voice/status"
        ? Response.json(status)
        : new Response(null, { status: prepareOk ? 204 : 500 });
    };
    return { paths, prewarm: voicePrewarmer(fetch, () => now), statusOnly: ["/api/voice/status"] };
  }
  let now = 0;

  it("loads the model once per two minutes", async () => {
    now = 0;
    const held = server(READY);
    await held.prewarm();
    await held.prewarm();
    expect(held.paths).toEqual(["/api/voice/status", "/api/voice/models/prepare"]);
    now = 2 * 60_000;
    await held.prewarm();
    expect(held.paths).toHaveLength(4);
  });

  it("leaves a model alone when loading it would block a recording or it unloads at once", async () => {
    for (const status of [
      { ...READY, supportsConcurrentPreparation: false },
      { supported: false, reason: "No model." },
      { ...READY, modelUnloadTimeout: "immediately" },
      { ...READY, state: "missing-model" },
    ]) {
      const held = server(status);
      await held.prewarm();
      expect(held.paths).toEqual(held.statusOnly);
    }
  });

  it("tries again at the next hover after a model that could not load", async () => {
    now = 0;
    for (const held of [server({ ...READY, state: "missing-model" }), server(READY, false)]) {
      await held.prewarm();
      const before = held.paths.length;
      await held.prewarm();
      expect(held.paths.length).toBeGreaterThan(before);
    }
  });
});

describe("voice request failures", () => {
  const internal = (detail?: string) => ({
    _tag: "EnvironmentInternalError",
    code: "internal_error",
    reason: "internal_error",
    traceId: "trace",
    ...(detail === undefined ? {} : { detail }),
  });

  it("shows the reason the server gives for a failed download", () => {
    expect(voiceFailureMessage(500, internal("Not enough disk space for the model."))).toBe(
      "Not enough disk space for the model.",
    );
  });

  it("says when no file at a path is a model it can use", () => {
    const unmatched = {
      _tag: "EnvironmentRequestInvalidError",
      code: "invalid_request",
      reason: "speech_model_unmatched",
      traceId: "trace",
    };
    expect(voiceFailureMessage(400, unmatched)).toContain("No file at that path matches");
  });

  it("falls back to the status when the server gives no reason", () => {
    expect(voiceFailureMessage(500, internal("  "))).toBe("Voice request failed with HTTP 500.");
    expect(voiceFailureMessage(502, null)).toBe("Voice request failed with HTTP 502.");
  });
});

function rig(
  transcribe: (uri: string) => Promise<string>,
  attachRecording: IDictationPlatform["attachRecording"] = async () => undefined,
  cleanUp: IDictationPlatform["cleanUp"] = async () => {
    throw new Error("cleaned up unasked");
  },
) {
  const messages: IDictationMessage[] = [];
  let hooks!: IDictationHooks;
  let recordings = 0;
  let uri: string | null = null;
  const session = createDictation(
    (given) => {
      hooks = given;
      return {
        recorder: {
          get uri() {
            return uri;
          },
          prepareToRecordAsync: async () => {
            recordings += 1;
            uri = `blob:recording-${recordings}`;
          },
          record: () => undefined,
          stop: async () => undefined,
        },
        transcriber: {
          prepare: async () => ({ locale: "en", transcribe: (held) => transcribe(held) }),
        },
        cancelRecording: () => undefined,
        deleteRecording: () => undefined,
        attachRecording,
        cleanUp,
      };
    },
    (message) => messages.push(message),
  );
  const phases = () =>
    messages.flatMap((message) => (message.Kind === "state" ? [message.Phase] : []));
  const commits = () => messages.flatMap((message) => (message.Kind === "commit" ? [message] : []));
  return { session, messages, phases, commits, hooks: () => hooks, recordings: () => recordings };
}

const request = (text: string, start = text.length, end = start): IDictationRequest => ({
  ThreadId: "thread-1",
  Draft: { Text: text, Start: start, End: end },
  Options: {
    speechLanguage: "en",
    speechTranslateToEnglish: false,
    speechCustomWords: [],
    speechRemoveFillerWords: true,
    speechSilenceFiltering: true,
  },
  Streaming: true,
});

describe("transcript cleanup", () => {
  const CLEANUP = {
    speechCustomWords: [],
    speechPostProcessingPrompt: { mode: "default", customInstructions: "" },
  } as const;
  const asking = (text: string) => ({ ...request(text), Cleanup: CLEANUP });
  const cleaning = (cleanUp: IDictationPlatform["cleanUp"], heard = async () => "um the bug") =>
    rig(heard, undefined, cleanUp);

  it("cleans up only when asked, sending the transcript and the text near the caret", async () => {
    const cleanUp = vi.fn<IDictationPlatform["cleanUp"]>(async () => "The bug.");
    const plain = cleaning(cleanUp);
    await plain.session.start(request("Fix"));
    await plain.session.stop();
    expect(cleanUp).not.toHaveBeenCalled();
    expect(plain.commits()[0]!.Spoken.Transcript).toBe("um the bug");

    const held = cleaning(cleanUp);
    const text = "a".repeat(3_000);
    await held.session.start({ ...asking(text), Draft: { Text: text, Start: 1_500, End: 1_510 } });
    await held.session.stop();
    expect(cleanUp.mock.calls.map((call) => call.slice(0, 3))).toEqual([
      ["um the bug", { Text: "a".repeat(2_058), Start: 1_024, End: 1_034 }, CLEANUP],
    ]);
    expect(held.phases()).toContain("post-processing");
    expect(held.commits()[0]!.Spoken.Transcript).toBe("The bug.");
  });

  it("puts in what was heard when cleanup is skipped or fails", async () => {
    let reached = () => {};
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    const skipped = cleaning(() => {
      reached();
      return new Promise(() => {});
    });
    await skipped.session.start(asking(""));
    const stopping = skipped.session.stop();
    await waiting;
    skipped.session.skipCleanup();
    await stopping;
    expect(skipped.commits()[0]!.Spoken.Transcript).toBe("um the bug");
    expect(skipped.messages.some((message) => message.Kind === "uncleaned")).toBe(false);

    const failed = cleaning(async () => {
      throw serverFailure("The model is offline.");
    });
    await failed.session.start(asking(""));
    await failed.session.stop();
    expect(failed.commits()[0]!.Spoken.Transcript).toBe("um the bug");
    expect(failed.messages).toContainEqual({
      Kind: "uncleaned",
      Reason: "The model is offline.",
    });
  });

  it("sends nothing once cleanup is turned off while recording", async () => {
    const cleanUp = vi.fn<IDictationPlatform["cleanUp"]>(async () => "The bug.");
    const held = cleaning(cleanUp);
    await held.session.start(asking(""));
    held.session.forbidCleanup();
    await held.session.stop();
    expect(cleanUp).not.toHaveBeenCalled();
    expect(held.commits()[0]!.Spoken.Transcript).toBe("um the bug");
  });
});

describe("dictation", () => {
  it("records, transcribes, and inserts the transcript at the caret with a space", async () => {
    const held = rig(async () => " the bug ");
    await held.session.start(request("Fix"));
    await held.session.stop();
    expect(held.phases()).toEqual(["preparing", "recording", "transcribing", "idle"]);
    expect(held.commits()).toEqual([
      {
        Kind: "commit",
        ThreadId: "thread-1",
        Spoken: {
          Transcript: "the bug",
          Captured: { Text: "Fix", Start: 3, End: 3 },
          Locale: "en",
        },
      },
    ]);
    const states = held.messages.filter((message) => message.Kind === "state");
    expect(states.at(-1)).toMatchObject({ ThreadId: null, Phase: "idle" });
    expect(states[1]).toMatchObject({ ThreadId: "thread-1", Phase: "recording" });
  });

  it("gives the draft as it was when the recording began, and for a retry when that began", async () => {
    const held = rig(async () => "the bug");
    await held.session.start(request("Fix"));
    held.session.edit("thread-2", { Text: "Elsewhere", Start: 9, End: 9 });
    held.session.edit("thread-1", { Text: "Fix it", Start: 6, End: 6 });
    await held.session.stop();
    expect(held.commits()[0]!.Spoken.Captured.Text).toBe("Fix");

    const failing = vi
      .fn<(uri: string) => Promise<string>>()
      .mockRejectedValueOnce(
        new VoiceTranscriptionError({ code: "transcription-failed", message: "Server busy." }),
      )
      .mockResolvedValue("again");
    const retried = rig(failing);
    await retried.session.start(request("Fix"));
    await retried.session.stop();
    await retried.session.start(request("Fix it"));
    expect(retried.commits()[0]!.Spoken).toMatchObject({
      Transcript: "again",
      Captured: { Text: "Fix it" },
    });
  });

  it("says when nothing was heard, and commits nothing", async () => {
    const held = rig(async () => "   ");
    await held.session.start(request(""));
    await held.session.stop();
    expect(held.commits()).toEqual([]);
    expect(held.messages.at(-1)).toMatchObject({
      Phase: "error",
      Error: "No speech was detected.",
      ErrorAction: "retry",
    });
  });

  it("retries a failed transcription from the same recording", async () => {
    const transcribe = vi
      .fn<(uri: string) => Promise<string>>()
      .mockRejectedValueOnce(
        new VoiceTranscriptionError({ code: "transcription-failed", message: "Server busy." }),
      )
      .mockResolvedValueOnce("hello");
    const held = rig(transcribe);
    await held.session.start(request(""));
    await held.session.stop();
    expect(held.messages.at(-1)).toMatchObject({ Phase: "error", Error: "Server busy." });

    await held.session.start(request(""));
    expect(held.recordings()).toBe(1);
    expect(transcribe.mock.calls.map(([uri]) => uri)).toEqual([
      "blob:recording-1",
      "blob:recording-1",
    ]);
    expect(held.commits()[0]!.Spoken.Transcript).toBe("hello");
  });

  it("attaches a recording made to be attached, without transcribing it", async () => {
    const transcribe = vi.fn(async () => "never");
    const attached: string[][] = [];
    const held = rig(transcribe, async (threadId, uri) => void attached.push([threadId, uri]));
    const { ThreadId, Draft } = request("look");
    await held.session.start({ ThreadId, Draft });
    await held.session.stop();
    expect(attached).toEqual([["thread-1", "blob:recording-1"]]);
    expect(held.messages.slice(-2)).toMatchObject([
      { Kind: "attached", ThreadId: "thread-1" },
      { Kind: "state", Phase: "idle", Error: null },
    ]);
    expect(transcribe).not.toHaveBeenCalled();

    await held.session.start(request("look"));
    await held.session.stop();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(attached).toHaveLength(1);
  });

  it("a recording its draft can't take is an error, not an attachment", async () => {
    const held = rig(
      async () => "never",
      async () => {
        throw new VoiceTranscriptionError({
          code: "unavailable",
          message: "This draft is no longer available.",
        });
      },
    );
    const { ThreadId, Draft } = request("");
    await held.session.start({ ThreadId, Draft });
    await held.session.stop();
    expect(held.messages.at(-1)).toMatchObject({
      Phase: "error",
      Error: "This draft is no longer available.",
    });
    expect(held.messages.some((message) => message.Kind === "attached")).toBe(false);
  });

  it("keeps the microphone for its thread, and a cancel drops the recording", async () => {
    const transcribe = vi.fn(async () => "never");
    const held = rig(transcribe);
    await held.session.start(request("one"));
    await held.session.start({ ...request("two"), ThreadId: "thread-2" });
    expect(held.phases()).toEqual(["preparing", "recording"]);
    held.session.cancel();
    expect(held.phases().at(-1)).toBe("idle");
    expect(transcribe).not.toHaveBeenCalled();
    expect(held.commits()).toEqual([]);
  });

  it("shows live text and level while recording, and clears them when it ends", async () => {
    const held = rig(async () => "done");
    const seen = vi.fn();
    held.session.live.subscribe(seen);
    await held.session.start(request(""));
    held.hooks().onLevel(0.5);
    held.hooks().onText({ committed: "hel", tentative: "lo" });
    expect(held.session.live.level()).toBe(0.5);
    expect(held.session.live.preview()).toEqual({ committed: "hel", tentative: "lo" });
    await held.session.stop();
    expect(held.session.live.level()).toBe(0);
    expect(held.session.live.preview()).toBeNull();
    expect(seen).toHaveBeenCalled();
  });

  it("an interrupted capture becomes an error the person can retry", async () => {
    const held = rig(async () => "unused");
    await held.session.start(request(""));
    held.hooks().onError({
      message: "The microphone disconnected.",
      code: "microphone-disconnected",
    });
    expect(held.messages.at(-1)).toMatchObject({
      Phase: "error",
      Error: "The microphone disconnected.",
      ErrorAction: "retry",
    });
  });
});

const STREAMING_STATUS = {
  supported: true,
  state: "ready",
  modelId: "parakeet",
  model: "Parakeet",
  size: 1,
  supportsStreaming: true,
  supportsTranslation: false,
  acceleration: "auto",
  benchmarkTier: "cpu",
  modelUnloadTimeout: "never",
  gpuDevices: [],
};

class FakeTrack extends EventTarget {
  muted = false;
  readyState: MediaStreamTrackState = "live";
  stop() {}
}

class FakeContext extends EventTarget {
  state: AudioContextState = "running";
  destination = {};
  audioWorklet = { addModule: async () => undefined };
  createMediaStreamSource() {
    return { connect: () => undefined };
  }
  async resume() {}
  async close() {}
}

class FakeWorkletNode {
  port = { onmessage: null, postMessage: () => undefined, close: () => undefined };
  connect() {}
  disconnect() {}
}

class FakeSocket extends EventTarget {
  static onOpen: (url: string) => void = () => {};
  readyState = 0;
  binaryType = "blob";
  constructor(readonly url: string) {
    super();
    FakeSocket.onOpen(url);
  }
  send() {}
  close() {}
}

/** A browser whose microphone answers with `track`, and a server that streams speech. */
function browser(track: FakeTrack) {
  const requested: string[] = [];
  const contexts: FakeContext[] = [];
  FakeSocket.onOpen = () => {};
  vi.stubGlobal("location", { origin: "http://localhost:3773" });
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) },
  });
  vi.stubGlobal(
    "AudioContext",
    class extends FakeContext {
      constructor() {
        super();
        contexts.push(this);
      }
    },
  );
  vi.stubGlobal("AudioWorkletNode", FakeWorkletNode);
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", async (url: string) => {
    requested.push(url);
    const body = url.includes("websocket-ticket") ? { ticket: "ticket-1" } : STREAMING_STATUS;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  const errors: VoiceInputFailure[] = [];
  const platform = browserDictationPlatform({
    request: () => request(""),
    microphones: () => undefined,
    onLevel: () => undefined,
    onText: () => undefined,
    onError: (failure) => errors.push(failure),
  });
  return { platform, requested, errors, contexts };
}

describe("browser capture", () => {
  it("opens the speech stream only once audio flows, so a slow microphone prompt doesn't close it", async () => {
    const held = browser(new FakeTrack());
    const opened = new Promise<string>((resolve) => {
      FakeSocket.onOpen = resolve;
    });
    const signal = new AbortController().signal;
    await held.platform.transcriber.prepare({ signal });
    await held.platform.recorder.prepareToRecordAsync(signal);
    expect(held.requested).toEqual(["/api/voice/status"]);
    held.platform.recorder.record();
    expect(await opened).toContain("wsTicket=ticket-1");
  });

  it("reports a microphone muted from the start as disconnected", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const track = new FakeTrack();
    track.muted = true;
    const held = browser(track);
    const signal = new AbortController().signal;
    await held.platform.transcriber.prepare({ signal });
    await held.platform.recorder.prepareToRecordAsync(signal);
    expect(held.errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(held.errors.map((failure) => failure.code)).toEqual(["microphone-disconnected"]);
  });

  it("lets a track that mutes for a moment recover", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const track = new FakeTrack();
    const held = browser(track);
    const signal = new AbortController().signal;
    await held.platform.transcriber.prepare({ signal });
    await held.platform.recorder.prepareToRecordAsync(signal);
    track.dispatchEvent(new Event("mute"));
    await vi.advanceTimersByTimeAsync(500);
    track.dispatchEvent(new Event("unmute"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(held.errors).toEqual([]);
  });

  it("reports an audio context that stops running", async () => {
    const held = browser(new FakeTrack());
    const signal = new AbortController().signal;
    await held.platform.transcriber.prepare({ signal });
    await held.platform.recorder.prepareToRecordAsync(signal);
    const context = held.contexts[0]!;
    context.state = "suspended";
    context.dispatchEvent(new Event("statechange"));
    expect(held.errors.map((failure) => failure.code)).toEqual(["microphone-failed"]);
  });
});
