import {
  EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  collectProviderUsageLimits,
  displayLimitWindows,
  hubRoutes,
  instanceHubs,
  type LimitPace,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  sortUsageWindows,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { groupBy } from "effect/Array";

import { type ITimestampFormat, upcomingTimestamp } from "./timestamps";

export type IUsageTone = "error" | "warning" | null;

type IThreadLimits =
  | { Kind: "instance"; Limits: ServerProviderUsageLimits }
  | { Kind: "pool"; Windows: readonly LimitPoolWindow[] };

export interface IThreadLimitsInput {
  InstanceId: string | null;
  Model: string | null;
  Providers: readonly ServerProvider[];
  Sources: UsageLimitSourceSnapshots;
  Now: number;
}

// Follows resolveThreadDetailsLimits in apps/web/src/components/chat/ThreadDetailsUsage.logic.ts.
export function threadLimits(input: IThreadLimitsInput): IThreadLimits | null {
  const { Providers: providers, Sources: sources, Model: model, Now: now } = input;
  const provider = providers.find((entry) => entry.instanceId === input.InstanceId);
  if (provider === undefined) return null;
  const report = collectProviderUsageLimits(provider.instanceId, providers, sources, now, model);
  // The report keeps one instance per login, so any other entry in it may be a different login's.
  const own =
    report?.accounts.find((entry) => entry.instanceId === provider.instanceId)?.limits ??
    (provider.usageLimits && {
      ...provider.usageLimits,
      windows: sortUsageWindows(provider.driver, provider.usageLimits.windows),
    });
  if (!own) return null;
  const hubs = instanceHubs(provider, sources);
  if (limitsNotice(own) === null || hubs.length === 0) return { Kind: "instance", Limits: own };
  // An instance sent to a hub reads no limits of its own; its hub pools the accounts it spends.
  return hubPool(provider.driver, model, providers, hubs, now) ?? { Kind: "instance", Limits: own };
}

function hubPool(
  driver: ServerProvider["driver"],
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): IThreadLimits | null {
  const routes = hubRoutes(sources, driver, model);
  const routed = sources.map((source) => ({
    ...source,
    accounts: source.accounts.filter(routes),
  }));
  const readable = routed
    .flatMap((source) => source.accounts)
    .filter((account) => limitsNotice(account.usageLimits) === null);
  if (readable.length === 0) return null;
  // A signed-in login joins the pool only as a fresher reading of an account the hub routes to.
  const signedIn = providers.filter((provider) =>
    readable.some(
      (account) =>
        account.driver === provider.driver &&
        account.workspaceId === provider.auth.workspaceId &&
        account.email !== undefined &&
        account.email.toLowerCase() === provider.auth.email?.toLowerCase(),
    ),
  );
  const presentations = new Map([
    [
      EnvironmentId.make("thread-details"),
      {
        entry: { target: { label: "" } },
        serverConfig: { providers: signedIn, usageLimitSources: routed },
      },
    ],
  ]);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  return pools.length > 0 ? { Kind: "pool", Windows: pools.flatMap(displayLimitWindows) } : null;
}

// Follows resolveThreadHttpQuotas in ThreadDetailsUsage.logic.ts.
export function threadQuotas(instanceId: string | null, sources: UsageLimitSourceSnapshots) {
  if (instanceId === null) return [];
  return sources.flatMap((source) =>
    source.kind === "http"
      ? (source.quotaAccounts ?? []).flatMap((account) =>
          account.providerInstanceId === (instanceId as ProviderInstanceId)
            ? account.windows.map((window) => ({
                Key: JSON.stringify([source.id, account.id, window.id]),
                AccountLabel: account.label,
                Window: window,
              }))
            : [],
        )
      : [],
  );
}

export function nextPoolReset(window: LimitPoolWindow, now: number) {
  const pooled = window.members.length > 1;
  return (
    window.resets.find((reset) => reset.at > now && (!pooled || reset.restoresPercent > 0)) ?? null
  );
}

export function poolSources(window: Pick<LimitPoolWindow, "members">) {
  const hubs = window.members.flatMap(({ account }) =>
    account.environments.length === 0 && account.sourceLabel ? [account.sourceLabel] : [],
  );
  const signedIn = window.members.some(({ account }) => account.environments.length > 0);
  return { Hubs: [...new Set(hubs)], SignedIn: signedIn };
}

// Follows limitTone in apps/web/src/components/chat/ThreadDetailsUsage.tsx.
function toneOf(left: number, ahead: boolean): IUsageTone {
  if (left <= 10) return "error";
  return left <= 20 || ahead ? "warning" : null;
}

// Follows limitReading in ThreadDetailsUsage.tsx.
export function limitReading(
  window: ServerProviderUsageWindow | LimitPoolWindow,
  now: number,
  showUsed: boolean,
) {
  const pool = "members" in window ? window : null;
  const weeklyMembers =
    pool?.kind === "weekly" && pool.columns.length > 1
      ? pool.columns.filter((column) => column.window !== null)
      : null;
  let left = "members" in window ? window.remainingPercent : remainingPercent(window);
  if (weeklyMembers !== null) {
    // The Usage page weights some plans by capacity. Here each reporting account counts once.
    const used = weeklyMembers.reduce((sum, member) => sum + member.window.usedPercent, 0);
    left = Math.round(100 - used / weeklyMembers.length);
  }
  const timeLeft =
    "members" in window ? window.paceRemainingPercent : paceRemainingPercent(window, now);
  const pace = "members" in window ? window.pace : paceOf(window, now);
  const next = pool && nextPoolReset(pool, now);
  // A pooled limit can be ahead on average but refill before it runs out.
  const untilReset = pool ? next && paceRemainingPercent(next.member.window, now) : timeLeft;
  const ahead =
    pace === "ahead" && left > 0 && untilReset !== null && left < untilReset && untilReset < 100;
  return {
    Window: window,
    Pool: pool,
    WeeklyMembers: weeklyMembers,
    Left: left,
    Displayed: usageLimitDisplayPercent(left, showUsed),
    Pace: pace,
    TimeLeft: timeLeft,
    Next: next,
    Ahead: ahead,
    Tone: toneOf(left, ahead),
  };
}

export type ILimitReading = ReturnType<typeof limitReading>;

export interface ILimitRow {
  Key: string;
  Reading: ILimitReading;
  /** One account of a pool's weekly limit, which lists its accounts apart. */
  Member: LimitPoolMember | null;
}

export interface ILimitGroup {
  Key: string;
  Driver: string | undefined;
  AccountLabel: string | undefined;
  /** The accounts a hub pools, 1 for the instance's own limits. */
  Accounts: number;
  Pooled: boolean;
  Weekly: ILimitReading | null;
  /** What the folded group shows of its limits, and how many more it has. */
  Summary: readonly { Key: string; Reading: ILimitReading }[];
  Overflow: number;
  Rows: readonly ILimitRow[];
}

export interface ILimitGroups {
  NeedsAccess: boolean;
  /** Why the instance has no limits to show. */
  Notice: string | null;
  Groups: readonly ILimitGroup[];
}

/** The limits rows, or null when nothing is known of the thread's provider. */
export function limitGroups(input: IThreadLimitsInput, showUsed: boolean): ILimitGroups | null {
  const now = input.Now;
  const resolved = threadLimits(input);
  const quotas = threadQuotas(input.InstanceId, input.Sources);
  if (resolved === null && quotas.length === 0) return null;
  const driver = input.Providers.find((entry) => entry.instanceId === input.InstanceId)?.driver;
  const limits = resolved?.Kind === "instance" ? resolved.Limits : null;
  const notice = limits === null ? null : limitsNotice(limits);
  const windows: readonly (ServerProviderUsageWindow | LimitPoolWindow)[] =
    resolved?.Kind === "pool" ? resolved.Windows : notice === null ? (limits?.windows ?? []) : [];
  const rows = [
    ...windows.map((window) => ({
      Key: `${window.kind}:${window.id}`,
      Window: window,
      AccountLabel: undefined as string | undefined,
      Driver: "members" in window ? window.members[0]?.account.driver : driver,
    })),
    ...quotas.map((quota) => ({ ...quota, Driver: driver })),
  ];
  const grouped = groupBy(rows, (row) => JSON.stringify([row.Driver, row.AccountLabel]));
  return {
    NeedsAccess: limits?.needsUsageAccess === true,
    Notice: quotas.length === 0 ? notice : null,
    Groups: Object.entries(grouped).map(([key, group]) => limitGroup(key, group, now, showUsed)),
  };
}

function limitGroup(
  key: string,
  group: readonly {
    Key: string;
    Window: ServerProviderUsageWindow | LimitPoolWindow;
    AccountLabel: string | undefined;
    Driver: ServerProvider["driver"] | undefined;
  }[],
  now: number,
  showUsed: boolean,
): ILimitGroup {
  const { Driver: driver, AccountLabel: accountLabel, Window: first } = group[0]!;
  const limits = group.map((row) => ({
    Key: row.Key,
    Reading: limitReading(row.Window, now, showUsed),
  }));
  // Only native Claude windows use seven_day to distinguish the general allowance.
  const weeklies = limits.filter(
    ({ Reading }) =>
      Reading.Window.kind === "weekly" &&
      (accountLabel !== undefined || driver !== "claudeAgent" || Reading.Window.id === "seven_day"),
  );
  const weekly = weeklies[0];
  const summary = weekly !== undefined ? [weekly] : limits.length > 3 ? limits.slice(0, 2) : limits;
  return {
    Key: key,
    Driver: driver,
    AccountLabel: accountLabel,
    Accounts: "members" in first ? first.columns.length : 1,
    Pooled: "members" in first,
    Weekly: weekly?.Reading ?? null,
    Summary: summary,
    Overflow: (weekly === undefined ? limits : weeklies).length - summary.length,
    Rows: limits.flatMap(({ Key, Reading }): ILimitRow[] =>
      Reading.WeeklyMembers === null
        ? [{ Key, Reading, Member: null }]
        : Reading.WeeklyMembers.map((member) => ({
            Key: JSON.stringify([Key, member.account.key]),
            Reading: limitReading(member.window, now, showUsed),
            Member: member,
          })),
    ),
  };
}

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: "Ahead of pace",
  on: "On pace",
  under: "Under pace",
};

