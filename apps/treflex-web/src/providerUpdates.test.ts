import { describe, expect, it } from "vite-plus/test";

import {
  cardUpdate,
  type IWireProvider,
  oneClickUpdates,
  providerUpdatePill,
  providerUpdateToast,
} from "./providerUpdates";

const CHECKED = "2026-12-09T10:00:00.000Z";

const provider = (
  instanceId: string,
  driver: string,
  extra: Record<string, unknown> = {},
): IWireProvider =>
  ({
    instanceId,
    driver,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: CHECKED,
    models: [],
    slashCommands: [],
    skills: [],
    ...extra,
  }) as never;

const behind = (
  command = "npm i -g @openai/codex@latest",
  extra: Record<string, unknown> = {},
) => ({
  versionAdvisory: {
    status: "behind_latest",
    currentVersion: "1.0.0",
    latestVersion: "1.1.0",
    updateCommand: command,
    canUpdate: true,
    checkedAt: CHECKED,
    message: null,
    ...extra,
  },
});

const updateState = (status: string, finishedAt: string | null, message: string | null = null) => ({
  updateState: { status, startedAt: null, finishedAt, message, output: null },
});

describe("which providers update in one click", () => {
  it("offers one update per driver, from its default instance, when the server can run it", () => {
    expect(
      oneClickUpdates([
        provider("codex_work", "codex", { ...behind(), checkedAt: "2026-12-09T11:00:00.000Z" }),
        provider("codex", "codex", behind()),
        provider("claudeAgent", "claudeAgent", behind("npm i -g @anthropic-ai/claude-code")),
        provider("cursor", "cursor"),
      ]),
    ).toEqual([
      { Driver: "codex", InstanceId: "codex", Name: "Codex" },
      { Driver: "claudeAgent", InstanceId: "claudeAgent", Name: "Claude" },
    ]);
  });

  it("skips a driver that is updating, can't update itself, needs two commands, or whose latest won't work", () => {
    expect(
      oneClickUpdates([
        provider("codex", "codex", { ...behind(), ...updateState("running", null) }),
        provider("claudeAgent", "claudeAgent", behind("npm i", { canUpdate: false })),
        provider("opencode", "opencode", behind("a")),
        provider("opencode_2", "opencode", behind("b")),
        provider("cursor", "cursor", {
          ...behind(),
          compatibilityAdvisory: {
            status: "supported",
            latestVersionStatus: "broken",
            message: null,
            recommendedVersion: null,
            recommendedRange: null,
          },
        }),
        provider("grok", "grok", { ...behind(), enabled: false }),
      ]),
    ).toEqual([]);
  });
});

describe("a provider's update in Settings", () => {
  it("offers Update now for a provider behind its latest, then shows the server's progress and result", () => {
    const codex = provider("codex", "codex", behind());
    expect(cardUpdate(codex, false)).toMatchObject({
      Advisory: { Title: "Update available", Detail: "Update available: install v1.1.0." },
      Action: { Label: "Update now", TargetVersion: null },
      Progress: null,
      Problem: null,
    });
    expect(cardUpdate(codex, true).Progress).toBe("Starting update");
    expect(
      cardUpdate({ ...codex, ...updateState("running", null, "Installing") } as never, false)
        .Progress,
    ).toBe("Installing");
    expect(
      cardUpdate({ ...codex, ...updateState("failed", CHECKED, "npm exited 1") } as never, false),
    ).toMatchObject({ Progress: null, Problem: "npm exited 1" });
  });

  it("offers the recommended version in place of the latest when this version is unsupported", () => {
    const claude = provider("claudeAgent", "claudeAgent", {
      ...behind("npm i", { canInstallVersion: true }),
      compatibilityAdvisory: {
        status: "unsupported",
        message: "This version drops tool calls.",
        recommendedVersion: "1.0.5",
        recommendedRange: null,
      },
    });
    expect(cardUpdate(claude, false)).toMatchObject({
      Advisory: { Title: "Unsupported version", Strong: true, Warning: true, UpdateCommand: null },
      Action: { Label: "Install v1.0.5", TargetVersion: "1.0.5" },
    });
  });

  it("offers Reinstall for an install missing its platform package", () => {
    const broken = (extra: Record<string, unknown> = {}) =>
      provider("claudeAgent", "claudeAgent", {
        status: "error",
        version: null,
        message: "Missing optional dependency @anthropic-ai/claude-code-win32-x64",
        versionAdvisory: {
          status: "current",
          currentVersion: null,
          latestVersion: null,
          updateCommand: "npm i -g @anthropic-ai/claude-code",
          canUpdate: true,
          checkedAt: CHECKED,
          message: null,
        },
        ...extra,
      });
    expect(cardUpdate(broken(), false)).toMatchObject({
      Advisory: {
        Title: "Reinstall needed",
        Detail: "This installation is missing files it needs to start. Reinstall it to fix it.",
        UpdateCommand: "npm i -g @anthropic-ai/claude-code",
        Strong: true,
        Warning: true,
      },
      Action: { Label: "Reinstall", TargetVersion: null },
    });
    expect(cardUpdate(broken({ message: "spawn ENOENT" }), false).Advisory).toBeNull();
    expect(cardUpdate(broken({ version: "1.0.0" }), false).Advisory).toBeNull();
    expect(cardUpdate(broken({ enabled: false }), false).Advisory).toBeNull();
  });

  it("offers Update now when T3 Code runs the installer itself, with no command to copy", () => {
    const managed = provider("codex", "codex", behind(null as never));
    expect(cardUpdate(managed, false)).toMatchObject({
      Advisory: { Title: "Update available", UpdateCommand: null },
      Action: { Label: "Update now", TargetVersion: null },
    });
    expect(oneClickUpdates([managed])).toEqual([
      { Driver: "codex", InstanceId: "codex", Name: "Codex" },
    ]);
    expect(oneClickUpdates([managed, provider("codex_2", "codex", behind("npm i"))])).toEqual([]);
  });

  it("has nothing to offer a current provider", () => {
    expect(cardUpdate(provider("codex", "codex"), false)).toMatchObject({
      Advisory: null,
      Action: null,
    });
  });
});

