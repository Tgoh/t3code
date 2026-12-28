import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { isReviewComment } from "./contextRecords";
import {
  FIELD_GONE,
  type IFieldSubmit,
  type IRecording,
  recording,
  startDictation,
  submitAfterDictation,
} from "./Dictation";
import { retryDictation, showDictatedQuestion } from "./DictationFields";
import { beginNote, dropNote, writeNote } from "./FileNotes";
import { openTreeFile } from "./Files";
import type { IDictationField } from "./Infrastructure/dictation";
import { fileOf } from "./RightPanel";
import { connect, copy, storedPreferences } from "./testing/server";
import { commandItem, emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import { setDraft, setQuestionIndex } from "./ThreadSession";

const TEXT = "one\ntwo\nthree";
const NOTE = { Kind: "fileNote", NoteId: "review-comment_1" } as const;
const answerTo = (QuestionId: string) =>
  ({ Kind: "answer", RequestId: "r-1", QuestionId }) as const;
const asked = (status: string) =>
  snapshotOf(
    {
      ...emptyProjection(),
      runtimeRequests: [
        { id: "r-1", kind: "user_input", status, responseCapability: { type: "live" } },
      ],
      turnItems: [
        {
          ...commandItem("asked", "run-1", 1),
          type: "user_input_request",
          requestId: "r-1",
          questions: ["one", "two"].map((id) => ({ id, header: id, question: id, options: [] })),
        },
      ],
    } as never,
    1,
  );

async function mount() {
  const calls: { Method: string; Args: unknown[] }[] = [];
  const responded: unknown[] = [];
  const record =
    (Method: string) =>
    (_ctx: unknown, ...Args: unknown[]) =>
      void calls.push({ Method, Args });
  const server = await connect({
    commands: {
      composerCaret: () => null,
      listEntries: () => ({ Entries: [], Truncated: false }),
      readProjectFile: () => ({
        Kind: "text",
        Contents: TEXT,
        ByteLength: TEXT.length,
        Truncated: false,
      }),
      respondRequest: (effect: unknown) => void responded.push(effect),
      storedClientSettings: () => copy(DEFAULT_CLIENT_SETTINGS),
      voiceStatus: () => ({ supported: true, state: "ready" }),
      voiceModels: () => [{ id: "parakeet", state: "installed", active: true }],
    },
    preferences: { ...storedPreferences, RawAudio: true },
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
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
      threads: [],
    },
  } as never);
  await server.open();
  const { runtime } = server;
  const voice = () => server.environment().Local.Dictation;
  const deliver = async (message: object) => {
    await fireResource(runtime, voice().$Id, "Voice/Dictation", message as never);
    await settled();
  };
  const phase = (Phase: string, Error: string | null = null) =>
    deliver({ Kind: "state", ThreadId: THREAD_ID, Phase, Error, ErrorAction: null });
  return {
    server,
    calls,
    responded,
    phase,
    state: () => runtime.select(recording, voice()) as IRecording,
    record: async (field: IDictationField, text = "") => {
      const at = { Text: text, Start: text.length, End: text.length };
      await runtime.dispatch(startDictation, server.envId(), THREAD_ID, at, field);
      await phase("recording");
    },
    submit: (field: IDictationField, submit: IFieldSubmit) =>
      runtime.dispatch(submitAfterDictation, voice().$Id, THREAD_ID, field, submit),
    hear: async (field: IDictationField, Transcript: string, text = "") => {
      await phase("transcribing");
      const Captured = { Text: text, Start: text.length, End: text.length };
      await deliver({
        Kind: "commit",
        ThreadId: THREAD_ID,
        Field: field,
        Spoken: { Transcript, Captured, Locale: "en" },
      });
      await phase("idle");
    },
    answers: () => server.session().QuestionAnswers["r-1"],
    index: () => server.session().QuestionIndex["r-1"] ?? 0,
  };
}

async function noting() {
  const at = await mount();
  const { runtime } = at.server;
  const session = at.server.sessionId();
  await at.server.sendThread(snapshotOf(emptyProjection(), 1));
  await runtime.dispatch(openTreeFile, session, "src/a.ts", false);
  const panel = () => fileOf(at.server.session().Panels.Right)!;
  const file = panel().$Id;
  const lines = { Id: NOTE.NoteId, Start: 2, End: 2 };
  await runtime.dispatch(beginNote, session, file, lines, TEXT);
  return {
    ...at,
    note: () => panel().Note?.Text,
    write: (text: string) => runtime.dispatch(writeNote, session, file, text),
    drop: () => runtime.dispatch(dropNote, session, file),
    comments: () => at.server.session().Contexts.filter(isReviewComment),
  };
}

