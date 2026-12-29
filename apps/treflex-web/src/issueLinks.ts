import {
  mayContainStandaloneIssueLink,
  resolveIssueLinkTarget,
} from "@t3tools/client-runtime/issue-links";
import type { IssueTrackerConnectionList } from "@t3tools/contracts";
import { type Accessor, createContext, onSettled, untrack, useContext } from "solid-js";
import { action, type ActionGenerator, type Entity, openResource } from "treflex";
import {
  createProvider,
  useDispatch,
  useEntity,
  useProvider,
  useResource,
  useSelect,
} from "treflex-solid";

import Environment, { leaveWorkflows, workflowThreadId } from "./Environment";
import type { IIssueReference } from "./Infrastructure/issues";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import type { IWireTrackerList } from "./Infrastructure/sourceControlSettings";
import type { IWireProject } from "./Infrastructure/wire";
import { openIssue } from "./LinkedIssues";
import { linkProjects } from "./LinkedPullRequests";
import { isModified } from "./pullRequestLinks";
import { issuesOn } from "./Settings";
import { threadProjectId } from "./ThreadSession";

declare module "treflex" {
  interface ResourceRegistry {
    "LinkTrackers/List": { type: "issueTrackers" };
  }
}

export interface IIssueOpener {
  Issue: (reference: IIssueReference, url: string | null, displayKey: string) => void;
  PullRequest: (reference: IPullRequestReference, url: string | null) => void;
}

/** Where a `Threadless` issue opens what it names. Null leaves that to its web page. */
export const IssueOpener = createContext<IIssueOpener | null>(null);

interface IIssueLink {
  Reference: IIssueReference;
  DisplayKey: string;
}

/**
 * The issue a link opens in the app, or null when it goes to the browser. A link to a tracker that
 * isn't a git host's, such as Linear, needs `trackers` to be known.
 */
export function issueLink(
  environmentId: string,
  projects: Record<string, IWireProject>,
  projectId: string | null,
  url: string,
  trackers: IWireTrackerList | null,
): IIssueLink | null {
  const target = resolveIssueLinkTarget({
    url,
    projects: linkProjects(environmentId, projects),
    preferredProjectId: projectId ?? undefined,
    trackers: (trackers ?? undefined) as unknown as IssueTrackerConnectionList | undefined,
  });
  if (target === null) return null;
  const { projectId: reader, tracker, host, scope, key } = target.ref;
  return {
    Reference: { ProjectId: reader, Tracker: tracker, Host: host ?? "", Scope: scope, Key: key },
    DisplayKey: /^\d+$/.test(key) ? `#${key}` : key,
  };
}

// Follows apps/web/src/lib/openIssueLink.ts.
/**
 * Opens a clicked link in the right panel, which is always the selected thread's, or through the
 * page's `IssueOpener`. Returns false, with the click left alone, for a link that isn't an issue's
 * or that goes to the browser, as all do where there's neither.
 */
export function useOpenIssueLink(threadless: boolean) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const on = useSelect(issuesOn, environment);
  const opener = useContext(IssueOpener);
  const dispatch = useDispatch();
  return (event: MouseEvent, url: string, trackers: IWireTrackerList | null): boolean => {
    if (event.defaultPrevented || isModified(event) || on() !== true) return false;
    const { EnvironmentId, Local, Replica } = environmentState();
    const { Projects } = Replica.Shell;
    if (opener !== null) {
      const link = issueLink(EnvironmentId, Projects, null, url, trackers);
      if (link === null) return false;
      event.preventDefault();
      opener.Issue(link.Reference, url, link.DisplayKey);
      return true;
    }
    const pane = workflowThreadId(environmentState());
    const threadId = pane ?? Local.SelectedThreadId;
    const session = threadId === null ? undefined : Local.ThreadSessions[threadId];
    if (threadless || threadId === null || session === undefined) return false;
    const project = threadProjectId(Replica, threadId, session.NewThreadProjectId);
    const link = issueLink(EnvironmentId, Projects, project, url, trackers);
    if (link === null) return false;
    event.preventDefault();
    const open = () => dispatch(openIssue, session.$Id, link.Reference, url, link.DisplayKey);
    if (pane === null) void open();
    else void dispatch(leaveWorkflows, environment).then(open);
    return true;
  };
}

interface ILinkTrackers extends Entity<ILinkTrackers> {
  EnvironmentId: string;
}

const LinkTrackers = createProvider<ILinkTrackers>("LinkTrackers", { component: true });

const followTrackers = action(function* followTrackers(draft: ILinkTrackers): ActionGenerator {
  yield* openResource(draft, "LinkTrackers/List", {
    type: "issueTrackers",
    params: { EnvironmentId: draft.EnvironmentId },
  });
});

/** Whether `text` may hold a link that needs the trackers. Reading them asks each tracker. */
export function useNeedsTrackers(text: Accessor<string>) {
  const on = useSelect(issuesOn, useProvider(Environment));
  return () => on() === true && mayContainStandaloneIssueLink(text());
}

/** Reads the server's trackers while mounted, and hands over what gives them. */
export function LinkTrackersReader(props: {
  onReader: (read: () => IWireTrackerList | null) => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const trackers = useProvider(LinkTrackers, () =>
    untrack(() => ({ EnvironmentId: environmentState().EnvironmentId })),
  );
  const trackersState = useEntity(trackers);
  const list = useResource(() => trackersState(), "LinkTrackers/List");
  untrack(() => props.onReader)(() => list.value() ?? null);
  onSettled(() => void dispatch(followTrackers, trackers));
  return null;
}
