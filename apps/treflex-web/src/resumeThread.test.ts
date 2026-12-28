import { missingWorkspaceMessage, WORKSPACE_MISSING_ERROR_CODE } from "@t3tools/contracts";
import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IQueueCommand, IStartTurn } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireProjection } from "./Infrastructure/wire";
import { checkWorkspace, missingWorkspace } from "./missingWorkspace";
import {
  queueAction,
  resumable,
  resumeStopped,
  send,
  setDraft,
  threadError,
} from "./ThreadSession";
import { connect, type IEffectStubs } from "./testing/server";
import { commandItem, emptyProjection, run, snapshotOf } from "./testing/threadFixture";

describe("resuming from an empty composer", () => {
  const queued = { ...run("run-2", 2, "queued"), queueHeld: true };
  const opened = async (projection: object, refuse = false, more: IEffectStubs = {}) => {
    const log: unknown[][] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => {
          log.push(["start", effect.ContinuesRunId, effect.DispatchMode, effect.Text]);
          if (refuse) throw serverFailure("still stopping");
        },
        queueCommand: (effect: IQueueCommand) => void log.push(["queue", effect.Operation.Kind]),
        ...more,
      },
    });
    await server.open();
    await server.sendThread(
      snapshotOf({ ...emptyProjection(), ...projection } as IWireProjection, 1),
    );
    await server.sendThread({ kind: "synchronized" });
    return {
      server,
      log,
      plan: () => server.runtime.select(resumable, server.session()),
      resume: () => server.runtime.dispatch(resumeStopped, server.sessionId()),
    };
  };

  it("offers nothing after a run that finished", async () => {
    const { log, plan, resume } = await opened({ runs: [run("run-1", 1)] });
    expect(plan()).toBeNull();
    await resume();
    expect(log).toEqual([]);
  });

  it("releases a queue held on its own", async () => {
    const { log, plan, resume } = await opened({ runs: [run("run-1", 1), queued] });
    expect(plan()).toEqual({ RunId: null, QueueHeld: true });
    await resume();
    expect(log).toEqual([["queue", "resume"]]);
  });

  it("continues a stopped run before it releases the queue behind it", async () => {
    const { log, resume } = await opened({ runs: [run("run-1", 1, "interrupted"), queued] });
    await resume();
    expect(log).toEqual([
      ["start", "run-1", "start", ""],
      ["queue", "resume"],
    ]);
  });

  it("waits for a pending request before it continues a stopped run", async () => {
    const { plan } = await opened({
      runs: [run("run-1", 1, "interrupted"), queued],
      runtimeRequests: [
        { id: "r-1", kind: "command", status: "pending", responseCapability: { type: "live" } },
      ],
    });
    expect(plan()).toBeNull();
  });

  it("offers nothing while the thread is out of touch with the server", async () => {
    const { server, plan } = await opened({ runs: [run("run-1", 1), queued] });
    expect(plan()).not.toBeNull();
    await fireResource(server.runtime, server.openId(), "Thread/Stream", { Resubscribing: true });
    expect(plan()).toBeNull();
  });

  describe("after a run failed on a missing workspace folder", () => {
    const missing = missingWorkspaceMessage("C:/gone");
    const failedOn = async (worktreePath: string, kinds: () => unknown) => {
      const asked: string[][] = [];
      const { server, plan, log } = await opened(
        {
          thread: { ...emptyProjection().thread, worktreePath },
          runs: [{ ...run("run-1", 1, "failed"), rootNodeId: "root" }, queued],
          turnItems: [
            {
              ...commandItem("error-1", "run-1", 1),
              type: "error",
              status: "failed",
              nodeId: "root",
              failure: {
                class: "provider_error",
                code: WORKSPACE_MISSING_ERROR_CODE,
                message: missing,
              },
            },
          ],
        },
        false,
        {
          fileKinds: ({ Paths }: { Paths: string[] }) => {
            asked.push(Paths);
            return kinds();
          },
        },
      );
      await settled();
      return {
        plan,
        asked,
        log,
        banner: () => server.runtime.select(threadError, server.session()),
        notice: () => server.runtime.select(missingWorkspace, server.session()),
        check: () => server.runtime.dispatch(checkWorkspace, server.sessionId()),
        type: (text: string) => server.runtime.dispatch(setDraft, server.sessionId(), text),
        send: () => server.runtime.dispatch(send, server.sessionId()),
        sendQueued: () =>
          server.runtime.dispatch(queueAction, server.sessionId(), {
            Kind: "sendNow",
            RunId: "run-2",
          }),
      };
    };

    it("offers it again once a check finds the folder, and says it's missing until then", async () => {
      let kind: string | null = null;
      const { plan, asked, banner, notice, check } = await failedOn("C:/gone", () => [kind]);
      expect(asked[0]).toEqual(["C:/gone"]);
      expect(plan()).toBeNull();
      expect(banner()).toBeNull();
      expect(notice()).toMatchObject({ Path: "C:/gone", Owner: "thread" });
      kind = "directory";
      await check();
      expect(plan()).not.toBeNull();
      expect(notice()).toBeNull();
    });

    it("starts nothing in it until it's back, and keeps the message", async () => {
      let kind: string | null = null;
      const thread = await failedOn("C:/gone", () => [kind]);
      await thread.type("hello");
      await thread.send();
      await thread.sendQueued();
      expect(thread.log).toEqual([]);
      kind = "directory";
      await thread.check();
      await thread.sendQueued();
      await thread.send();
      expect(thread.log).toEqual([
        ["queue", "start"],
        ["start", undefined, "auto", "hello"],
      ]);
    });

    it("offers it when the server can't say whether the folder is there", async () => {
      const { plan } = await failedOn("C:/gone", () => {
        throw serverFailure("no filesystem access");
      });
      expect(plan()).not.toBeNull();
    });

    it("offers it without a check once the thread works in another folder", async () => {
      const { plan, asked, banner, notice } = await failedOn("C:/moved", () => [null]);
      expect(plan()).not.toBeNull();
      expect(banner()).toBeNull();
      expect(notice()).toBeNull();
      expect(asked).toEqual([]);
    });
  });

  it("keeps the queue held and says why when the run can't be continued", async () => {
    const { server, log, resume } = await opened(
      { runs: [run("run-1", 1, "interrupted"), queued] },
      true,
    );
    await resume();
    expect(log.map(([kind]) => kind)).toEqual(["start"]);
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Could not resume thread", Description: "still stopping" },
    ]);
  });
});
