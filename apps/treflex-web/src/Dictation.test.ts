import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  defineEffect,
  type Effect,
  fireResource,
  fireTimer,
  settled,
} from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  cancelDictation,
  editDictation,
  type IRecording,
  MISSING_MODEL,
  pickCloudVoice,
  prewarmDictation,
  recording,
  releaseDictation,
  sendAfterDictation,
  setCleanup,
  setRawAudio,
  setVoiceDestination,
  STALE_DRAFT,
  startDictation,
} from "./Dictation";
import { selectThread, threadCommand } from "./Environment";
import type { IRespondRequest, IStartTurn } from "./Infrastructure/commandEffects";
import type { IDictationField, IDictationRequest } from "./Infrastructure/dictation";
import type { IPreferences, IVoiceDestination } from "./Infrastructure/preferences";
import { openView } from "./Settings";
import { addContextRecord, type IThreadSession, setDraft } from "./ThreadSession";
import { chipOf, commentOn } from "./testing/comments";
import {
  configSnapshot,
  connect,
  copy,
  type IEffectStubs,
  storedPreferences,
  WIRE_SETTINGS,
  wireProvider,
} from "./testing/server";
import {
  emptyProjection,
  snapshotOf,
  THREAD_ID,
  waitingOnApprovals,
} from "./testing/threadFixture";
import { downloadModel, Poll, POLL_MS, selectModel } from "./VoiceModels";