// Follows accountInitials in apps/web/src/components/usage/UsageLimitsPooled.tsx.
export function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

export interface ILimitCopy {
  Title: string;
  /** The tip's lines under the title. */
  Details: string[];
  Label: string;
  /** An account named only by its email, shown as its initials. */
  Email: string | null;
  Name: string | null;
}

/** A limit's tip and accessible name, as LimitRow in ThreadDetailsUsage.tsx words them. */
export function limitCopy(
  row: ILimitRow,
  accountLabel: string | undefined,
  now: number,
  showUsed: boolean,
  format: ITimestampFormat,
): ILimitCopy {
  const { Window: window, Pool: pool, Pace: pace, TimeLeft: timeLeft, Next: next } = row.Reading;
  const accounts = pool?.members.length ?? 1;
  const from = row.Member ? poolSources({ members: [row.Member] }) : pool && poolSources(pool);
  const name = row.Member?.account.displayName ?? row.Member?.account.email ?? null;
  const email = name?.includes("@") === true ? name : null;
  const sources =
    from === null ? [] : [...from.Hubs, ...(from.SignedIn ? ["Signed-in accounts"] : [])];
  const resetsAt = "members" in window ? next?.member.window.resetsAt : window.resetsAt;
  const resetsIn = resetsAt == null ? Number.NaN : Date.parse(resetsAt) - now;
  const timing: string[] = [];
  if (pace !== null && timeLeft !== null)
    timing.push(`${PACE_LABEL[pace]} · ${timeLeft}% of the window left`);
  if (resetsAt != null && resetsIn > 0) {
    const time = upcomingTimestamp(resetsAt, now, format);
    timing.push(
      accounts > 1 && next !== null
        ? `+${next.restoresPercent}% in ${formatDuration(resetsIn)} · ${time}`
        : `Resets in ${formatDuration(resetsIn)} · ${time}`,
    );
  }
  if (sources.length > 0) timing.push(`From ${sources.join(", ")}`);
  const account = email === null ? (name ?? accountLabel) : `Account ${accountInitials(email)}`;
  const amount = showUsed ? `${row.Reading.Displayed}% used` : `${row.Reading.Left}% left`;
  const title =
    accounts > 1
      ? `${window.label}: ${amount} across ${accounts} accounts`
      : `${window.label}: ${amount}`;
  return {
    Title: title,
    Details: account ? [account, ...timing] : timing,
    Label: [title, ...timing, ...(account ? [account] : [])].join(". "),
    Email: email,
    Name: name,
  };
}
