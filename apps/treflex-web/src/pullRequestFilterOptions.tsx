// Follows pullRequestListOptions.ts and the host options of PullRequestsPage.tsx and
// usePullRequestListView.ts in apps/web/src/components/pullRequest.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestInvolvement, PullRequestListState } from "@t3tools/contracts";

import {
  CalendarArrowDown,
  CalendarArrowUp,
  Clock,
  Eye,
  Layers,
  ListChecks,
  Maximize2,
  Minimize2,
  PenLine,
  Plug2,
  UserLock,
} from "./icons";
import type { IWireProject } from "./Infrastructure/wire";
import type { IFilterOption } from "./ListFilters";
import { type IPullRequestLook, PullRequestGlyph } from "./pullRequestLook";
import type { IPullsShown } from "./pullsLogic";
import { SourceControlIcon } from "./sourceControlIcon";
import type { PullRequestListSort } from "./stockFiles";

export const lookIcon = (look: IPullRequestLook) => (props: { class: string }) => (
  <PullRequestGlyph look={look} class={props.class} />
);

export const INVOLVEMENTS: IFilterOption<PullRequestInvolvement>[] = [
  { Value: "all", Label: "All", Icon: Layers },
  { Value: "reviewing", Label: "Reviewing", Icon: Eye },
  { Value: "authored", Label: "Authored", Icon: PenLine },
];

export const STATES: IFilterOption<PullRequestListState>[] = [
  { Value: "all", Label: "All", Icon: Layers },
  { Value: "open", Label: "Open", Icon: lookIcon("open") },
  { Value: "closed", Label: "Closed", Icon: lookIcon("closed") },
  { Value: "merged", Label: "Merged", Icon: lookIcon("merged") },
];

export const SORTS: IFilterOption<PullRequestListSort>[] = [
  { Value: "ready", Label: "Merge readiness", Icon: ListChecks },
  { Value: "blocked", Label: "Blocked on me", Icon: UserLock },
  { Value: "updated", Label: "Recently updated", Icon: Clock },
  { Value: "newest", Label: "Newest shown", Icon: CalendarArrowDown },
  { Value: "oldest", Label: "Oldest shown", Icon: CalendarArrowUp },
  { Value: "largest", Label: "Largest shown", Icon: Maximize2 },
  { Value: "smallest", Label: "Smallest shown", Icon: Minimize2 },
];

type IProviders = IPullsShown["Providers"];
type IListedHost = Pick<IProviders[number], "host" | "kind"> &
  Partial<Pick<IProviders[number], "configured" | "detail">>;

/** The hosts to filter by: the projects' own, as the list's answer describes those it covers. */
export function listedHosts(
  projects: ReadonlyArray<IWireProject>,
  providers: IProviders,
  answered: boolean,
): IListedHost[] {
  if (answered && providers.length > 0) return [...providers];
  const said = new Map(providers.map((entry) => [entry.host.toLowerCase(), entry]));
  const hosts = new Map<string, IListedHost>();
  for (const { repositoryIdentity } of projects) {
    const kind = repositoryIdentity?.provider as IListedHost["kind"] | undefined;
    if (!kind) continue;
    const host = sourceControlClients.changeRequestHost(repositoryIdentity, kind);
    hosts.set(host.toLowerCase(), said.get(host.toLowerCase()) ?? { host, kind });
  }
  for (const [key, entry] of said) if (!hosts.has(key)) hosts.set(key, entry);
  return [...hosts.values()];
}

export const hostOptions = (hosts: ReadonlyArray<IListedHost>): IFilterOption[] => [
  { Value: "", Label: "All", Icon: Plug2 },
  ...hosts.map((entry) => ({
    Value: entry.host,
    Label:
      hosts.filter(({ kind }) => kind === entry.kind).length > 1
        ? entry.host
        : sourceControlClients.get(entry.kind).label,
    Icon: (props: { class: string }) => <SourceControlIcon kind={entry.kind} class={props.class} />,
    Unavailable:
      entry.configured === false ? (entry.detail ?? "This host could not be read.") : undefined,
  })),
];