describe("dictation", () => {
  const READY = {
    supported: true,
    state: "ready",
    modelId: "parakeet",
    model: "Parakeet",
    size: 1,
    supportsStreaming: false,
    supportsTranslation: false,
    acceleration: "auto",
    benchmarkTier: "cpu",
    modelUnloadTimeout: "never",
    gpuDevices: [],
  };
  const EMPTY = { Text: "", Start: 0, End: 0 };
  const commit = (Transcript: string, Captured = EMPTY, ThreadId: string = THREAD_ID) => ({
    Kind: "commit",
    ThreadId,
    Spoken: { Transcript, Captured, Locale: "en" },
  });
  const voiceModel = (id: string, state: string, active = false) => ({
    id,
    name: id,
    description: "",
    size: 100,
    state,
    active,
    recommended: false,
  });
  const IN_USE = [voiceModel("parakeet", "installed", true)];

  async function dictating(
    status: object = READY,
    commands: IEffectStubs = {},
    preferences: IPreferences = storedPreferences,
  ) {
    const calls: { Method: string; Args: unknown[] }[] = [];
    const record =
      (method: string) =>
      (_ctx: unknown, ...args: unknown[]) =>
        void calls.push({ Method: method, Args: args });
    const server = await connect({
      commands: {
        voiceStatus: () => status,
        voiceModels: () => IN_USE,
        storedClientSettings: () => copy(DEFAULT_CLIENT_SETTINGS),
        ...commands,
      },
      preferences,
      resources: {
        methods: {
          "Voice/Dictation": {
            start: record("start"),
            record: record("record"),
            edit: record("edit"),
            stop: record("stop"),
            cancel: record("cancel"),
            forbidCleanup: record("forbidCleanup"),
          },
        },
      },
    });
    await server.open();
    const voice = () => server.environment().Local.Dictation;
    const voiceId = () => voice().$Id;
    const state = () => server.runtime.select(recording, voice()) as IRecording;
    const deliver = (message: object) =>
      fireResource(server.runtime, voiceId(), "Voice/Dictation", message as never);
    const phase = (Phase: string, Error: string | null = null) =>
      deliver({ Kind: "state", ThreadId: THREAD_ID, Phase, Error, ErrorAction: null });
    const methods = () => calls.map((call) => call.Method);
    return { server, calls, methods, state, deliver, phase, voice, voiceId };
  }

  it("reads the destination's status, then records the draft with the device's options", async () => {
    const { server, calls, state, phase } = await dictating();
    await server.runtime.dispatch(setDraft, server.sessionId(), "Fix the");
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, {
      Text: "Fix the",
      Start: 7,
      End: 7,
    });
    expect(calls).toEqual([
      {
        Method: "start",
        Args: [
          {
            ThreadId: THREAD_ID,
            Draft: { Text: "Fix the", Start: 7, End: 7 },
            Options: expect.objectContaining({ speechLanguage: "auto" }),
            Streaming: true,
          },
        ],
      },
    ]);
    expect(state()).toMatchObject({ ThreadId: THREAD_ID, Phase: "preparing" });
    server.device.Now = 5_000;
    await phase("recording");
    expect(state()).toMatchObject({ Phase: "recording", StartedAt: 5_000 });
    await phase("transcribing");
    expect(state().StartedAt).toBeNull();
  });

  it("hands the recording thread's draft edits to the recording, and no other thread's", async () => {
    const { server, calls, voiceId, phase } = await dictating();
    const typed = { Text: "Fix it", Start: 6, End: 6 };
    await server.runtime.dispatch(editDictation, voiceId(), THREAD_ID, typed);
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(editDictation, voiceId(), "other-thread", typed);
    await server.runtime.dispatch(editDictation, voiceId(), THREAD_ID, typed);
    expect(calls.map((call) => [call.Method, ...call.Args.slice(0, 1)])).toEqual([
      ["start", expect.anything()],
      ["edit", THREAD_ID],
    ]);
  });

  it("tells the recording about a comment added to its draft meanwhile", async () => {
    const { server, calls, phase } = await dictating();
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    const comment = commentOn("review-comment_1");
    await server.runtime.dispatch(addContextRecord, server.sessionId(), comment);
    const Text = `${chipOf(comment)} `;
    expect(calls.at(-1)).toMatchObject({
      Method: "edit",
      Args: [THREAD_ID, { Text, Start: Text.length, End: Text.length }],
    });
  });

  it("prepares the destination's model from an idle mic only", async () => {
    let prewarms = 0;
    const { server, phase } = await dictating(READY, { voicePrewarm: () => void prewarms++ });
    await server.runtime.dispatch(prewarmDictation, server.envId());
    expect(prewarms).toBe(1);
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(prewarmDictation, server.envId());
    expect(prewarms).toBe(1);
  });

  it("a missing model points to Voice settings instead of recording", async () => {
    const { server, methods, state } = await dictating(READY, {
      voiceModels: () => [voiceModel("parakeet", "downloadable")],
    });
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    expect(methods()).toEqual([]);
    expect(state()).toMatchObject({
      Phase: "error",
      Error: MISSING_MODEL,
      ErrorAction: "settings",
    });
  });

  it("checks for a model in the list Voice settings shows, and records once one is put in use", async () => {
    let catalog = [voiceModel("parakeet", "installed")];
    const { server, methods, state, voice, voiceId } = await dictating(READY, {
      voiceModels: () => catalog,
      voiceModelCommand: () => {
        catalog = [voiceModel("parakeet", "installed", true)];
        return { Models: catalog, Cancelled: false };
      },
    });
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    expect(state().Error).toBe(MISSING_MODEL);
    expect(voice().Models).toEqual([voiceModel("parakeet", "installed")]);

    await server.runtime.dispatch(selectModel, voiceId(), "parakeet");
    expect(voice().Models).toEqual(catalog);
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    expect(methods()).toEqual(["start"]);
  });

  it("keeps a pick made while a start's older model list is still on its way", async () => {
    const lists: Array<(models: object[]) => void> = [];
    const { server, methods, voice, voiceId } = await dictating(READY, {
      voiceModels: () => new Promise((resolve) => lists.push(resolve)),
      voiceModelCommand: () => ({ Models: IN_USE, Cancelled: false }),
    });
    const starting = server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await settled();
    await server.runtime.dispatch(selectModel, voiceId(), "parakeet");
    lists[0]!([voiceModel("parakeet", "installed")]);
    await starting;
    await settled();
    expect(voice().Models).toEqual(IN_USE);
    expect(methods()).toEqual(["start"]);
  });

  it("records the last start's draft when an earlier one was cancelled before it answered", async () => {
    const answers: Array<() => void> = [];
    const { server, calls, voiceId } = await dictating(READY, {
      voiceStatus: () => new Promise((resolve) => answers.push(() => resolve(READY))),
    });
    const start = (text: string) =>
      server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, {
        Text: text,
        Start: 0,
        End: 0,
      });
    const first = start("old");
    await settled();
    await server.runtime.dispatch(cancelDictation, voiceId());
    const second = start("new");
    await settled();
    answers[0]!();
    await first;
    answers[1]!();
    await second;
    const started = calls.filter((call) => call.Method === "start");
    expect(started).toMatchObject([{ Args: [{ Draft: { Text: "new" } }] }]);
  });

  it("keeps polling a download's progress after Voice settings closes", async () => {
    let catalog: object[] = [voiceModel("parakeet", "downloadable")];
    const { server, voice, voiceId } = await dictating(READY, {
      voiceModels: () => catalog,
      voiceModelCommand: () => new Promise(() => {}),
    });
    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "voice" });
    await settled();
    expect(voice().Models).toEqual(catalog);
    void server.runtime.dispatch(downloadModel, voiceId(), "parakeet");
    await settled();
    await server.runtime.dispatch(openView, server.envId(), null);
    expect(server.runtime.timers(voiceId())).toContainEqual(
      expect.objectContaining({ action: "Voice/Poll", everyMs: POLL_MS }),
    );
    catalog = [{ ...voiceModel("parakeet", "downloading"), downloaded: 40 }];
    await fireTimer(server.runtime, voiceId(), Poll);
    expect(voice().Models).toEqual(catalog);
  });

  describe("the first press, with no destination picked", () => {
    const first = async ({
      hostname = "desk.tail.ts.net",
      status = READY as object,
      transcribes = true,
      commands = {} as IEffectStubs,
      elsewhere = null as IVoiceDestination,
      field = null as IDictationField | null,
    } = {}) => {
      const held = await dictating(
        status,
        {
          environmentInfo: () => ({
            Authenticated: true,
            BootstrapMethods: ["one-time-token"],
            EnvironmentId: "env-1",
            Label: "Test",
            FileAttachmentLimit: null,
            UploadRoute: null,
            Hostname: hostname,
            Session: { authenticated: true, permissions: [] },
          }),
          ...commands,
        } as never,
        { ...storedPreferences, VoiceDestination: null },
      );
      const { config, ...rest } = configSnapshot([]);
      const environment = { capabilities: { voiceTranscription: transcribes } };
      await held.server.sendConfig({ ...rest, config: { ...config, environment } });
      const { server } = held;
      server.device.Preferences.VoiceDestination = elsewhere;
      await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY, field);
      return {
        ...held,
        picked: () => server.device.Preferences.VoiceDestination,
        view: () => server.environment().Local.View,
      };
    };
    const VOICE = { Kind: "settings", Page: "voice" };

    it.each([
      ["the message box, on the server's own machine", "localhost", null],
      ["the message box, from another machine", "desk.tail.ts.net", null],
      [
        "a question's answer, from another machine",
        "desk.tail.ts.net",
        { Kind: "answer", RequestId: "r", QuestionId: "q" },
      ],
    ] satisfies [string, string, IDictationField | null][])(
      "records into %s, and picks the server from then on",
      async (_name, hostname, field) => {
        const at = await first({ hostname, field });
        expect(at.methods()).toEqual(["start"]);
        expect(at.picked()).toBe("server");
        expect(at.server.environment().Local.Preferences.VoiceDestination).toBe("server");
        expect(at.view()).not.toEqual(VOICE);
      },
    );

    it("opens Voice settings when the server can't transcribe, and picks nothing", async () => {
      const at = await first({ transcribes: false });
      expect(at.view()).toEqual(VOICE);
      expect(at.methods()).toEqual([]);
      expect(at.picked()).toBeNull();
    });

    it("keeps a cloud service another tab picked since this one opened", async () => {
      const elsewhere = { Provider: "openai", Model: null, Grant: "g" } as const;
      const at = await first({ elsewhere });
      expect(at.picked()).toEqual(elsewhere);
      expect(at.calls).toMatchObject([{ Method: "start", Args: [{ Cloud: elsewhere }] }]);
    });

    it("stays off when another tab turned voice off since this one opened", async () => {
      const at = await first({ elsewhere: "off" });
      expect(at.picked()).toBe("off");
      expect(at.methods()).toEqual([]);
    });

    it("says there's no model, with the way to settings, and downloads none", async () => {
      const voiceModelCommand = vi.fn();
      const voiceModels = () => [voiceModel("parakeet", "downloadable")];
      const at = await first({ commands: { voiceModels, voiceModelCommand } });
      expect(at.state()).toMatchObject({ Error: MISSING_MODEL, ErrorAction: "settings" });
      expect(at.methods()).toEqual([]);
      expect(voiceModelCommand).not.toHaveBeenCalled();
    });

    it("says why transcription isn't available, with the way to settings", async () => {
      const at = await first({ status: { supported: false, reason: "No engine" } });
      expect(at.server.takeToasts()).toMatchObject([
        { Description: "No engine", Setting: { Page: "voice" } },
      ]);
      expect(at.methods()).toEqual([]);
      expect(at.state().Phase).toBe("idle");
    });
  });

  it("turning voice off cancels a recording", async () => {
    const { server, methods, state, phase } = await dictating();
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(setVoiceDestination, server.envId(), "off");
    expect(methods()).toEqual(["start", "cancel"]);
    expect(state().Phase).toBe("idle");
    expect(server.device.Preferences.VoiceDestination).toBe("off");
  });

  it("keeps recording into its own thread while another is selected", async () => {
    const { server, methods, state, deliver, phase } = await dictating();
    await server.runtime.dispatch(setDraft, server.sessionId(), "Fix the");
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, {
      Text: "Fix the",
      Start: 7,
      End: 7,
    });
    await phase("recording");
    await server.runtime.dispatch(selectThread, server.envId(), "thread-2");
    await server.runtime.dispatch(setDraft, server.sessionId("thread-2"), "elsewhere");
    await server.runtime.dispatch(startDictation, server.envId(), "thread-2", {
      Text: "elsewhere",
      Start: 9,
      End: 9,
    });
    expect(methods()).toEqual(["start"]);
    expect(state()).toMatchObject({ ThreadId: THREAD_ID, Phase: "recording" });

    await deliver(commit("bug", { Text: "Fix the", Start: 7, End: 7 }));
    await phase("idle");
    await settled();
    expect(server.session().Draft).toBe("Fix the bug");
    expect(server.stored.Drafts.get(THREAD_ID)).toMatchObject({ Text: "Fix the bug" });
    expect(server.session("thread-2").Draft).toBe("elsewhere");
    expect(state()).toMatchObject({ ThreadId: null, Phase: "idle" });
  });

  it("refuses a transcript whose thread has gone, and keeps saying so", async () => {
    const { server, state, deliver, phase } = await dictating();
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await phase("transcribing");
    await deliver(commit("hello", EMPTY, "gone"));
    await phase("idle");
    await settled();
    expect(state()).toMatchObject({ Phase: "error", Error: STALE_DRAFT, ErrorAction: "retry" });
  });

  it("puts a transcript where the caret was in a draft edited since", async () => {
    const { server, deliver, phase } = await dictating();
    const Captured = { Text: "Fix now", Start: 3, End: 3 };
    await server.runtime.dispatch(setDraft, server.sessionId(), Captured.Text);
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, Captured);
    await phase("recording");
    await server.runtime.dispatch(setDraft, server.sessionId(), "Please Fix now");
    await deliver(commit("the bug", Captured));
    await phase("idle");
    await settled();
    expect(server.session().Draft).toBe("Please Fix the bug now");
  });

  it("keeps a keystroke queued on the session that lands before the transcript", async () => {
    const wait = defineEffect<{ $Type: "Test/Wait" } & Effect, void>("Test/Wait");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { server, state, deliver, phase } = await dictating(READY, { "Test/Wait": () => gate });
    const holdSession = action(function* holdSession(_draft: IThreadSession): ActionGenerator {
      yield* wait();
    });
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await phase("transcribing");
    const holding = server.runtime.dispatch(holdSession, server.sessionId());
    const typing = server.runtime.dispatch(setDraft, server.sessionId(), "typed");
    await deliver(commit("spoken"));
    await phase("idle");
    release();
    await holding;
    await typing;
    await settled();
    expect(server.session().Draft).toBe("typed spoken");
    expect(state()).toMatchObject({ Phase: "idle", Error: null });
  });

  it("a send while recording stops it and sends once the transcript is in", async () => {
    const sent: IStartTurn[] = [];
    const { server, methods, deliver, phase, voiceId } = await dictating(READY, {
      startTurn: (effect: IStartTurn) => void sent.push(effect),
    });
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(sendAfterDictation, voiceId(), THREAD_ID, "auto");
    expect(methods()).toEqual(["start", "stop"]);
    expect(sent).toEqual([]);
    await phase("transcribing");
    await deliver(commit("ship it"));
    await phase("idle");
    await settled();
    expect(sent.map((turn) => turn.Text)).toEqual(["ship it"]);
    expect(server.session().Draft).toBe("");
  });

  describe("raw audio", () => {
    async function recordingRaw(
      { Raw, Audio = true }: { Raw: boolean | null; Audio?: boolean },
      commands: IEffectStubs = {},
    ) {
      const held = await dictating(READY, commands, { ...storedPreferences, RawAudio: Raw });
      await held.server.sendThread(snapshotOf(emptyProjection(), 1));
      const model = {
        slug: "gpt-5.4",
        name: "GPT-5.4",
        isDefault: true,
        ...(Audio ? { supportsAudioInput: true } : {}),
      };
      await held.server.sendConfig(configSnapshot([wireProvider("codex", [model])]));
      const start = () =>
        held.server.runtime.dispatch(startDictation, held.server.envId(), THREAD_ID, EMPTY);
      return { ...held, start };
    }

    it("attaches the recording only when chosen and the model takes audio", async () => {
      const raw = await recordingRaw({ Raw: true });
      await raw.start();
      expect(raw.calls).toEqual([
        { Method: "record", Args: [{ ThreadId: THREAD_ID, Draft: EMPTY }] },
      ]);
      expect(raw.state()).toMatchObject({ Phase: "preparing", Attaches: true });

      const deaf = await recordingRaw({ Raw: true, Audio: false });
      await deaf.start();
      expect(deaf.methods()).toEqual(["start"]);

      const off = await recordingRaw({ Raw: false });
      await off.start();
      expect(off.methods()).toEqual(["start"]);
    });

    it("mentions the setting once, and dictates meanwhile", async () => {
      const held = await recordingRaw({ Raw: null });
      await held.start();
      await held.phase("recording");
      await held.phase("idle");
      await held.start();
      expect(held.methods()).toEqual(["start", "start"]);
      expect(held.server.takeToasts()).toMatchObject([
        {
          Title: "This model accepts audio. You can turn on raw audio in Voice settings.",
          Setting: { Label: "Voice settings", Page: "voice", SettingId: "voiceRawAudio" },
        },
      ]);
      expect(held.server.device.Preferences.RawAudio).toBe(false);
    });

    it("says nothing about the setting on a model that takes no audio", async () => {
      const held = await recordingRaw({ Raw: null, Audio: false });
      await held.start();
      expect(held.server.takeToasts()).toEqual([]);
      expect(held.server.device.Preferences.RawAudio).toBeNull();
    });

    it("a send while recording goes once the recording is attached", async () => {
      const sent: IStartTurn[] = [];
      const held = await recordingRaw(
        { Raw: true },
        { startTurn: (effect: IStartTurn) => void sent.push(effect) },
      );
      await held.server.runtime.dispatch(setDraft, held.server.sessionId(), "listen");
      await held.start();
      await held.phase("recording");
      await held.server.runtime.dispatch(sendAfterDictation, held.voiceId(), THREAD_ID, "auto");
      await held.phase("transcribing");
      expect(sent).toEqual([]);
      await held.deliver({ Kind: "attached", ThreadId: THREAD_ID });
      await held.phase("idle");
      await settled();
      expect(sent.map((turn) => turn.Text)).toEqual(["listen"]);
      expect(held.state()).toMatchObject({ Phase: "idle", Attaches: false, SubmitMode: null });
    });

    it("transcribes a kept recording again rather than recording a new one", async () => {
      const held = await recordingRaw({ Raw: false });
      await held.start();
      await held.phase("recording");
      await held.deliver({
        Kind: "state",
        ThreadId: THREAD_ID,
        Phase: "error",
        Error: "OpenAI rejected this API key.",
        ErrorCode: "transcription-failed",
        ErrorAction: "retry",
      });
      await held.server.runtime.dispatch(setRawAudio, held.server.envId(), true);
      await held.start();
      expect(held.methods()).toEqual(["start", "start"]);
    });

    it("turning voice off leaves it recording; turning raw audio off drops one still starting", async () => {
      const held = await recordingRaw({ Raw: true });
      await held.start();
      await held.server.runtime.dispatch(setVoiceDestination, held.server.envId(), "off");
      expect(held.methods()).toEqual(["record"]);
      await held.server.runtime.dispatch(setRawAudio, held.server.envId(), false);
      expect(held.methods()).toEqual(["record", "cancel"]);
      expect(held.server.device.Preferences.RawAudio).toBe(false);
    });
  });

  it("a send while recording declines the approvals that were on screen as it was pressed", async () => {
    const log: string[] = [];
    const { server, deliver, phase, voiceId } = await dictating(READY, {
      respondRequest: (effect: IRespondRequest) => void log.push(effect.RequestId),
      startTurn: (effect: IStartTurn) => void log.push(effect.Text),
    });
    await server.sendThread(snapshotOf(waitingOnApprovals(["r-1", "r-2"]), 1));
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(sendAfterDictation, voiceId(), THREAD_ID, "steer", ["r-1"]);
    await deliver(commit("ship it"));
    await phase("idle");
    await settled();
    expect(log).toEqual(["r-1", "ship it"]);
  });

  it("a failed transcript forgets the queued send, and cancel ends a recording", async () => {
    const sent: IStartTurn[] = [];
    const { server, methods, state, phase, voiceId } = await dictating(READY, {
      startTurn: (effect: IStartTurn) => void sent.push(effect),
    });
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(sendAfterDictation, voiceId(), THREAD_ID, "auto");
    await phase("error", "No speech was detected.");
    expect(state()).toMatchObject({ Phase: "error", SubmitMode: null });
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(cancelDictation, voiceId());
    expect(state().Phase).toBe("idle");
    expect(methods()).toEqual(["start", "stop", "start", "cancel"]);
    expect(sent).toEqual([]);
  });

  it("a restore mid-recording starts with no recording and forgets the queued send", async () => {
    const sent: IStartTurn[] = [];
    const { server, methods, phase, voiceId } = await dictating(READY, {
      startTurn: (effect: IStartTurn) => void sent.push(effect),
    });
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(sendAfterDictation, voiceId(), THREAD_ID, "auto");

    const { runtime } = await server.restore();
    const voice = () => runtime.state.Environments[0]!.Local.Dictation;
    const state = () => runtime.select(recording, voice()) as IRecording;
    expect(state()).toMatchObject({ ThreadId: null, Phase: "idle", SubmitMode: null });
    const envId = runtime.state.Environments[0]!.$Id;
    await runtime.dispatch(startDictation, envId, THREAD_ID, EMPTY);
    expect(methods()).toEqual(["start", "stop", "start"]);

    const deliver = (message: object) =>
      fireResource(runtime, voice(), "Voice/Dictation", message as never);
    await deliver({
      Kind: "state",
      ThreadId: THREAD_ID,
      Phase: "recording",
      Error: null,
      ErrorAction: null,
    });
    await deliver(commit("not yet"));
    await settled();
    expect(sent).toEqual([]);
    expect(runtime.state.Environments[0]!.Local.ThreadSessions[THREAD_ID]!.Draft).toBe("not yet");
  });

  it("deleting the recording's thread cancels it", async () => {
    const { server, methods, phase } = await dictating(READY, { threadCommand: () => undefined });
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await server.runtime.dispatch(threadCommand, server.envId(), THREAD_ID, { Kind: "delete" });
    expect(methods()).toEqual(["start", "cancel"]);
  });

  const started = (calls: { Args: unknown[] }[]) => calls.at(-1)!.Args[0] as IDictationRequest;
  const clientSettings = (patch: object): IEffectStubs => ({
    storedClientSettings: () => ({ ...copy(DEFAULT_CLIENT_SETTINGS), ...patch }) as never,
  });
  const CUE = { speechCorrectionWord: "scratch that" };

  it("records for a cloud service only once it's picked, and drops that recording at a change", async () => {
    let reads = 0;
    const { server, calls, methods, phase, state } = await dictating(READY, {
      voiceStatus: () => {
        reads += 1;
        return READY as never;
      },
    });
    const start = () => server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await start();
    expect(started(calls)).not.toHaveProperty("Cloud");
    await phase("recording");
    const before = reads;

    await server.runtime.dispatch(pickCloudVoice, server.envId(), "openai", null);
    expect(methods()).toEqual(["start", "cancel"]);
    await start();
    expect(started(calls).Cloud).toMatchObject({ Provider: "openai", Model: null });
    expect(started(calls).Cloud).toEqual(server.device.Preferences.VoiceDestination);
    expect(reads).toBe(before);

    await phase("recording");
    await phase("error", "OpenAI reached a usage limit.");
    await server.runtime.dispatch(setVoiceDestination, server.envId(), "server");
    expect(methods()).toEqual(["start", "cancel", "start", "cancel"]);
    expect(state().Phase).toBe("idle");
  });

  it("asks for cleanup, with the correction cue, only while it's turned on", async () => {
    const { server, calls, methods, phase } = await dictating(READY, clientSettings(CUE));
    const start = () => server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await start();
    expect(started(calls).Cleanup).toBeUndefined();
    expect(started(calls).Options).not.toHaveProperty("speechCorrectionWord");
    await phase("recording");
    await phase("transcribing");
    await phase("idle");

    await server.runtime.dispatch(setCleanup, server.envId(), true);
    await start();
    expect(started(calls).Cleanup).toMatchObject(CUE);
    expect(started(calls).Options).toMatchObject({ ...CUE, speechHints: ["scratch that"] });
    await server.runtime.dispatch(setCleanup, server.envId(), false);
    expect(methods().at(-1)).toBe("forbidCleanup");
    expect(server.environment().Local.Preferences.CleanupGrant).toBeNull();
  });

  it("records from the saved microphones, and with the shared words", async () => {
    const mine = { term: "Solid", aliases: [] };
    const shared = { term: "Treflex", aliases: ["tree flex"] };
    const headset = { kind: "device", deviceId: "headset", label: "Headset" };
    const { server, calls } = await dictating(
      READY,
      clientSettings({ voiceMicrophones: [headset], speechCustomWords: [mine] }),
    );
    await server.sendConfig(
      configSnapshot([], { ...WIRE_SETTINGS, speechProjectCustomWords: [shared] }) as never,
    );
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    expect(started(calls).Microphones).toEqual([headset, { kind: "default" }]);
    expect(started(calls).Options.speechCustomWords).toEqual(
      expect.arrayContaining([mine, shared]),
    );
  });

  it("stops a recording whose shortcut was let go, once the microphone has opened", async () => {
    const { server, methods, phase, voiceId, state } = await dictating();
    const release = () => server.runtime.dispatch(releaseDictation, voiceId());
    await release();
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await release();
    await phase("preparing");
    expect(methods()).toEqual(["start"]);
    await phase("recording");
    expect(methods()).toEqual(["start", "stop"]);
    await phase("transcribing");
    await phase("idle");
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    expect(methods()).toEqual(["start", "stop", "start"]);
    expect(state().Released).toBe(false);
  });
});