describe("the sidebar's update pill", () => {
  const none = new Set<string>();

  it("shows a running update, then its result, but not a result from before the client looked", () => {
    expect(
      providerUpdatePill([provider("codex", "codex", updateState("queued", null))], CHECKED, none),
    ).toMatchObject({ Tone: "loading", Title: "Updating Codex", Dismissible: false });
    const before = "2026-12-09T09:00:00.000Z";
    expect(
      providerUpdatePill(
        [provider("codex", "codex", updateState("succeeded", before))],
        CHECKED,
        none,
      ),
    ).toBeNull();
    const after = "2026-12-09T10:05:00.000Z";
    expect(
      providerUpdatePill(
        [provider("codex", "codex", { ...updateState("succeeded", after), version: "1.1.0" })],
        CHECKED,
        none,
      ),
    ).toMatchObject({
      Tone: "success",
      Title: "Codex updated: v1.1.0",
      Description: "New sessions will use the updated provider.",
      DismissAfterMs: 3000,
    });
  });

  it("shows the newest finished result, and drops a dismissed one until the status changes", () => {
    const providers = [
      provider("codex", "codex", updateState("failed", "2026-12-09T10:01:00.000Z", "npm exited 1")),
      provider("claudeAgent", "claudeAgent", updateState("unchanged", "2026-12-09T10:02:00.000Z")),
    ];
    const newest = providerUpdatePill(providers, CHECKED, none);
    expect(newest).toMatchObject({ Tone: "warning", Title: "Claude still needs an update" });
    const next = providerUpdatePill(providers, CHECKED, new Set(newest!.DismissKeys));
    expect(next).toMatchObject({
      Tone: "error",
      Title: "Codex update failed",
      Description: "npm exited 1",
      Dismissible: true,
    });
  });
});

describe("the toast after Update all", () => {
  const codex = { Driver: "codex", InstanceId: "codex", Name: "Codex" };
  const claude = { Driver: "claudeAgent", InstanceId: "claudeAgent", Name: "Claude" };

  it("reports success, or each failure with its machine, including an update that didn't finish", () => {
    expect(
      providerUpdateToast(
        [
          {
            ...codex,
            Providers: [provider("codex", "codex", updateState("succeeded", CHECKED))],
          },
        ],
        "Desk",
      ),
    ).toEqual({
      Kind: "success",
      Title: "Provider updated",
      Description: "New sessions will use the updated provider.",
    });
    expect(
      providerUpdateToast(
        [
          { ...codex, Error: "Permission denied" },
          {
            ...claude,
            Providers: [provider("claudeAgent", "claudeAgent", updateState("unchanged", CHECKED))],
          },
        ],
        "Desk",
      ),
    ).toEqual({
      Kind: "error",
      Title: "Provider updates failed",
      Description:
        "Desk · Codex: Permission denied\nDesk · Claude: Provider update did not finish.",
    });
  });
});
