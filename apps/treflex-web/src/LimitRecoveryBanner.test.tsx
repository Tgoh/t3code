import { render } from "@solidjs/web";
import { CHATGPT_WORKSPACE_USAGE_LIMIT_CODE } from "@t3tools/shared/usageLimits";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem, IWireThreadShell, IWireTurnItem } from "./Infrastructure/wire";
import { limitRecovery } from "./limitRecovery";
import { LimitRecoveryBanner } from "./LimitRecoveryBanner";
import { connect } from "./testing/server";
import {
  commandItem,
  emptyProjection,
  run,
  snapshotOf,
  thread,
  THREAD_ID,
} from "./testing/threadFixture";
import ThreadSession, { threadError } from "./ThreadSession";
import { toastManager } from "./ui/toastStore";

const NOW = Date.parse("2026-11-20T10:00:00.000Z");
const STOPPED = "2026-11-20T09:00:00.000Z";
const RESET = "2026-11-20T12:30:00.000Z";
const LATER = "2026-11-20T13:30:00.000Z";
const PAST = "2026-11-20T09:30:00.000Z";

const row = (extra: object = {}) =>
  ({
    ...thread(),
    status: "failed",
    latestRunId: "run-1",
    latestRunCompletedAt: STOPPED,
    usageLimitResetAt: RESET,
    pendingRuntimeRequest: null,
    ...extra,
  }) as unknown as IWireThreadShell;

const armed = (extra: object = {}) => ({
  runId: "run-1",
  resetAt: RESET,
  autoResume: false,
  ...extra,
});

beforeEach(() => {
  vi.setSystemTime(NOW);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("limitRecovery", () => {
  const read = (extra: object = {}, code: string | null = null) =>
    limitRecovery({ Thread: row(extra), RunId: "run-1", Code: code }, NOW, "24-hour");

  it("says when the limit resets, or when the thread resumes if it's asked to", () => {
    expect(read().Description).toMatch(/^Resets \S/);
    expect(read({ limitRecovery: armed({ autoResume: true }) })).toMatchObject({
      AutoResume: true,
      Description: expect.stringMatching(/^Resumes /),
    });
    expect(read({ usageLimitResetAt: PAST })).toMatchObject({
      CanSchedule: true,
      ResetPassed: true,
      Description: expect.stringMatching(/^Reset /),
    });
    expect(read({ usageLimitResetAt: null })).toMatchObject({
      CanSchedule: false,
      Description: "Reset time unavailable; retry manually",
    });
  });

  it("resumes after a longer snooze, which isn't its own to end", () => {
    const own = armed({ autoResume: true, snooze: true });
    expect(read({ limitRecovery: own, snoozedUntil: RESET }).Snoozed).toBe(true);
    const longer = read({ limitRecovery: own, snoozedUntil: LATER });
    expect(longer.Snoozed).toBe(false);
    expect(longer.Description).not.toBe(read({ limitRecovery: own }).Description);
  });

  it("shows the server's retry time when the provider's reset came before the stop", () => {
    const early = { usageLimitResetAt: "2026-11-20T08:00:00.000Z" };
    expect(read(early).CanSchedule).toBe(false);
    const retrying = { ...early, limitRecovery: armed({ autoResume: true }) };
    expect(read(retrying)).toMatchObject({ ResetAt: RESET, CanSchedule: true });
    const due = { ...early, limitRecovery: armed({ resetAt: PAST, autoResume: true }) };
    expect(read(due)).toMatchObject({ Description: "Waiting to retry", Retry: null });
    expect(read(due, CHATGPT_WORKSPACE_USAGE_LIMIT_CODE)).toMatchObject({
      Kind: "chatGptWorkspace",
      Description: expect.stringContaining("your workspace's limit"),
      Retry: "Waiting to retry",
    });
  });

  it("offers no change while the thread is settled or waiting on an answer", () => {
    expect(read({ settledOverride: "settled" }).CanSchedule).toBe(false);
    expect(read({ pendingRuntimeRequest: { kind: "user_input" } }).CanSchedule).toBe(false);
  });
});

async function stopped(
  extra: object = {},
  { threadCommand = () => {} }: { threadCommand?: () => void } = {},
) {
  const sent: IThreadCommand[] = [];
  const server = await connect({
    address: THREAD_ID,
    commands: {
      threadCommand: (effect: { Command: IThreadCommand }) => {
        if (effect.Command.Kind === "visit") return;
        sent.push(effect.Command);
        threadCommand();
      },
    },
  });
  const report = async (next: object) => {
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
        threads: [row(next)],
      },
    } as unknown as IWireShellItem);
    await settled();
    flush();
  };
  await report(extra);
  const item = {
    ...commandItem("error-1", "run-1", 1),
    type: "error",
    status: "failed",
    failure: { class: "usage_limit", message: "Limit reached", code: null, retryable: null },
    completedAt: STOPPED,
    updatedAt: STOPPED,
  } as unknown as IWireTurnItem;
  await server.sendThread(
    snapshotOf({ ...emptyProjection(), runs: [run("run-1", 1, "failed")], turnItems: [item] }, 1),
  );
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <LimitRecoveryBanner />
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  flush();
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((held) => held.textContent === label);
  const press = async (label: string) => {
    button(label)!.click();
    await settled();
    flush();
  };
  return { server, host, sent, report, button, press };
}

describe("LimitRecoveryBanner", () => {
  it("takes the error banner's place, and resumes or snoozes the thread at the reset", async () => {
    const at = await stopped();
    expect(at.host.querySelector('[role="alert"]')?.textContent).toContain("Usage limit reached");
    expect(at.server.runtime.select(threadError, at.server.session())).toBeNull();

    await at.press("Resume at reset");
    await at.press("Snooze until reset");
    const target = { Kind: "limitRecovery", RunId: "run-1", ResetAt: RESET };
    expect(at.sent).toEqual([
      { ...target, AutoResume: true },
      { ...target, Snooze: true },
    ]);

    at.sent.length = 0;
    await at.report({
      limitRecovery: armed({ autoResume: true, snooze: true }),
      snoozedUntil: RESET,
    });
    await at.press("Cancel auto-resume");
    await at.press("Wake now");
    expect(at.sent).toEqual([
      { ...target, AutoResume: false },
      { ...target, Snooze: false },
    ]);
  });

  it("only resumes once the reset has passed, and says so when the clock is ahead of it", async () => {
    const add = vi.spyOn(toastManager, "add");
    onTestFinished(() => add.mockRestore());
    const at = await stopped();
    vi.setSystemTime(Date.parse(LATER));
    await at.press("Snooze until reset");
    expect(at.sent).toEqual([]);
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ title: "Could not snooze thread" }));
    expect(at.button("Snooze until reset")?.disabled).toBe(true);
    await at.press("Resume now");
    expect(at.sent).toMatchObject([{ AutoResume: true }]);
  });

  it("reports a refusal", async () => {
    const at = await stopped(
      {},
      {
        threadCommand: () => {
          throw serverFailure("The provider limit changed.");
        },
      },
    );
    await at.press("Resume at reset");
    expect(at.server.takeToasts()).toMatchObject([
      { Title: "Could not change auto-resume", Description: "The provider limit changed." },
    ]);
    expect(at.button("Resume at reset")?.disabled).toBe(false);
  });
});
