import { AuthAdministrativeClientScopes, AuthProvidersManageScope } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { type ActionContext, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { archivedThreadCommand, type IEnvironment } from "./Environment";
import type { IAddressView } from "./Infrastructure/address";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import { serverFailure, thrownOf } from "./Infrastructure/serverError";
import { setPreferences } from "./Preferences";
import { answerUsageAccess, openView, usageAccessRequests } from "./Settings";
import { refreshUsage, usageLoading } from "./UsagePage";
import {
  configSnapshot,
  connect,
  copy,
  ENV,
  type ITestServer,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";

const ARCHIVE = { projects: [], threads: [{ id: "t-9" }] };

function pagesServer() {
  const calls: Array<{ Type: string; [key: string]: unknown }> = [];
  const state = {
    Refreshing: false,
    Refused: false,
    /** Holds the next usage read until the action asking for it is stopped, or `release` runs. */
    Hold: false,
    ProvisionalFails: false,
    /** A summary kept from an earlier visit, as a cold open finds it. */
    Kept: null as Record<string, unknown> | null,
  };
  const held = new Map<string, { Summary: unknown; Scan: string | null; ReadAt: number | null }>();
  let release: (() => void) | null = null;
  const commands = {
    heldUsage: (effect: { Input: unknown }) =>
      held.get(JSON.stringify(effect.Input)) ??
      (state.Kept === null ? null : { Summary: state.Kept, Scan: null, ReadAt: null }),
    holdUsage: (effect: { Input: unknown; Scan: string | null; Summary: unknown; Now: number }) => {
      held.set(JSON.stringify(effect.Input), {
        Summary: copy(effect.Summary),
        Scan: effect.Scan,
        ReadAt: effect.Now,
      });
    },
    refreshProviders: (effect: { Automatic: boolean }) => {
      calls.push({ Type: "refreshProviders", Automatic: effect.Automatic });
    },
    refreshUsageRates: () => {
      calls.push({ Type: "refreshUsageRates" });
    },
    usageSummary: (
      effect: { EnvironmentId: string; Input: Record<string, unknown> },
      action?: ActionContext,
    ) => {
      calls.push({
        Type: "usageSummary",
        EnvironmentId: effect.EnvironmentId,
        Input: effect.Input,
      });
      if (state.ProvisionalFails && effect.Input.provisional === true) {
        throw serverFailure("The provisional read failed.");
      }
      const sources = [{ refreshing: state.Refreshing && effect.Input.awaitRefresh !== true }];
      const summary =
        effect.Input.ifRevision === "r1"
          ? { buckets: [], sources, contractVersion: 6, revision: "r1", notModified: true }
          : { buckets: [{ model: "held" }], sources, contractVersion: 6, revision: "r1" };
      if (!state.Hold) return summary;
      state.Hold = false;
      return new Promise((resolve, reject) => {
        release = () => resolve(summary);
        action?.signal.addEventListener("abort", () => {
          calls.push({ Type: "usageSummaryAborted" });
          reject(thrownOf(Cause.interrupt()));
        });
      });
    },
    archivedShell: (effect: { EnvironmentId: string }) => {
      calls.push({ Type: "archivedShell", EnvironmentId: effect.EnvironmentId });
      return ARCHIVE;
    },
    threadCommand: (effect: { Command: IThreadCommand }) => {
      if (effect.Command.Kind === "visit") return;
      calls.push({ Type: "threadCommand", Command: effect.Command });
      if (state.Refused) throw serverFailure("The thread is busy.");
    },
  };
  return {
    calls,
    state,
    held,
    commands,
    release: () => release?.(),
    of: (type: string) => calls.filter((call) => call.Type === type),
    usageReads: () =>
      calls
        .filter((call) => call.Type === "usageSummary")
        .map((call) => call.Input as Record<string, unknown>),
  };
}

describe("the usage and archive pages", () => {
  const show = async (server: ITestServer, view: IAddressView | null) => {
    await server.runtime.dispatch(openView, server.envId(), view);
    await settled();
  };
  const choose = async (server: ITestServer, metric: string, days: number) => {
    await server.runtime.dispatch(setPreferences, server.envId(), {
      Usage: { Metric: metric, Days: days },
    });
    await settled();
  };

  it("the usage page reads its window as it opens, re-probes the limits it opens on, and drops its summary as it closes", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await show(server, { Kind: "usage" });
    await show(server, { Kind: "usage" });
    expect(fake.usageReads()).toMatchObject([{ provisional: true }]);
    expect(fake.of("usageSummary")[0]?.EnvironmentId).toBe(ENV);
    expect(fake.of("refreshProviders")).toEqual([{ Type: "refreshProviders", Automatic: true }]);
    const held = server.environment().Local.UsagePage!;
    expect(held.Usage?.Days).toBe(30);
    await show(server, { Kind: "settings", Page: "general" });
    expect(server.environment().Local.UsagePage).toBeNull();
    expect(server.runtime.locate(held)).toBeUndefined();
  });

  it("a usage preference change reads the new window on the page, and switching to limits re-probes them", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await choose(server, "cost", 7);
    expect(fake.calls).toEqual([]);
    await show(server, { Kind: "usage" });
    expect(fake.usageReads()).toHaveLength(1);
    expect(fake.of("refreshProviders")).toEqual([]);
    await choose(server, "tokens", 1);
    expect(fake.usageReads()).toHaveLength(2);
    expect(fake.usageReads()[1]).toMatchObject({ resolution: "hour", provisional: true });
    expect(server.environment().Local.UsagePage?.Usage?.Days).toBe(1);
    await choose(server, "limits", 1);
    expect(fake.usageReads()).toHaveLength(2);
    expect(fake.of("refreshProviders")).toEqual([{ Type: "refreshProviders", Automatic: true }]);
  });

  it("show a provisional usage summary, then a recent scan, then wait for the refresh it reports", async () => {
    const fake = pagesServer();
    fake.state.Refreshing = true;
    const server = await connect({ commands: fake.commands });
    await show(server, { Kind: "usage" });
    const [provisional, recent, refreshed] = fake.usageReads();
    const { provisional: _provisional, ...window } = provisional!;
    expect(provisional).toMatchObject({ provisional: true });
    expect(recent).toEqual({ ...window, maxStaleMs: 60_000, ifRevision: "r1" });
    expect(refreshed).toEqual({ ...recent, awaitRefresh: true });
    expect(server.environment().Local.UsagePage?.Usage?.Summary).toMatchObject({
      buckets: [{ model: "held" }],
      revision: "r1",
    });
    expect(server.environment().Local.UsagePage?.Usage?.Summary).not.toHaveProperty("notModified");
  });

  it("asks for usage access the summary lists, saves each answer on its instance, and reads the window again", async () => {
    const fake = pagesServer();
    const saved: unknown[] = [];
    const access = { instanceId: "devReplay", driver: "devReplay", provider: "claude", paths: [] };
    const server: ITestServer = await connect({
      commands: {
        ...fake.commands,
        usageSummary: async (...args: Parameters<typeof fake.commands.usageSummary>) => ({
          ...((await fake.commands.usageSummary(...args)) as object),
          accessRequests: [access, { ...access, instanceId: "removed" }],
        }),
        updateServerSettings: async (effect: { InstanceMutation: unknown }) => {
          saved.push(effect.InstanceMutation);
          const settings = {
            ...WIRE_SETTINGS,
            providerInstances: {
              devReplay: { driver: "devReplay", enabled: true, usageAccess: "denied" },
            },
          };
          await server.sendConfig({ version: 1, type: "settingsUpdated", payload: { settings } });
          return settings;
        },
      },
    });
    await show(server, { Kind: "usage" });
    const requests = () => server.runtime.select(usageAccessRequests, server.environment());
    expect(requests()).toEqual([access]);
    const reads = fake.usageReads().length;
    await server.runtime.dispatch(answerUsageAccess, server.envId(), [
      { InstanceId: "devReplay", Driver: "devReplay", Allowed: false },
    ]);
    await settled();
    expect(saved).toEqual([
      {
        operation: "upsert",
        instanceId: "devReplay",
        instance: { driver: "devReplay", enabled: true, usageAccess: "denied" },
      },
    ]);
    expect(requests()).toEqual([]);
    expect(fake.usageReads().length).toBeGreaterThan(reads);
  });

  /** A server whose usage stays empty until every agent's usage access is answered. */
  const unansweredServer = async () => {
    const agents = ["one", "two", "three"];
    const reads: { Days: string; Allowed: string[] }[] = [];
    const allowed: Record<string, unknown> = {};
    const gate = { Wait: false, Open: () => {} };
    const held = new Map<string, unknown>();
    const instances = () =>
      Object.fromEntries(
        agents.map((id) => [
          id,
          { driver: "devReplay", enabled: true, ...(id in allowed ? allowed[id]! : {}) },
        ]),
      );
    const settings = () => ({ ...WIRE_SETTINGS, providerInstances: instances() });
    const publish = () =>
      server.sendConfig({
        version: 1,
        type: "settingsUpdated",
        payload: { settings: settings() },
      });
    const server: ITestServer = await connect({
      commands: {
        heldUsage: (effect: { Input: unknown }) => held.get(JSON.stringify(effect.Input)) ?? null,
        holdUsage: (effect: { Input: unknown; Now: number }) => {
          const { Input, Now, ...entry } = copy(effect);
          held.set(JSON.stringify(Input), { ...entry, ReadAt: Now });
        },
        usageSummary: async (effect: { Input: Record<string, unknown> }) => {
          const answered = Object.keys(allowed);
          reads.push({ Days: String(effect.Input.sinceDay), Allowed: answered });
          if (gate.Wait) await new Promise<void>((resolve) => (gate.Open = resolve));
          const counted = answered.length > 0;
          return {
            buckets: counted ? [{ model: "counted" }] : [],
            sources: [],
            contractVersion: 6,
            revision: counted ? "counted" : "empty",
            accessRequests: agents
              .filter((id) => !answered.includes(id))
              .map((id) => ({
                instanceId: id,
                driver: "devReplay",
                provider: "claude",
                paths: [],
              })),
          };
        },
        updateServerSettings: async (effect: {
          InstanceMutation: { instanceId: string; instance?: unknown } | null;
        }) => {
          const { instanceId, instance } = effect.InstanceMutation!;
          allowed[instanceId] = instance;
          await publish();
          return settings();
        },
      },
    });
    await server.sendConfig(
      configSnapshot(
        agents.map((id) => ({ ...replayProvider(), instanceId: id })) as never,
        settings(),
      ),
    );
    await choose(server, "cost", 30);
    const answerAll = () =>
      server.runtime.dispatch(
        answerUsageAccess,
        server.envId(),
        agents.map((id) => ({ InstanceId: id, Driver: "devReplay", Allowed: id === "one" })),
      );
    const models = () =>
      server
        .environment()
        .Local.UsagePage?.Usage?.Summary.buckets.map((bucket) => bucket.model as string);
    return { server, reads, gate, answerAll, models };
  };

  it("reads the window once after the last usage access answer, and marks the old figures as loading until it lands", async () => {
    const { server, reads, gate, answerAll, models } = await unansweredServer();
    await show(server, { Kind: "usage" });
    const loading = () =>
      server.runtime.select(usageLoading, server.environment().Local.UsagePage!);
    expect(models()).toEqual([]);
    expect(loading()).toEqual({ Partial: false, EveryProvider: false, Providers: [] });
    reads.length = 0;
    gate.Wait = true;
    await answerAll();
    await settled();
    expect(reads.map((read) => read.Allowed)).toEqual([["one", "two", "three"]]);
    expect(models()).toEqual([]);
    expect(loading()).toMatchObject({ Partial: true, EveryProvider: true });
    gate.Wait = false;
    gate.Open();
    await settled();
    expect(reads).toHaveLength(1);
    expect(models()).toEqual(["counted"]);
    expect(loading()).toEqual({ Partial: false, EveryProvider: false, Providers: [] });
  });

  it("reads every period again after the answers, though each was read moments before them", async () => {
    const { server, answerAll, models } = await unansweredServer();
    await show(server, { Kind: "usage" });
    for (const days of [7, 90, 30]) await choose(server, "cost", days);
    await answerAll();
    await settled();
    for (const days of [7, 90, 30]) {
      await choose(server, "tokens", days);
      expect(models(), `${days} days`).toEqual(["counted"]);
    }
  });

  it("reads again on reopening after a close cut off the read the answers started", async () => {
    const { server, gate, answerAll, models } = await unansweredServer();
    await show(server, { Kind: "usage" });
    gate.Wait = true;
    await answerAll();
    await show(server, null);
    gate.Wait = false;
    gate.Open();
    await settled();
    await show(server, { Kind: "usage" });
    expect(models()).toEqual(["counted"]);
  });

  it("marks only the providers still being scanned once the window has answered", async () => {
    const waiting = { refreshing: true, fingerprint: { provider: "codex" } };
    let release = () => {};
    const server = await connect({
      commands: {
        usageSummary: async (effect: { Input: Record<string, unknown> }) => {
          const last = effect.Input.awaitRefresh === true;
          if (last) await new Promise<void>((resolve) => (release = resolve));
          return { buckets: [], sources: last ? [] : [waiting], contractVersion: 6, revision: "r" };
        },
      },
    });
    await choose(server, "cost", 30);
    await show(server, { Kind: "usage" });
    const loading = () =>
      server.runtime.select(usageLoading, server.environment().Local.UsagePage!);
    expect(loading()).toEqual({ Partial: true, EveryProvider: false, Providers: ["codex"] });
    release();
    await settled();
    expect(loading()).toEqual({ Partial: false, EveryProvider: false, Providers: [] });
  });

  it("says a read failed instead of showing the figures as final, and a refresh that works clears it", async () => {
    let refuse = true;
    const server = await connect({
      commands: {
        refreshUsageRates: () => {},
        usageSummary: () => {
          if (refuse) throw serverFailure("no disk");
          return { buckets: [], sources: [], contractVersion: 6, revision: "r" };
        },
      },
    });
    await choose(server, "cost", 30);
    await show(server, { Kind: "usage" });
    const page = () => server.environment().Local.UsagePage!;
    expect(page()).toMatchObject({ Usage: null, Failed: true });
    refuse = false;
    await server.runtime.dispatch(refreshUsage, page().$Id, false);
    expect(page().Failed).toBe(false);
    expect(page().Usage).not.toBeNull();
  });

  it("asks a session without the providers-manage permission nothing about usage access", async () => {
    const fake = pagesServer();
    const access = { instanceId: "devReplay", driver: "devReplay", provider: "claude", paths: [] };
    const server = await connect({
      commands: {
        ...fake.commands,
        environmentInfo: () => ({
          Authenticated: true,
          BootstrapMethods: [],
          EnvironmentId: ENV,
          Label: "Test",
          FileAttachmentLimit: null,
          Hostname: "localhost",
          Session: {
            authenticated: true,
            permissions: AuthAdministrativeClientScopes.filter(
              (scope) => scope !== AuthProvidersManageScope,
            ),
          },
        }),
        usageSummary: async (...args: Parameters<typeof fake.commands.usageSummary>) => ({
          ...((await fake.commands.usageSummary(...args)) as object),
          accessRequests: [access],
        }),
      },
    });
    await show(server, { Kind: "usage" });
    expect(server.runtime.select(usageAccessRequests, server.environment())).toEqual([]);
  });

  it("shows a window's held summary, reading it again only once it's two minutes old", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await choose(server, "cost", 30);
    await show(server, { Kind: "usage" });
    expect(fake.usageReads()).toHaveLength(1);
    expect([...fake.held.values()].map((entry) => entry.ReadAt)).toEqual([0]);
    await show(server, { Kind: "settings", Page: "general" });
    server.device.Now = 119_000;
    await show(server, { Kind: "usage" });
    expect(fake.usageReads()).toHaveLength(1);
    expect(server.environment().Local.UsagePage?.Usage?.Summary).toMatchObject({ revision: "r1" });
    await show(server, { Kind: "settings", Page: "general" });
    server.device.Now = 120_000;
    await show(server, { Kind: "usage" });
    const { provisional: _provisional, ...window } = fake.usageReads()[0]!;
    expect(fake.usageReads().slice(1)).toEqual([
      { ...window, maxStaleMs: 60_000, ifRevision: "r1" },
    ]);
    expect([...fake.held.values()].map((entry) => entry.ReadAt)).toEqual([120_000]);
  });

  it("shows a summary kept from an earlier visit at once, then reads it without a provisional answer", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await choose(server, "cost", 30);
    fake.state.Hold = true;
    fake.state.Kept = {
      buckets: [{ model: "kept" }],
      sources: [],
      contractVersion: 6,
      revision: "r0",
    };
    await show(server, { Kind: "usage" });
    expect(server.environment().Local.UsagePage?.Usage?.Summary).toMatchObject({ revision: "r0" });
    expect(fake.usageReads()).toEqual([expect.objectContaining({ ifRevision: "r0" })]);
    expect(fake.usageReads()[0]).not.toHaveProperty("provisional");
    fake.release();
    await settled();
    expect(server.environment().Local.UsagePage?.Usage?.Summary).toMatchObject({ revision: "r1" });
  });

  it("falls through to the plain read when the provisional one fails", async () => {
    const fake = pagesServer();
    fake.state.ProvisionalFails = true;
    const server = await connect({ commands: fake.commands });
    await choose(server, "cost", 30);
    await show(server, { Kind: "usage" });
    expect(fake.usageReads()).toEqual([
      expect.objectContaining({ provisional: true }),
      expect.objectContaining({ maxStaleMs: 60_000 }),
    ]);
    expect(server.environment().Local.UsagePage?.Usage?.Summary).toMatchObject({ revision: "r1" });
    expect(server.takeFailures()).toEqual([]);
  });

  it("reads the open window again when the settings the server scans with change, from any client", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await choose(server, "cost", 30);
    await show(server, { Kind: "usage" });
    const settingsUpdated = (settings: Record<string, unknown>) =>
      server.sendConfig({ version: 1, type: "settingsUpdated", payload: { settings } });
    const reads = () => fake.usageReads().length;
    let before = reads();
    await settingsUpdated({ ...WIRE_SETTINGS, enableAssistantStreaming: true });
    await settled();
    expect(reads()).toBe(before);
    const instance = (patch: Record<string, unknown>) => ({
      ...WIRE_SETTINGS,
      providerInstances: { devReplay: { driver: "devReplay", enabled: true, ...patch } },
    });
    for (const settings of [
      instance({ usageAccess: "denied" }),
      instance({ usageAccess: "denied", enabled: false }),
      { ...instance({ usageAccess: "denied", enabled: false }), usageModelAliases: { a: "b" } },
    ]) {
      before = reads();
      await settingsUpdated(settings);
      await settled();
      expect(reads()).toBeGreaterThan(before);
    }
    await show(server, { Kind: "settings", Page: "general" });
    before = reads();
    await settingsUpdated(instance({ usageAccess: "allowed" }));
    await settled();
    expect(reads()).toBe(before);
  });

  it("refresh limits by re-probing the providers, and usage by refreshing prices and reading the same window again", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await choose(server, "cost", 30);
    await show(server, { Kind: "usage" });
    const page = server.environment().Local.UsagePage!;
    await server.runtime.dispatch(refreshUsage, page.$Id, false);
    expect(fake.calls.slice(-2).map((call) => call.Type)).toEqual([
      "refreshUsageRates",
      "usageSummary",
    ]);
    const { provisional: _provisional, ...window } = fake.usageReads()[0]!;
    expect(fake.usageReads()[1]).toEqual({ ...window, ifRevision: "r1" });
    await server.runtime.dispatch(refreshUsage, page.$Id, true);
    expect(fake.of("refreshProviders")).toEqual([{ Type: "refreshProviders", Automatic: false }]);
    expect(fake.calls.some((call) => call.Type === "serverConfig")).toBe(false);
  });

  it("a refresh whose read a newer window overtook leaves the newer window's summary", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await choose(server, "cost", 30);
    await show(server, { Kind: "usage" });
    const page = server.environment().Local.UsagePage!;
    fake.state.Hold = true;
    const refresh = server.runtime.dispatch(refreshUsage, page.$Id, false);
    await settled();
    await choose(server, "cost", 7);
    expect(server.environment().Local.UsagePage?.Usage?.Days).toBe(7);
    fake.release();
    await refresh;
    await settled();
    expect(server.environment().Local.UsagePage?.Usage?.Days).toBe(7);
  });

  it("drop a usage read a newer window replaced, silently, though its request ends interrupted", async () => {
    const fake = pagesServer();
    fake.state.Hold = true;
    const server = await connect({ commands: fake.commands });
    await choose(server, "cost", 30);
    await show(server, { Kind: "usage" });
    await choose(server, "cost", 7);
    fake.release();
    await settled();
    expect(fake.of("usageSummaryAborted")).toHaveLength(1);
    expect(server.environment().Local.UsagePage?.Usage?.Days).toBe(7);
    expect(server.takeFailures()).toEqual([]);
  });

  it("a restore on the usage page brings it back and reads its window again", async () => {
    const fake = pagesServer();
    fake.state.Hold = true;
    const server = await connect({ commands: fake.commands });
    await show(server, { Kind: "usage" });
    expect(server.environment().Local.UsagePage?.Usage).toBeNull();
    const { runtime } = await server.restore();
    await settled();
    const restored = (runtime.state.Environments[0] as IEnvironment).Local;
    expect(restored.View).toEqual({ Kind: "usage" });
    expect(restored.UsagePage?.Usage?.Days).toBe(30);
    expect(fake.usageReads()).toHaveLength(2);
    fake.release();
    await settled();
  });

  it("the archive page reads the archive as it opens, and drops it as it closes", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await show(server, { Kind: "settings", Page: "archived" });
    await show(server, { Kind: "settings", Page: "archived" });
    expect(fake.of("archivedShell")).toEqual([{ Type: "archivedShell", EnvironmentId: ENV }]);
    const held = server.environment().Local.ArchivePage!;
    expect(held.Archived).toEqual(ARCHIVE);
    await show(server, null);
    expect(server.environment().Local.ArchivePage).toBeNull();
    expect(server.runtime.locate(held)).toBeUndefined();
  });

  it("a failed archive read shows on the page, and a read that works clears it", async () => {
    const fake = pagesServer();
    let refuse = true;
    const server = await connect({
      commands: {
        ...fake.commands,
        archivedShell: (effect: { EnvironmentId: string }) => {
          if (refuse) throw serverFailure("socket closed");
          return fake.commands.archivedShell(effect);
        },
      },
    });
    await show(server, { Kind: "settings", Page: "archived" });
    const page = () => server.environment().Local.ArchivePage!;
    expect(page()).toMatchObject({ Archived: null, Failed: true });
    expect(server.takeToasts()).toEqual([]);
    refuse = false;
    await server.runtime.dispatch(archivedThreadCommand, server.envId(), "t-9", "unarchive");
    await settled();
    expect(page()).toMatchObject({ Archived: ARCHIVE, Failed: false });
  });

  it("unarchive or delete from the archive with stock's command, and read the archive again only when it's taken", async () => {
    const fake = pagesServer();
    const server = await connect({ commands: fake.commands });
    await show(server, { Kind: "settings", Page: "archived" });
    await server.runtime.dispatch(archivedThreadCommand, server.envId(), "t-9", "unarchive");
    await settled();
    expect(fake.calls.slice(-2)).toEqual([
      { Type: "threadCommand", Command: { Kind: "unarchive" } },
      { Type: "archivedShell", EnvironmentId: ENV },
    ]);
    fake.state.Refused = true;
    await server.runtime.dispatch(archivedThreadCommand, server.envId(), "t-9", "delete");
    await settled();
    expect(fake.calls.at(-1)).toEqual({ Type: "threadCommand", Command: { Kind: "delete" } });
    expect(server.takeToasts()).toMatchObject([{ Title: "Failed to delete thread" }]);
  });
});