async function asking() {
  const at = await mount();
  await at.server.sendThread(asked("pending"));
  await at.server.sendThread({ kind: "synchronized" });
  return at;
}

describe("dictating a comment", () => {
  it("puts the words in the comment and leaves the message alone", async () => {
    const at = await noting();
    await at.server.runtime.dispatch(setDraft, at.server.sessionId(), "typed");
    await at.write("Rename");
    await at.record(NOTE, "Rename");
    expect(at.calls).toMatchObject([{ Method: "start", Args: [{ Field: NOTE }] }]);
    await at.hear(NOTE, "this", "Rename");
    expect(at.note()).toBe("Rename this");
    expect(at.server.session().Draft).toBe("typed");
    expect(at.state()).toMatchObject({ Phase: "idle", Field: null });
  });

  it("puts a comment sent while recording in the message once its words are in", async () => {
    const at = await noting();
    await at.record(NOTE);
    await at.submit(NOTE, { Kind: "fileNote", Contents: TEXT });
    expect(at.calls.map((call) => call.Method)).toEqual(["start", "stop"]);
    expect(at.comments()).toEqual([]);
    await at.hear(NOTE, "rename this");
    expect(at.comments()).toMatchObject([{ text: "rename this", diff: "two" }]);
    expect(at.note()).toBeUndefined();
  });

  it("says so when the comment was closed before its words arrived", async () => {
    const at = await noting();
    await at.record(NOTE);
    await at.drop();
    await at.hear(NOTE, "lost");
    expect(at.state()).toMatchObject({ Phase: "error", Error: FIELD_GONE, ErrorAction: null });
    expect(at.server.session().Draft).toBe("");
  });
});

describe("dictating an answer", () => {
  it("fills the question it began on, and goes back to it", async () => {
    const at = await asking();
    await at.record(answerTo("one"));
    await at.server.runtime.dispatch(setQuestionIndex, at.server.sessionId(), "r-1", 1);
    await at.server.runtime.dispatch(showDictatedQuestion, at.server.envId());
    await settled();
    expect(at.index()).toBe(0);
    await at.hear(answerTo("one"), "blue");
    expect(at.answers()).toEqual({ one: { customAnswer: "blue" } });
    expect(at.server.session().Draft).toBe("");
  });

  it("moves on, then answers, once each submitted answer's words are in", async () => {
    const at = await asking();
    for (const [id, words] of [
      ["one", "blue"],
      ["two", "green"],
    ] as const) {
      await at.record(answerTo(id));
      await at.submit(answerTo(id), { Kind: "answer", BlockedIds: [] });
      expect(at.responded).toEqual([]);
      await at.hear(answerTo(id), words);
    }
    expect(at.index()).toBe(1);
    expect(at.responded).toMatchObject([{ Answers: { one: "blue", two: "green" } }]);
  });

  it("doesn't submit for a question that's no longer the one shown", async () => {
    const at = await asking();
    await at.record(answerTo("one"));
    await at.submit(answerTo("one"), { Kind: "answer", BlockedIds: [] });
    await at.server.runtime.dispatch(setQuestionIndex, at.server.sessionId(), "r-1", 1);
    await at.hear(answerTo("one"), "blue");
    expect(at.index()).toBe(1);
    expect(at.responded).toEqual([]);
  });

  it("retries with the answer as it is now, and gives up once the question is closed", async () => {
    const at = await asking();
    await at.record(answerTo("one"));
    await at.phase("error", "Could not transcribe this recording.");
    await at.server.runtime.dispatch(retryDictation, at.server.envId());
    await settled();
    expect(at.calls.at(-1)).toMatchObject({
      Method: "start",
      Args: [{ Field: answerTo("one"), Draft: { Text: "" } }],
    });
    await at.phase("error", "Could not transcribe this recording.");
    await at.server.sendThread(asked("resolved"));
    await at.server.runtime.dispatch(retryDictation, at.server.envId());
    await settled();
    expect(at.state().Phase).toBe("idle");
  });
});
