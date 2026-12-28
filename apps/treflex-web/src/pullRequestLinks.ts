import { resolveChangeRequestLinkTarget } from "@t3tools/client-runtime/change-request-links";
import type { ProjectId } from "@t3tools/contracts";
import { type Accessor, createContext, useContext } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment, { leaveWorkflows, workflowThreadId } from "./Environment";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import type { IWireProject } from "./Infrastructure/wire";
import { linkProjects, openPullRequest, openThreadPullRequest } from "./LinkedPullRequests";
import { threadProjectId } from "./ThreadSession";

/** Opens a pull request where that isn't a thread's to do, as beside a page's list. */
export const PullRequestOpener = createContext<
  ((reference: IPullRequestReference, url: string | null) => void) | null
>(null);

// Follows pullRequestLinkPanelTarget in apps/web/src/lib/openPullRequestLink.ts.
/** The pull request a link opens in the app, or null when it goes to the browser. */
export function pullRequestLink(
  environmentId: string,
  projects: Record<string, IWireProject>,
  projectId: string | null,
  url: string,
): IPullRequestReference | null {
  const target = resolveChangeRequestLinkTarget({
    url,
    projects: linkProjects(environmentId, projects),
    configLoaded: () => true,
    projectId: (projectId ?? undefined) as ProjectId | undefined,
    lendHostProject: true,
  });
  if (target === null) return null;
  return {
    ProjectId: target.project.id,
    Host: target.host!,
    Repository: target.repository,
    Number: target.number,
  };
}

/** Whether pull request links open in the app, as the person's settings have it. */
export function usePullRequestLinksOpenHere() {
  const environmentState = useEntity(useProvider(Environment));
  return () => environmentState().Local.ClientSettings?.pullRequestLinksOpenInApp ?? true;
}

const isModified = (event: MouseEvent) =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

// Follows useOpenChangeRequestLink beside it.
/**
 * Opens a clicked link in the right panel, which is always the selected thread's, or through the
 * page's `PullRequestOpener`. Returns false, with the click left alone, for a link that isn't a
 * pull request's or that goes to the browser, as all do where there's neither.
 */
export function useOpenPullRequestLink(threadless = false) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const opensHere = usePullRequestLinksOpenHere();
  const opener = useContext(PullRequestOpener);
  const dispatch = useDispatch();
  return (event: MouseEvent, url: string): boolean => {
    if (event.defaultPrevented || isModified(event) || !opensHere()) return false;
    const { EnvironmentId, Local, Replica } = environmentState();
    if (Replica.Config === null) return false;
    if (opener !== null) {
      const reference = pullRequestLink(EnvironmentId, Replica.Shell.Projects, null, url);
      if (reference === null) return false;
      event.preventDefault();
      opener(reference, url);
      return true;
    }
    const pane = workflowThreadId(environmentState());
    const threadId = pane ?? Local.SelectedThreadId;
    const session = threadId === null ? undefined : Local.ThreadSessions[threadId];
    if (threadless || threadId === null || session === undefined) return false;
    const project = threadProjectId(Replica, threadId, session.NewThreadProjectId);
    const reference = pullRequestLink(EnvironmentId, Replica.Shell.Projects, project, url);
    if (reference === null) return false;
    event.preventDefault();
    const open = () => dispatch(openPullRequest, session.$Id, reference, url, false);
    if (pane === null) void open();
    else void dispatch(leaveWorkflows, environment).then(open);
    return true;
  };
}

// Follows handlePrClick in apps/web/src/components/sidebar/SidebarThreadRow.tsx.
/** Opens a link clicked on a sidebar row in that thread's right panel, and shows the thread. */
export function useOpenRowPullRequest(threadId: Accessor<string>, onSelect: () => void) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const opensHere = usePullRequestLinksOpenHere();
  const dispatch = useDispatch();
  return (event: MouseEvent, url: string) => {
    event.stopPropagation();
    if (isModified(event) || !opensHere()) return;
    const { EnvironmentId, Replica } = environmentState();
    const { Projects, Threads } = Replica.Shell;
    const project = Threads[threadId()]?.projectId ?? null;
    const reference = pullRequestLink(EnvironmentId, Projects, project, url);
    if (reference === null) return;
    event.preventDefault();
    onSelect();
    void dispatch(openThreadPullRequest, environment, threadId(), reference, url);
  };
}
