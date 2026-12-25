import { defaultInstanceIdForDriver, PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";

import type { IWireServerConfig } from "./Infrastructure/settings";

export type IWireProvider = IWireServerConfig["providers"][number];

const displayName = (provider: Pick<IWireProvider, "driver">) =>
  PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;

const formatVersion = (value: string) => (value.startsWith("v") ? value : `v${value}`);

// Follows getProviderVersionLabel in apps/web/src/components/settings/providerStatus.ts.
export function providerVersionLabel(version: string | null | undefined): string | null {
  if (!version) return null;
  const antigravity = /^agy_acp_server_(\d{4})(\d{2})(\d{2})_\d+(?:_(\w+))?$/.exec(version);
  if (antigravity) {
    const [, year, month, day, candidate] = antigravity;
    return `${year}-${month}-${day}${candidate ? ` ${candidate}` : ""}`;
  }
  return /^\d/.test(version) ? `v${version}` : version;
}

const COMPATIBILITY_TITLES = {
  graceful: "Limited support",
  unsupported: "Unsupported version",
  broken: "Incompatible version",
} as const;

export interface IVersionAdvisory {
  Title: string;
  Detail: string;
  UpdateCommand: string | null;
  Strong: boolean;
  /** The recommended version to install, in place of the latest. */
  TargetVersion: string | null;
  /** The provider's version is the problem, not just behind. */
  Warning: boolean;
}

// Follows getProviderVersionAdvisoryPresentation in providerStatus.ts.
export function versionAdvisory(provider: IWireProvider): IVersionAdvisory | null {
  const advisory = provider.versionAdvisory;
  const compatibility = provider.enabled ? provider.compatibilityAdvisory : undefined;
  const latestIsIncompatible =
    compatibility?.latestVersionStatus === "broken" ||
    compatibility?.latestVersionStatus === "unsupported";
  if (
    compatibility &&
    (compatibility.status === "graceful" ||
      compatibility.status === "unsupported" ||
      compatibility.status === "broken")
  ) {
    const targetVersion = compatibility.recommendedVersion;
    const recommendation =
      providerVersionLabel(targetVersion) ?? compatibility.recommendedRange ?? null;
    return {
      Title: COMPATIBILITY_TITLES[compatibility.status],
      Detail:
        compatibility.message ??
        (recommendation ? `Use ${recommendation} for full support.` : "Update for full support."),
      UpdateCommand:
        targetVersion || latestIsIncompatible || advisory?.status === "current"
          ? null
          : (advisory?.updateCommand ?? null),
      Strong: compatibility.status !== "graceful",
      TargetVersion: targetVersion,
      Warning: true,
    };
  }
  if (!advisory || advisory.status !== "behind_latest" || latestIsIncompatible) return null;
  const versionLabel = providerVersionLabel(advisory.latestVersion);
  return {
    Title: "Update available",
    Detail:
      advisory.message ??
      (versionLabel
        ? `Update available: install ${versionLabel}.`
        : "Update available: install the latest provider version."),
    UpdateCommand: advisory.updateCommand,
    Strong: false,
    TargetVersion: null,
    Warning: false,
  };
}

// Follows apps/web/src/components/ProviderUpdateLaunchNotification.logic.ts from here down.

const latestIsIncompatible = (provider: IWireProvider) =>
  provider.compatibilityAdvisory?.latestVersionStatus === "broken" ||
  provider.compatibilityAdvisory?.latestVersionStatus === "unsupported";

export const isProviderUpdateCandidate = (provider: IWireProvider) =>
  provider.enabled &&
  !latestIsIncompatible(provider) &&
  provider.versionAdvisory?.status === "behind_latest" &&
  provider.versionAdvisory.latestVersion !== null;

export const isProviderUpdateActive = (provider: Pick<IWireProvider, "updateState">) =>
  provider.updateState?.status === "queued" || provider.updateState?.status === "running";

/**
 * The card's Update now: a provider the server can update to its latest version itself. A null
 * command is an installer T3 Code runs itself, such as a managed runtime's.
 */
export const canUpdateFromSettings = (provider: IWireProvider) =>
  provider.enabled &&
  !latestIsIncompatible(provider) &&
  provider.versionAdvisory?.status === "behind_latest" &&
  provider.versionAdvisory.canUpdate === true;

// npm can install a launcher without its platform package; the launcher then reports this.
const MISSING_PLATFORM_PACKAGE = "Missing optional dependency";

// Follows getProviderReinstallCommand in apps/web/src/components/settings/providerStatus.ts.
export function reinstallCommand(provider: IWireProvider): string | null {
  const advisory = provider.versionAdvisory;
  if (
    !provider.installed ||
    provider.status !== "error" ||
    provider.version ||
    !provider.message?.includes(MISSING_PLATFORM_PACKAGE) ||
    latestIsIncompatible(provider) ||
    advisory?.canUpdate !== true ||
    !advisory.updateCommand
  ) {
    return null;
  }
  return advisory.updateCommand;
}

/** The card's Install {version}: the compatibility advisory's recommended version. */
export const canInstallRecommended = (provider: IWireProvider) =>
  Boolean(provider.compatibilityAdvisory?.message) &&
  Boolean(provider.compatibilityAdvisory?.recommendedVersion) &&
  provider.versionAdvisory?.canInstallVersion === true;

function chooseRepresentative(current: IWireProvider | undefined, candidate: IWireProvider) {
  if (!current) return candidate;
  const defaultInstanceId = defaultInstanceIdForDriver(candidate.driver);
  if (candidate.instanceId === defaultInstanceId) return candidate;
  if (current.instanceId === defaultInstanceId) return current;
  return candidate.checkedAt.localeCompare(current.checkedAt) >= 0 ? candidate : current;
}

function dedupeByDriver(providers: readonly IWireProvider[]): IWireProvider[] {
  const byDriver = new Map<string, IWireProvider>();
  for (const provider of providers) {
    byDriver.set(provider.driver, chooseRepresentative(byDriver.get(provider.driver), provider));
  }
  return [...byDriver.values()];
}

function hasOneClickUpdate(candidate: IWireProvider, providers: readonly IWireProvider[]) {
  if (candidate.versionAdvisory?.canUpdate !== true) return false;
  const commands = new Set<string | null>();
  for (const provider of providers) {
    if (provider.driver !== candidate.driver || !isProviderUpdateCandidate(provider)) continue;
    const advisory = provider.versionAdvisory;
    if (advisory?.canUpdate !== true) return false;
    commands.add(advisory.updateCommand);
  }
  return commands.size === 1;
}

export interface IProviderUpdateTarget {
  Driver: string;
  InstanceId: string;
  Name: string;
}

// Follows useProviderUpdates in apps/web/src/components/ProviderUpdatesAction.tsx: one update per
// driver, skipped while it runs or when its instances would need different commands.
export function oneClickUpdates(providers: readonly IWireProvider[]): IProviderUpdateTarget[] {
  return dedupeByDriver(providers.filter(isProviderUpdateCandidate))
    .filter(
      (candidate) => !isProviderUpdateActive(candidate) && hasOneClickUpdate(candidate, providers),
    )
    .map((candidate) => ({
      Driver: candidate.driver,
      InstanceId: candidate.instanceId,
      Name: displayName(candidate),
    }));
}

// Only OpenCode reports an installed CLI apart from a running external server.
export function restartNotice(
  provider: Pick<IWireProvider, "version" | "installedVersion" | "updateState">,
): string | null {
  return provider.updateState?.status === "succeeded" &&
    provider.installedVersion != null &&
    provider.version != null &&
    provider.installedVersion !== provider.version
    ? provider.updateState.message
    : null;
}

const plural = (count: number, one: string, other: string) => (count === 1 ? one : other);

function formatList(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

const updatedDescription = (count: number) =>
  `New sessions will use the updated ${plural(count, "provider", "providers")}.`;

/** What one update's reply, or its failure, said. */
export type IProviderUpdateRun = IProviderUpdateTarget &
  ({ Providers: IWireProvider[] } | { Error: string });

type IRunOutcome =
  | { Status: "updated"; Message: string | null }
  | { Status: "failed"; Line: string };

function runOutcome(run: IProviderUpdateRun, machine: string): IRunOutcome {
  const label = `${machine} · ${run.Name}`;
  if ("Error" in run) return { Status: "failed", Line: `${label}: ${run.Error}` };
  const provider = run.Providers.find((candidate) => candidate.instanceId === run.InstanceId);
  const notice = provider ? restartNotice(provider) : null;
  return provider?.updateState?.status === "succeeded"
    ? { Status: "updated", Message: notice ? `${label}: ${notice}` : null }
    : {
        Status: "failed",
        Line: `${label}: ${provider?.updateState?.message ?? "Provider update did not finish."}`,
      };
}

export interface IUpdateToast {
  Kind: "success" | "error";
  Title: string;
  Description: string;
}

// Follows getProviderUpdateRunToastView.
export function providerUpdateToast(
  runs: readonly IProviderUpdateRun[],
  machine: string,
): IUpdateToast | null {
  if (runs.length === 0) return null;
  const outcomes = runs.map((run) => runOutcome(run, machine));
  const failures = outcomes.flatMap((outcome) =>
    outcome.Status === "failed" ? [outcome.Line] : [],
  );
  const messages = [
    ...new Set(
      outcomes.flatMap((outcome) =>
        outcome.Status === "updated" && outcome.Message ? [outcome.Message] : [],
      ),
    ),
  ];
  if (failures.length === 0) {
    return {
      Kind: "success",
      Title: runs.length === 1 ? "Provider updated" : `${runs.length} providers updated`,
      Description: messages.join("\n") || updatedDescription(runs.length),
    };
  }
  return {
    Kind: "error",
    Title:
      failures.length < runs.length
        ? `${failures.length} of ${runs.length} provider updates failed`
        : runs.length === 1
          ? "Provider update failed"
          : "Provider updates failed",
    Description: [...failures, ...messages].join("\n"),
  };
}

// Follows updateTargetsSentence in apps/web/src/components/sidebar/updateEverything.logic.ts,
// for a run that updates providers only.
export const updateProvidersSummary = (count: number) =>
  `Update ${count} ${plural(count, "provider", "providers")}`;

export type IPillTone = "loading" | "warning" | "error" | "success";

export interface IProviderUpdatePill {
  Key: string;
  Tone: IPillTone;
  Title: string;
  Description: string;
  Dismissible: boolean;
  DismissAfterMs: number | null;
  DismissKeys: string[];
}

export const PROVIDER_UPDATE_SUCCESS_VISIBLE_MS = 3_000;

const finishedAt = (provider: IWireProvider) => provider.updateState?.finishedAt ?? null;

function isRecentTerminal(provider: IWireProvider, visibleAfter: string | undefined) {
  const status = provider.updateState?.status;
  if (status !== "failed" && status !== "unchanged" && status !== "succeeded") return false;
  if (visibleAfter === undefined) return true;
  const finished = finishedAt(provider);
  return finished !== null && finished >= visibleAfter;
}

const terminalKey = (provider: IWireProvider) =>
  `${provider.updateState?.status}:${provider.driver}:${provider.updateState?.finishedAt ?? "pending"}:${provider.updateState?.message ?? ""}`;

function terminalIdentity(providers: readonly IWireProvider[]) {
  const keys = providers.map(terminalKey).toSorted();
  return { Key: keys.join("|"), DismissKeys: keys };
}

/** Each driver's latest finished instance, so an older default-instance result can't hide it. */
function latestTerminalByDriver(providers: readonly IWireProvider[]) {
  const byDriver = new Map<string, IWireProvider>();
  for (const provider of providers) {
    const current = byDriver.get(provider.driver);
    if (!current || (finishedAt(provider) ?? "") >= (finishedAt(current) ?? "")) {
      byDriver.set(provider.driver, provider);
    }
  }
  return [...byDriver.values()];
}

const latestFinished = (providers: readonly IWireProvider[]) =>
  providers.reduce<string>((latest, provider) => {
    const finished = finishedAt(provider) ?? "";
    return finished > latest ? finished : latest;
  }, "");

function failedTitle(provider: IWireProvider) {
  const attempted = provider.versionAdvisory?.latestVersion;
  return attempted
    ? `${displayName(provider)} ${formatVersion(attempted)} update failed`
    : `${displayName(provider)} update failed`;
}

function updatedTitle(provider: IWireProvider) {
  const version = provider.installedVersion ?? provider.version;
  return version
    ? `${displayName(provider)} updated: ${formatVersion(version)}`
    : `${displayName(provider)} updated`;
}

// Follows getProviderUpdateSidebarPillView. `visibleAfter` hides results that finished before the
// client first saw the providers, and `dismissed` holds the keys of results dismissed since.
export function providerUpdatePill(
  providers: readonly IWireProvider[],
  visibleAfter: string | undefined,
  dismissed: ReadonlySet<string>,
): IProviderUpdatePill | null {
  // Update state is per instance, so filter before deduplicating drivers.
  const active = dedupeByDriver(providers.filter(isProviderUpdateActive));
  if (active.length > 0) {
    const names = formatList(active.map(displayName));
    return {
      Key: `loading:${active
        .map((provider) => `${provider.driver}:${provider.updateState?.status ?? "idle"}`)
        .toSorted()
        .join("|")}`,
      Tone: "loading",
      Title:
        active.length === 1
          ? `Updating ${displayName(active[0]!)}`
          : `Updating ${active.length} providers`,
      Description:
        active.length === 1 ? `${names} update in progress.` : `${names} updates are in progress.`,
      Dismissible: false,
      DismissAfterMs: null,
      DismissKeys: [],
    };
  }

  const recent = latestTerminalByDriver(
    providers.filter((provider) => isRecentTerminal(provider, visibleAfter)),
  ).filter((provider) => !dismissed.has(terminalKey(provider)));
  const withStatus = (status: string) =>
    recent.filter((provider) => provider.updateState?.status === status);
  const candidates: Array<{ Pill: IProviderUpdatePill; FinishedAt: string }> = [];

  const failed = withStatus("failed");
  if (failed.length > 0) {
    const only = failed.length === 1 ? failed[0]! : null;
    candidates.push({
      FinishedAt: latestFinished(failed),
      Pill: {
        ...terminalIdentity(failed),
        Tone: "error",
        Title: only ? failedTitle(only) : `${failed.length} provider updates failed`,
        Description:
          only?.updateState?.message ??
          `${formatList(failed.map(displayName))} failed to update. Check provider settings for details.`,
        Dismissible: true,
        DismissAfterMs: null,
      },
    });
  }

  const unchanged = withStatus("unchanged");
  if (unchanged.length > 0) {
    const names = formatList(unchanged.map(displayName));
    candidates.push({
      FinishedAt: latestFinished(unchanged),
      Pill: {
        ...terminalIdentity(unchanged),
        Tone: "warning",
        Title:
          unchanged.length === 1
            ? `${displayName(unchanged[0]!)} still needs an update`
            : `${unchanged.length} providers still need updates`,
        Description: `${names} still ${unchanged.length === 1 ? "appears" : "appear"} outdated. Review provider settings for details.`,
        Dismissible: true,
        DismissAfterMs: null,
      },
    });
  }

  const succeeded = withStatus("succeeded");
  if (succeeded.length > 0) {
    const notices = [...new Set(succeeded.map(restartNotice).filter(Boolean))];
    candidates.push({
      FinishedAt: latestFinished(succeeded),
      Pill: {
        ...terminalIdentity(succeeded),
        Tone: "success",
        Title:
          succeeded.length === 1
            ? updatedTitle(succeeded[0]!)
            : `${succeeded.length} providers updated`,
        Description: notices.join("\n") || updatedDescription(succeeded.length),
        Dismissible: false,
        DismissAfterMs: PROVIDER_UPDATE_SUCCESS_VISIBLE_MS,
      },
    });
  }

  return (
    candidates.toSorted((left, right) => right.FinishedAt.localeCompare(left.FinishedAt)).at(0)
      ?.Pill ?? null
  );
}

/** The latest time any provider was checked: results that finished before it are old news. */
export const latestCheckedAt = (providers: readonly Pick<IWireProvider, "checkedAt">[]) =>
  providers.reduce<string | undefined>(
    (latest, provider) =>
      latest === undefined || provider.checkedAt > latest ? provider.checkedAt : latest,
    undefined,
  );

export interface ICardUpdate {
  Advisory: IVersionAdvisory | null;
  /** Shown while an update is starting or running. */
  Progress: string | null;
  /** The last update's failure, or why it changed nothing. */
  Problem: string | null;
  RestartNotice: string | null;
  /** The card's update button: the latest version, or the recommended one. */
  Action: { Label: string; TargetVersion: string | null } | null;
}

// Follows ProviderInstanceCard.tsx and ProviderInstanceRow in ProviderSettingsPanel.tsx.
export function cardUpdate(provider: IWireProvider, dispatching: boolean): ICardUpdate {
  const update = versionAdvisory(provider);
  const reinstall = provider.enabled && update === null ? reinstallCommand(provider) : null;
  const advisory: IVersionAdvisory | null =
    reinstall === null
      ? update
      : {
          Title: "Reinstall needed",
          Detail: "This installation is missing files it needs to start. Reinstall it to fix it.",
          UpdateCommand: reinstall,
          Strong: true,
          TargetVersion: null,
          Warning: true,
        };
  const updating = dispatching || isProviderUpdateActive(provider);
  const state = provider.updateState;
  const recommended = provider.compatibilityAdvisory?.recommendedVersion ?? null;
  const action = advisory?.TargetVersion
    ? canInstallRecommended(provider) && recommended !== null
      ? {
          Label: `Install ${providerVersionLabel(recommended) ?? recommended}`,
          TargetVersion: recommended,
        }
      : null
    : reinstall !== null
      ? { Label: "Reinstall", TargetVersion: null }
      : canUpdateFromSettings(provider)
        ? { Label: "Update now", TargetVersion: null }
        : null;
  return {
    Advisory: advisory,
    Progress: updating
      ? ((isProviderUpdateActive(provider) ? state?.message : null) ?? "Starting update")
      : null,
    Problem:
      !updating && (state?.status === "failed" || state?.status === "unchanged")
        ? state.message
        : null,
    RestartNotice: provider.enabled && !updating ? restartNotice(provider) : null,
    Action: action,
  };
}

export function hasVersionDetail(provider: IWireProvider): boolean {
  const update = cardUpdate(provider, false);
  return (
    update.Advisory !== null ||
    update.Progress !== null ||
    update.Problem !== null ||
    update.RestartNotice !== null
  );
}
