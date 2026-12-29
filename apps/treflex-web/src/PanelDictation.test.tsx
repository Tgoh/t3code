import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { flush } from "solid-js";
import { fireResource, settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  FIELD_GONE,
  type IFieldSubmit,
  recording,
  setVoiceDestination,
  startDictation,
  submitAfterDictation,
} from "./Dictation";
import { retryDictation } from "./DictationFields";
import { type IPanelField, NO_THREAD } from "./Infrastructure/dictation";
import { openIssue } from "./LinkedIssues";
import { linePart } from "./PanelDictation";
import {
  beginLineComment,
  dropLineComment,
  editReply,
  writeOnPullRequest,
} from "./PullRequestWriting";
import { issuesOf } from "./RightPanel";
import { ISSUE_DETAIL, ISSUE_REFERENCE } from "./testing/issue";
import { CAPABILITIES, DETAIL, shownPullRequest } from "./testing/pullRequest";
import { copy } from "./testing/server";

vi.mock("./PullRequestCodeTab", () => ({ default: () => null }));
vi.stubGlobal("isSecureContext", true);
vi.stubGlobal("AudioWorkletNode", vi.fn());
Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: () => {} } });

const LINE = {
  FileKey: "k",
  Version: 1,
  Path: "src/a.ts",
  Range: { start: 1, end: 1, side: "additions" },
  Position: { kind: "added", newLine: 1 },
} as const;

async function shown() {
  const calls: { Method: string; Args: unknown[] }[] = [];
  const record =
    (Method: string) =>
    (_ctx: unknown, ...Args: unknown[]) =>
      void calls.push({ Method, Args });
  const sent = {
    actOnPullRequest: vi.fn(),
    commentOnIssue: vi.fn(),
    commentOnPullRequest: vi.fn(),
    replyOnPullRequest: vi.fn(),
    reviewPullRequest: vi.fn(),
  };
  const app = await shownPullRequest({
    detail: () => ({ ...DETAIL, capabilities: { ...CAPABILITIES, diff: true } }),
    capabilities: { voiceTranscription: true },
    writes: {
      ...sent,
      delay: () => {},
      issueDetail: () => ISSUE_DETAIL,
      issueLinkedThreads: () => [],
      pullRequestDiff: () => ({ patch: "", truncated: false, nextCursor: null }),
      pullRequestFilesViewed: () => ({ files: [], truncated: false }),
      storedClientSettings: () => copy(DEFAULT_CLIENT_SETTINGS),
      voicePrewarm: () => {},
      voiceStatus: () => ({ supported: true, state: "ready" }),
      voiceModels: () => [{ id: "parakeet", state: "installed", active: true }],
    },
    methods: {
      "Voice/Dictation": {
        start: record("start"),
        edit: record("edit"),
        stop: record("stop"),
        cancel: record("cancel"),
      },
    },
  });
  const { runtime } = app.server;
  const voice = () => app.server.environment().Local.Dictation;
  const deliver = async (message: object) => {
    await fireResource(runtime, voice().$Id, "Voice/Dictation", message as never);
    await settled();
    flush();
  };
  const phase = (Phase: string, Error: string | null = null) =>
    deliver({ Kind: "state", ThreadId: NO_THREAD, Phase, Error, ErrorAction: null });
  const run = async (act: unknown, ...args: unknown[]) => {
    await runtime.dispatch(act as never, app.panel().$Id as never, ...(args as never[]));
    await settled();
    flush();
  };
  const field = (
    Kind: IPanelField["Kind"],
    Part = "",
    PanelId: string = app.panel().$Id,
  ): IPanelField => ({
    Kind,
    PanelId,
    Part,
    ProjectId: "project-1",
    Title: "A title",
  });
  return {
    ...app,
    calls,
    sent,
    phase,
    run,
    field,
    state: () => runtime.select(recording, voice()),
    record: async (at: IPanelField) => {
      const empty = { Text: "", Start: 0, End: 0 };
      await runtime.dispatch(startDictation, app.server.envId(), NO_THREAD, empty, at);
      await phase("recording");
    },
    submit: (at: IPanelField, submit: IFieldSubmit) =>
      runtime.dispatch(submitAfterDictation, voice().$Id, NO_THREAD, at, submit),
    hear: async (at: IPanelField, Transcript: string) => {
      await phase("transcribing");
      await deliver({
        Kind: "commit",
        ThreadId: NO_THREAD,
        Field: at,
        Spoken: { Transcript, Captured: { Text: "", Start: 0, End: 0 }, Locale: "en" },
      });
      await phase("idle");
    },
  };
}

