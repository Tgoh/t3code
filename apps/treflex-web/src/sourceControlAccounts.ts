// Follows apps/web/src/components/settings/SourceControlAccountSettings.logic.ts.
import {
  type HostCredentialSettings,
  hostAccountsFor,
  sourceControlClients,
} from "@t3tools/client-runtime/source-control-clients";
import { type RepositoryIdentity, SourceControlProviderKind } from "@t3tools/contracts";

import type { ILogin } from "./sourceControlDiscovery";

type IHosts = HostCredentialSettings["hosts"];
type IHostChoice = IHosts[string] | undefined;
type IRules = Readonly<Record<string, string>>;
export type IRuleKind = "owner" | "repository";

export interface IHostLogins {
  Host: string;
  /** The login the host's command line tool uses by itself. */
  Active: string | null;
  Selectable: string[];
  Broken: ILogin[];
  /** A token variable on the server that wins over any login chosen here. */
  EnvironmentVariable: string | null;
}

/** Each discovered host's logins, then every other host that still has saved overrides to clear. */
export function hostLogins(logins: readonly ILogin[], hosts: IHosts): IHostLogins[] {
  const found = [...new Set(logins.map((login) => login.host))].map((host): IHostLogins => {
    const own = logins.filter((login) => login.host === host);
    const stored = own.filter((login) => login.environmentVariable === undefined);
    const usable = stored.filter((login) => login.authenticated);
    return {
      Host: host,
      Active: (usable.find((login) => login.active) ?? usable[0])?.account ?? null,
      Selectable: usable.map((login) => login.account),
      Broken: stored.filter((login) => !login.authenticated),
      EnvironmentVariable:
        own.find((login) => login.environmentVariable)?.environmentVariable ?? null,
    };
  });
  const saved = Object.entries(hosts)
    .filter(
      ([host, choice]) =>
        !found.some((group) => group.Host === host) &&
        (hasRules(choice.owners) || hasRules(choice.repositories)),
    )
    .map(([host]): IHostLogins => ({
      Host: host,
      Active: null,
      Selectable: [],
      Broken: [],
      EnvironmentVariable: null,
    }));
  return [...found, ...saved];
}

const hasRules = (rules: IRules | undefined): rules is IRules =>
  rules !== undefined && Object.keys(rules).length > 0;

export interface IHostChange {
  enabled?: boolean;
  /** Null follows the command line tool's own login. */
  account?: string | null;
  owners?: IRules;
  repositories?: IRules;
}

/** Every host's choices with one host's changed; a host left at the defaults is dropped. */
export function changedHosts(current: IHosts, host: string, change: IHostChange): IHosts {
  const previous = current[host];
  const enabled = change.enabled ?? previous?.enabled ?? true;
  const account = change.account === undefined ? previous?.account : (change.account ?? undefined);
  const owners = change.owners ?? previous?.owners;
  const repositories = change.repositories ?? previous?.repositories;
  const { [host]: _replaced, ...rest } = current;
  if (enabled && account === undefined && !hasRules(owners) && !hasRules(repositories)) return rest;
  return {
    ...rest,
    [host]: {
      enabled,
      ...(account === undefined ? {} : { account }),
      ...(hasRules(owners) ? { owners } : {}),
      ...(hasRules(repositories) ? { repositories } : {}),
    },
  };
}

/** The change that sets an owner's or repository's login, or clears it with null. */
export function ruleChange(
  choice: IHostChoice,
  kind: IRuleKind,
  name: string,
  account: string | null,
): IHostChange {
  const key = name.trim().toLowerCase();
  const { [key]: _replaced, ...rest } =
    (kind === "owner" ? choice?.owners : choice?.repositories) ?? {};
  const rules = account === null ? rest : { ...rest, [key]: account };
  return kind === "owner" ? { owners: rules } : { repositories: rules };
}

const sorted = (values: Iterable<string>) =>
  [...values].toSorted((left, right) => left.localeCompare(right));

export interface IRule {
  Kind: IRuleKind;
  Name: string;
  Account: string;
}

/** The saved overrides on a host, owners first. */
export function hostRules(choice: IHostChoice): IRule[] {
  const entries = (kind: IRuleKind, rules: IRules | undefined) =>
    sorted(Object.keys(rules ?? {})).map((name): IRule => ({
      Kind: kind,
      Name: name,
      Account: rules![name]!,
    }));
  return [...entries("owner", choice?.owners), ...entries("repository", choice?.repositories)];
}

/** The owners and repositories of the projects on `host` that have no override yet. */
export function ruleCandidates(
  kind: string,
  host: string,
  identities: ReadonlyArray<RepositoryIdentity | null | undefined>,
  choice: IHostChoice,
): { Owners: string[]; Repositories: string[] } {
  const provider = SourceControlProviderKind.make(kind);
  const owners = new Set<string>();
  const repositories = new Set<string>();
  for (const identity of identities) {
    const owner = identity?.owner?.trim().toLowerCase();
    const name = identity?.name?.trim().toLowerCase();
    if (!identity || identity.provider !== provider || !owner || !name) continue;
    if (sourceControlClients.changeRequestHost(identity, provider) !== host) continue;
    const repository = `${owner}/${name}`;
    if (!Object.hasOwn(choice?.owners ?? {}, owner)) owners.add(owner);
    if (!Object.hasOwn(choice?.repositories ?? {}, repository)) repositories.add(repository);
  }
  return { Owners: sorted(owners), Repositories: sorted(repositories) };
}

/** The login a new override starts on: the first that differs from the one used now. */
export function newRuleAccount(
  group: IHostLogins,
  choice: IHostChoice,
  kind: IRuleKind,
  name: string,
): string | null {
  const current =
    hostAccountsFor(choice, kind === "owner" ? "" : name).find((account) =>
      group.Selectable.includes(account),
    ) ?? group.Active;
  return group.Selectable.find((account) => account !== current) ?? group.Selectable[0] ?? null;
}
