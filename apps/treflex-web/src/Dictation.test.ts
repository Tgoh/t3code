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
import { describe, expect, it } from "vite-plus/test";

import {
  cancelDictation,
  editDictation,
  type IRecording,
  MISSING_MODEL,
  prewarmDictation,
  recording,
  sendAfterDictation,
  setRawAudio,
  setVoiceDestination,
  STALE_DRAFT,
  startDictation,
} from "./Dictation";
import { selectThread, threadCommand } from "./Environment";
import type { IRespondRequest, IStartTurn } from "./Infrastructure/commandEffects";
import type { IPreferences } from "./Infrastructure/preferences";
import { openView } from "./Settings";
import { addContextRecord, type IThreadSession, setDraft } from "./ThreadSession";
import { chipOf, commentOn } from "./testing/comments";
import {
  configSnapshot,
  connect,
  copy,
  type IEffectStubs,
  storedPreferences,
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

  it("an unchosen destination opens Voice settings, and turning voice off cancels", async () => {
    const { server, methods, state, phase } = await dictating(
      READY,
      {},
      {
        ...storedPreferences,
        VoiceDestination: null,
      },
    );
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    expect(server.environment().Local.View).toEqual({ Kind: "settings", Page: "voice" });
    expect(methods()).toEqual([]);

    await server.runtime.dispatch(setVoiceDestination, server.envId(), "server");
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

    await deliver({ Kind: "commit", ThreadId: THREAD_ID, Before: "Fix the", Text: "Fix the bug" });
    await phase("idle");
    await settled();
    expect(server.session().Draft).toBe("Fix the bug");
    expect(server.stored.Drafts.get(THREAD_ID)).toMatchObject({ Text: "Fix the bug" });
    expect(server.session("thread-2").Draft).toBe("elsewhere");
    expect(state()).toMatchObject({ ThreadId: null, Phase: "idle" });
  });

  it("refuses a transcript whose draft changed, and keeps saying so", async () => {
    const { server, state, deliver, phase } = await dictating();
    await server.runtime.dispatch(startDictation, server.envId(), THREAD_ID, EMPTY);
    await phase("recording");
    await phase("transcribing");
    await server.runtime.dispatch(setDraft, server.sessionId(), "edited");
    await deliver({ Kind: "commit", ThreadId: THREAD_ID, Before: "", Text: "hello" });
    await phase("idle");
    await settled();
    expect(server.session().Draft).toBe("edited");
    expect(state()).toMatchObject({ Phase: "error", Error: STALE_DRAFT, ErrorAction: "retry" });
  });

  it("refuses a transcript when a keystroke queued on the session lands before it", async () => {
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
    await deliver({ Kind: "commit", ThreadId: THREAD_ID, Before: "", Text: "spoken" });
    await phase("idle");
    release();
    await holding;
    await typing;
    await settled();
    expect(server.session().Draft).toBe("typed");
    expect(state()).toMatchObject({ Phase: "error", Error: STALE_DRAFT });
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
    await deliver({ Kind: "commit", ThreadId: THREAD_ID, Before: "", Text: "ship it" });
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
    await deliver({ Kind: "commit", ThreadId: THREAD_ID, Before: "", Text: "ship it" });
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
    await deliver({ Kind: "commit", ThreadId: THREAD_ID, Before: "", Text: "not yet" });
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
});
