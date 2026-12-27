import { fireResource, fireTimer, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { Report, reportActivity, Retry } from "./Activity";
import { selectThread } from "./Environment";
import type { IDeviceActivity, IReportActivity } from "./Infrastructure/clientActivity";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openView } from "./Settings";
import { connect, copy, ENV, type IConnectOptions, type IEffectStubs } from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";

describe("client activity", () => {
  async function reporting(
    commands: IEffectStubs = {},
    allowFailures?: IConnectOptions["allowFailures"],
  ) {
    const reports: IReportActivity[] = [];
    const server = await connect({
      allowFailures,
      commands: {
        reportActivity: (effect: IReportActivity) => {
          reports.push(copy(effect));
          return "sent";
        },
        ...commands,
      },
    });
    const deliver = (message: IDeviceActivity & { Online?: boolean }) =>
      fireResource(server.runtime, server.envId(), "Device/Activity", message);
    const tick = () => fireTimer(server.runtime, server.envId(), Report);
    return { server, reports, deliver, tick };
  }

  it("opens git status from selectThread, closes it on leave or under a page, and reports each change at once", async () => {
    const { server, reports } = await reporting();
    const status = () =>
      server.runtime
        .resources()
        .filter((row) => row.key === "Details/Status")
        .map((row) => (row.params as unknown as { Cwd: string }).Cwd);
    const lastScopes = () => reports.at(-1)?.Scopes.slice(1);
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
        threads: [],
      },
    } as unknown as IWireShellItem);
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    expect(status()).toEqual([]);
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    await settled();
    expect(status()).toEqual(["/repo"]);
    expect(lastScopes()).toEqual([{ type: "vcs-status", cwd: "/repo" }]);

    const projection = emptyProjection();
    await server.sendThread(
      snapshotOf(
        { ...projection, thread: { ...projection.thread, worktreePath: "/repo/wt" } } as never,
        2,
      ),
    );
    await settled();
    expect(status()).toEqual(["/repo/wt"]);
    expect(lastScopes()).toEqual([{ type: "vcs-status", cwd: "/repo/wt" }]);
    expect(server.session().Details).toMatchObject({ Cwd: "/repo/wt" });

    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "general" });
    await settled();
    expect(status()).toEqual([]);
    expect(lastScopes()).toEqual([]);
    await server.runtime.dispatch(openView, server.envId(), null);
    await settled();
    expect(status()).toEqual(["/repo/wt"]);
    await server.runtime.dispatch(openView, server.envId(), { Kind: "usage" });
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await settled();
    expect(status()).toEqual(["/repo/wt"]);

    await server.runtime.dispatch(selectThread, server.envId(), "other");
    await settled();
    expect(status()).toEqual([]);
    expect(lastScopes()).toEqual([]);
    expect(server.session().Details).toBeNull();
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await settled();
    expect(status()).toEqual(["/repo/wt"]);
  });

  it("reports on the interval, with git status for the shown thread's checkout", async () => {
    const { server, reports, tick } = await reporting();
    expect(server.runtime.timers(server.envId())).toContainEqual(
      expect.objectContaining({ action: "Activity/Report", everyMs: 75_000 }),
    );
    await tick();
    expect(reports.at(-1)).toMatchObject({
      EnvironmentId: ENV,
      Scopes: [{ type: "provider-status" }],
    });

    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
        threads: [],
      },
    } as unknown as IWireShellItem);
    await server.open();
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    await tick();
    expect(reports.at(-1)?.Scopes).toEqual([
      { type: "provider-status" },
      { type: "vcs-status", cwd: "/repo" },
    ]);

    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "general" });
    await tick();
    expect(reports.at(-1)?.Scopes).toEqual([{ type: "provider-status" }]);
  });

  it("reports the device's visibility, focus and interaction as each changes", async () => {
    const { reports, deliver } = await reporting();
    await deliver({
      Visible: true,
      Focused: true,
      RecentlyInteracted: true,
    });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ Visible: true, Focused: true, RecentlyInteracted: true });
    await deliver({
      Visible: false,
      Focused: false,
      RecentlyInteracted: false,
    });
    expect(reports).toHaveLength(2);
    expect(reports[1]).toMatchObject({ Visible: false, Focused: false, RecentlyInteracted: false });
  });

  const shown = { Visible: true, Focused: true, RecentlyInteracted: true };

  it("skips an unchanged report within 15 seconds, but not after a reconnect", async () => {
    const { server, reports, deliver, tick } = await reporting();
    await deliver(shown);
    await tick();
    expect(reports).toHaveLength(1);
    server.device.Now = 15_000;
    await tick();
    expect(reports).toHaveLength(2);
    await fireResource(server.runtime, server.envId(), "Activity/Connected", {} as never);
    expect(reports).toHaveLength(3);
    await deliver({ ...shown, Online: true });
    expect(reports).toHaveLength(4);
  });

  it("retries a failed report once after two seconds while visible", async () => {
    const sent: unknown[] = [];
    const { server, deliver } = await reporting({
      reportActivity: (effect) => {
        sent.push(effect);
        return "failed";
      },
    });
    const retry = () =>
      server.runtime.timers(server.envId()).filter((timer) => timer.action === "Activity/Retry");
    await deliver(shown);
    expect(retry()).toMatchObject([{ everyMs: 2_000 }]);
    await fireTimer(server.runtime, server.envId(), Retry);
    expect(sent).toHaveLength(2);
    expect(retry()).toEqual([]);

    await deliver({ ...shown, Visible: false });
    expect(sent).toHaveLength(3);
    expect(retry()).toEqual([]);
  });

  it("surfaces a bug in a report, and still sends the same state at the next tick", async () => {
    let sent = 0;
    const { server, deliver, tick } = await reporting(
      {
        reportActivity: () => {
          sent += 1;
          throw new TypeError("scopes is undefined");
        },
      },
      [reportActivity],
    );
    await deliver(shown);
    await settled();
    expect(server.takeFailures()).toMatchObject([{ label: "runReportActivity" }]);
    await tick();
    await settled();
    expect(sent).toBe(2);
  });

  it("re-asserts the current state after a superseded report lands", async () => {
    const reports: IReportActivity[] = [];
    let releaseFirst = () => {};
    const { deliver } = await reporting({
      reportActivity: (effect: IReportActivity) => {
        reports.push(copy(effect));
        if (reports.length > 1) return "sent";
        return new Promise<string>((resolve) => {
          releaseFirst = () => resolve("sent");
        });
      },
    });
    const first = deliver(shown);
    await settled();
    await deliver({ ...shown, Focused: false });
    expect(reports).toHaveLength(2);
    releaseFirst();
    await first;
    await settled();
    expect(reports.map((report) => report.Focused)).toEqual([true, false, false]);
  });
});
