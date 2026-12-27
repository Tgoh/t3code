import type { ServerProvider, UsageLimitSourceSnapshots } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { limitCopy, limitGroups } from "./threadLimits";

const NOW = Date.parse("2026-11-17T00:00:00.000Z");

const window = (
  id: string,
  kind: string,
  usedPercent: number,
  minutes: number,
  resetsAt: string,
) => ({
  id,
  kind,
  label: id,
  usedPercent,
  windowDurationMins: minutes,
  resetsAt,
});
const session = window("five_hour", "session", 95, 300, "2026-11-17T04:00:00.000Z");
const weekly = window("seven_day", "weekly", 40, 10080, "2026-11-19T00:00:00.000Z");
const fable = window("seven_day_fable", "weekly", 10, 10080, "2026-11-19T00:00:00.000Z");

const claude = (usageLimits: object | undefined) =>
  ({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated", label: "Max" },
    models: [],
    usageLimits,
  }) as unknown as ServerProvider;

const groups = (provider: ServerProvider, sources: readonly object[] = [], showUsed = false) =>
  limitGroups(
    {
      InstanceId: "claudeAgent",
      Model: "claude-opus-4-7",
      Providers: [provider],
      Sources: sources as unknown as UsageLimitSourceSnapshots,
      Now: NOW,
    },
    showUsed,
  );

describe("limitGroups", () => {
  it("summarizes an instance by its general weekly limit, not a model's", () => {
    const group = groups(claude({ windows: [session, weekly, fable] }))?.Groups[0];
    expect(group?.Weekly?.Window.id).toBe("seven_day");
    expect(group?.Summary).toHaveLength(1);
    expect(group?.Overflow).toBe(0);
    expect(group?.Rows.map((row) => [row.Reading.Window.id, row.Reading.Left])).toEqual(
      expect.arrayContaining([
        ["five_hour", 5],
        ["seven_day", 60],
        ["seven_day_fable", 90],
      ]),
    );
  });

  it("colors a nearly spent limit as an error, whichever way the percentage reads", () => {
    for (const showUsed of [false, true]) {
      const [row] = groups(claude({ windows: [session] }), [], showUsed)!.Groups[0]!.Rows;
      expect(row?.Reading.Tone).toBe("error");
      expect(row?.Reading.Displayed).toBe(showUsed ? 95 : 5);
    }
  });

  it("asks for access where the agent's sign-in hasn't been allowed", () => {
    expect(groups(claude({ windows: [], needsUsageAccess: true }))).toMatchObject({
      NeedsAccess: true,
      Groups: [],
    });
  });

  it("shows nothing for a provider that reports no limits", () => {
    expect(groups(claude(undefined))).toBeNull();
  });

  it("lists the quotas an HTTP source reports for the instance under their account", () => {
    const source = {
      id: "quota",
      kind: "http",
      label: "Quota",
      accounts: [],
      quotaAccounts: [
        { id: "a", label: "Team", providerInstanceId: "claudeAgent", windows: [weekly] },
        { id: "b", label: "Other", providerInstanceId: "codex", windows: [weekly] },
      ],
    };
    const held = groups(claude(undefined), [source]);
    expect(held?.Groups.map((group) => group.AccountLabel)).toEqual(["Team"]);
  });
});

describe("limitCopy", () => {
  it("names the limit, its pace and its reset", () => {
    const [row] = groups(claude({ windows: [weekly] }))!.Groups[0]!.Rows;
    const copy = limitCopy(row!, undefined, NOW, false, "24-hour");
    expect(copy.Title).toBe("seven_day: 60% left");
    expect(copy.Details[0]).toMatch(/of the window left$/);
    expect(copy.Details[1]).toMatch(/^Resets in 2d/);
    const [used] = groups(claude({ windows: [weekly] }), [], true)!.Groups[0]!.Rows;
    expect(limitCopy(used!, "Team", NOW, true, "24-hour")).toMatchObject({
      Title: "seven_day: 40% used",
      Details: ["Team", expect.any(String), expect.any(String)],
    });
  });
});