describe("dictating into a comment box", () => {
  it("records from the mic, and posts once the words are in", async () => {
    const app = await shown();
    await app.press("Comment on pull request");
    expect(app.control("Comment")).toBeDefined();
    await app.press("Start voice input");
    const started = app.calls[0]!.Args[0] as { Field: IPanelField };
    expect(app.calls[0]!.Method).toBe("start");
    expect(started.Field).toEqual({ ...app.field("pullComment"), Title: DETAIL.title });
    await app.phase("recording");
    const box = document.querySelector("textarea")!;
    expect(box.readOnly).toBe(true);
    await app.press("Close with comment");
    await app.press("Confirm close?");
    expect(app.calls.map((call) => call.Method)).toEqual(["start", "stop"]);
    expect(app.sent.commentOnPullRequest).not.toHaveBeenCalled();
    await app.hear(started.Field, "not needed");
    expect(app.sent.commentOnPullRequest.mock.calls[0]![0].Body).toContain("not needed");
    expect(app.sent.actOnPullRequest.mock.calls[0]![0].Input).toMatchObject({ action: "close" });
  });

  it("shows the mic on the server's own machine before a destination is picked", async () => {
    const app = await shown();
    await app.server.runtime.dispatch(setVoiceDestination, app.server.envId(), null);
    await app.press("Comment on pull request");
    await app.press("Start voice input");
    expect(app.calls.at(-1)!.Method).toBe("start");
    expect(app.server.device.Preferences.VoiceDestination).toBe("server");
  });

  it("puts the words in the box, and sends them if that was asked for", async () => {
    const app = await shown();
    await app.press("Code");
    await app.server.runtime.dispatch(
      openIssue,
      app.server.sessionId(),
      ISSUE_REFERENCE,
      ISSUE_DETAIL.url,
      "#7",
    );
    await settled();
    const issue = issuesOf(app.server.session().Panels.Right)[0]!.$Id;
    await app.run(editReply, "t", { Open: true });
    await app.run(beginLineComment, LINE);

    const plain = app.field("pullComment");
    await app.record(plain);
    await app.hear(plain, "only written");
    expect(app.panel().Written.Comment).toBe("only written");
    expect(app.sent.commentOnPullRequest).not.toHaveBeenCalled();

    const submitted: [IPanelField, IFieldSubmit][] = [
      [app.field("issueComment", "", issue), { Kind: "issueComment" }],
      [app.field("reply", "t"), { Kind: "reply" }],
      [app.field("lineComment", linePart(LINE)), { Kind: "lineComment", Id: "c1" }],
      [app.field("pullReview"), { Kind: "pullReview", Verdict: "comment" }],
    ];
    for (const [at, submit] of submitted) {
      await app.record(at);
      await app.submit(at, submit);
      await app.hear(at, `for ${at.Kind}`);
    }
    expect(app.sent.commentOnIssue.mock.calls[0]![0].Input.body).toBe("for issueComment");
    expect(app.sent.replyOnPullRequest.mock.calls[0]![0].Input).toEqual({
      threadId: "t",
      body: "for reply",
    });
    expect(app.sent.reviewPullRequest.mock.calls[0]![0].Input).toMatchObject({
      body: "for pullReview",
      comments: [{ body: "for lineComment" }],
    });
    expect(app.server.session().Draft).toBe("");
  });

  it("says so when the box was closed before the words arrived", async () => {
    const app = await shown();
    await app.press("Code");
    await app.run(beginLineComment, LINE);
    const at = app.field("lineComment", linePart(LINE));
    await app.record(at);
    await app.run(dropLineComment);
    await app.run(beginLineComment, { ...LINE, Range: { ...LINE.Range, start: 2, end: 2 } });
    await app.hear(at, "lost");
    expect(app.state()).toMatchObject({ Phase: "error", Error: FIELD_GONE });
    expect(app.panel().Code?.Draft?.Text).toBe("");
  });

  it("retries from off screen with what's written by then", async () => {
    const app = await shown();
    const at = app.field("pullComment");
    await app.record(at);
    await app.phase("error", "Could not transcribe this recording.");
    await app.run(writeOnPullRequest, { Comment: "typed since" });
    await app.server.runtime.dispatch(retryDictation, app.server.envId());
    await settled();
    expect(app.calls.at(-1)).toMatchObject({
      Method: "start",
      Args: [{ ThreadId: NO_THREAD, Field: at, Draft: { Text: "typed since" } }],
    });
  });
});
