import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IRespondRequest, IStartTurn } from "./Infrastructure/commandEffects";
import type { IPickedFile } from "./Infrastructure/composerFiles";
import { serverFailure, unansweredFailure } from "./Infrastructure/serverError";
import { answerRequest } from "./RuntimeRequest";
import {
  addAttachments,
  addContextRecord,
  holdSend,
  pendingApprovals,
  send,
  setDraft,
} from "./ThreadSession";
import { commentOn } from "./testing/comments";
import { connect, ENV } from "./testing/server";
import { snapshotOf, THREAD_ID, waitingOnApprovals } from "./testing/threadFixture";

describe("a send while approvals are shown", () => {
  /** `log` is what reached the server, in order. */
  const waiting = async (
    ids: string[],
    capability?: object,
    respond: (effect: IRespondRequest) => unknown = () => {},
  ) => {
    const log: unknown[][] = [];
    const server = await connect({
      commands: {
        respondRequest: (effect: IRespondRequest) => {
          log.push([effect.RequestId, effect.Decision, effect.Feedback ?? null]);
          return respond(effect);
        },
        startTurn: (effect: IStartTurn) => void log.push([effect.Text, effect.DispatchMode]),
      },
      resources: {
        methods: {
          "Composer/Files": {
            stored: () => [],
            forget: () => undefined,
            remove: () => undefined,
            upload: (_ctx: unknown, id: string) => ({ type: "image", id }),
          },
        },
      },
    });
    await server.open();
    await server.sendThread(snapshotOf(waitingOnApprovals(ids, capability), 1));
    expect(server.runtime.select(pendingApprovals, server.session())).toEqual(ids);
    await server.runtime.dispatch(setDraft, server.sessionId(), "use the other folder");
    return { server, log };
  };
  const picture: IPickedFile = {
    Id: "a",
    Kind: "image",
    Name: "a",
    MimeType: "image/png",
    SizeBytes: 4,
    PastedText: false,
  };

  it("declines the ones on screen, then steers, and leaves one it hadn't shown", async () => {
    const { server, log } = await waiting(["r-1", "r-2", "r-3"]);
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1", "r-2"]);
    expect(log).toEqual([
      ["r-1", "decline", null],
      ["r-2", "decline", null],
      ["use the other folder", "steer"],
    ]);
    expect(server.session().Draft).toBe("");
  });

  it("carries a draft's links and mentions to the server as written, either way", async () => {
    const text =
      "use [a.ts](src/a.ts) $deploy model:codex/gpt-6 [Fix \\[it\\]](t3-thread://v2/env-1/t-1)";
    const steered = await waiting(["r-1"]);
    await steered.server.runtime.dispatch(setDraft, steered.server.sessionId(), text);
    await steered.server.runtime.dispatch(send, steered.server.sessionId(), "steer", ["r-1"]);
    expect(steered.log).toEqual([
      ["r-1", "decline", null],
      [text, "steer"],
    ]);
    const declined = await waiting(["r-1"], { supportsFeedback: true });
    await declined.server.runtime.dispatch(setDraft, declined.server.sessionId(), text);
    await declined.server.runtime.dispatch(send, declined.server.sessionId(), "steer", ["r-1"]);
    expect(declined.log).toEqual([["r-1", "decline", text]]);
  });

  it("goes as the decline's reason when the provider takes one, without a message of its own", async () => {
    const { server, log } = await waiting(["r-1", "r-2"], { supportsFeedback: true });
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1", "r-2"]);
    expect(log).toEqual([["r-1", "decline", "use the other folder"]]);
    expect(server.session().Draft).toBe("");
    expect(server.session().UnansweredSend).toBeUndefined();
  });

  it("keeps a message with files, which a decline's reason can't carry", async () => {
    const { server, log } = await waiting(["r-1"], { supportsFeedback: true });
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picture], null, 0);
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1"]);
    expect(log).toEqual([]);
    expect(server.session()).toMatchObject({
      Draft: "use the other folder",
      SendError: "Send approval feedback without attachments or added context.",
    });
  });

  it("keeps a message with a comment, which a decline's reason can't carry", async () => {
    const { server, log } = await waiting(["r-1"], { supportsFeedback: true });
    const comment = commentOn("review-comment_1");
    await server.runtime.dispatch(addContextRecord, server.sessionId(), comment);
    const written = server.session().Draft;
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1"]);
    expect(log).toEqual([]);
    expect(server.session()).toMatchObject({
      Draft: written,
      Contexts: [comment],
      SendError: "Send approval feedback without attachments or added context.",
    });
  });

  it("keeps the message when the decline fails", async () => {
    const { server, log } = await waiting(["r-1", "r-2"], {}, () => {
      throw serverFailure("no such request");
    });
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1", "r-2"]);
    expect(log).toEqual([["r-1", "decline", null]]);
    expect(server.session()).toMatchObject({
      Draft: "use the other folder",
      SendError: "no such request",
    });
    expect(server.session().UnansweredSend).toBeUndefined();
  });

  it("keeps the message when the second decline is refused, then sends it once", async () => {
    let refuse = true;
    const { server, log } = await waiting(["r-1", "r-2"], {}, (effect) => {
      if (refuse && effect.RequestId === "r-2") throw serverFailure("try later");
    });
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1", "r-2"]);
    expect(log).toEqual([
      ["r-1", "decline", null],
      ["r-2", "decline", null],
    ]);
    expect(server.session().Draft).toBe("use the other folder");
    refuse = false;
    await server.sendThread(snapshotOf(waitingOnApprovals(["r-2"]), 2));
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-2"]);
    expect(log.slice(2)).toEqual([
      ["r-2", "decline", null],
      ["use the other folder", "steer"],
    ]);
    expect(server.session().Draft).toBe("");
  });

  it("sends feedback again under the same command id after a decline went unanswered", async () => {
    const commandIds: string[] = [];
    const server = await connect({
      commands: {
        respondRequest: (effect: IRespondRequest) => {
          commandIds.push(effect.CommandId);
          throw unansweredFailure();
        },
        startTurn: (effect: IStartTurn) => void commandIds.push(effect.CommandId),
      },
    });
    await server.open();
    await server.sendThread(snapshotOf(waitingOnApprovals(["r-1"], { supportsFeedback: true }), 1));
    await server.runtime.dispatch(setDraft, server.sessionId(), "use the other folder");
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1"]);
    expect(server.session()).toMatchObject({
      Draft: "use the other folder",
      SendError: unansweredFailure().message,
    });
    // The decline had landed after all, so the message now goes as a turn the server replays.
    await server.sendThread(snapshotOf(waitingOnApprovals([]), 2));
    await server.runtime.dispatch(send, server.sessionId(), "steer", []);
    expect(commandIds).toHaveLength(2);
    expect(commandIds[1]).toBe(commandIds[0]);
    expect(server.session().Draft).toBe("");
  });

  it("keeps the message while one of them is already being answered", async () => {
    let release!: () => void;
    const { server, log } = await waiting(
      ["r-1"],
      {},
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const approving = server.runtime.dispatch(
      answerRequest,
      server.thread().RuntimeRequests["r-1"]!.$Id,
      ENV,
      THREAD_ID,
      "accept",
      null,
    );
    await settled();
    await server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1"]);
    release();
    await approving;
    expect(log).toEqual([["r-1", "accept", null]]);
    expect(server.session().Draft).toBe("use the other folder");
    expect(server.takeToasts().map((toast) => toast.Title)).toEqual([
      "An approval is already being answered, so your message wasn't sent.",
    ]);
  });

  it("holds the message back when the draft changes or another approval lands during the decline", async () => {
    const releases: (() => void)[] = [];
    const { server, log } = await waiting(
      ["r-1"],
      {},
      () => new Promise<void>((resolve) => void releases.push(resolve)),
    );
    const changed = server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1"]);
    await settled();
    await server.runtime.dispatch(setDraft, server.sessionId(), "wait, no");
    releases.pop()!();
    await changed;
    const arrived = server.runtime.dispatch(send, server.sessionId(), "steer", ["r-1"]);
    await settled();
    await server.sendThread(snapshotOf(waitingOnApprovals(["r-1", "r-2"]), 2));
    releases.pop()!();
    await arrived;
    expect(log).toEqual([
      ["r-1", "decline", null],
      ["r-1", "decline", null],
    ]);
    expect(server.session().Draft).toBe("wait, no");
    expect(server.takeToasts().map((toast) => toast.Title)).toEqual([
      "Approval declined. Your message changed, so it wasn't sent.",
      "Another approval arrived, so your message wasn't sent.",
    ]);
  });

  it("held for a preparing image, declines what was shown as send was pressed", async () => {
    const { server, log } = await waiting(["r-1", "r-2"]);
    await server.runtime.dispatch(holdSend, server.sessionId(), "steer", ["r-1"]);
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picture], null, 0);
    await settled();
    expect(log).toEqual([
      ["r-1", "decline", null],
      ["use the other folder", "steer"],
    ]);
  });
});
