import { missingWorkspaceMessage, WORKSPACE_MISSING_ERROR_CODE } from "@t3tools/contracts";
import { fireResource } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IQueueCommand, IStartTurn } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireProjection } from "./Infrastructure/wire";
import { resumable, resumeStopped } from "./ThreadSession";
import { connect } from "./testing/server";
import { commandItem, emptyProjection, run, snapshotOf } from "./testing/threadFixture";

describe("resuming from an empty composer", () => {
  const queued = { ...run("run-2", 2, "queued"), queueHeld: true };
  const opened = async (projection: object, refuse = false) => {
    const log: unknown[][] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => {
          log.push(["start", effect.ContinuesRunId, effect.DispatchMode, effect.Text]);
          if (refuse) throw serverFailure("still stopping");
        },
        queueCommand: (effect: IQueueCommand) => void log.push(["queue", effect.Operation.Kind]),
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

  it("offers nothing after a run failed on a missing workspace folder", async () => {
    const planAfter = async (code: string | null, message: string) => {
      const { plan } = await opened({
        runs: [{ ...run("run-1", 1, "failed"), rootNodeId: "root" }, queued],
        turnItems: [
          {
            ...commandItem("error-1", "run-1", 1),
            type: "error",
            status: "failed",
            nodeId: "root",
            failure: { class: "provider_error", code, message },
          },
        ],
      });
      return plan();
    };
    expect(await planAfter(null, "The provider stopped")).not.toBeNull();
    expect(
      await planAfter(WORKSPACE_MISSING_ERROR_CODE, missingWorkspaceMessage("C:/gone")),
    ).toBeNull();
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
