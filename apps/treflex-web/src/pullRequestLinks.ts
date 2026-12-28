import { resolveChangeRequestLinkTarget } from "@t3tools/client-runtime/change-request-links";
import type { ProjectId } from "@t3tools/contracts";
import { parsePullRequestAnchor } from "@t3tools/shared/pullRequestAnchor";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import type { IWireProject } from "./Infrastructure/wire";
import { linkProjects, openPullRequest } from "./LinkedPullRequests";
import { threadProjectId } from "./ThreadSession";

export interface IPullRequestLink {
  Reference: IPullRequestReference;
  /** The address again when it names a place in the pull request. */
  Place: string | null;
}

// Follows pullRequestLinkPanelTarget in apps/web/src/lib/openPullRequestLink.ts.
/** What a link opens in the Pull request tab, or null when it goes to the browser. */
export function pullRequestLink(
  environmentId: string,
  projects: Record<string, IWireProject>,
  projectId: string | null,
  url: string,
): IPullRequestLink | null {
  const place = parsePullRequestAnchor(url);
  // The tab shows no code.
  if (place?.kind === "code" || place?.kind === "diff") return null;
  const target = resolveChangeRequestLinkTarget({
    url,
    projects: linkProjects(environmentId, projects),
    configLoaded: () => true,
    projectId: (projectId ?? undefined) as ProjectId | undefined,
    lendHostProject: true,
  });
  if (target === null) return null;
  return {
    Reference: {
      ProjectId: target.project.id,
      Host: target.host!,
      Repository: target.repository,
      Number: target.number,
    },
    Place: place === null ? null : url,
  };
}

/** Whether pull request links open in the app, as the person's settings have it. */
export function usePullRequestLinksOpenHere() {
  const environmentState = useEntity(useProvider(Environment));
  return () => environmentState().Local.ClientSettings?.pullRequestLinksOpenInApp ?? true;
}

// Follows useOpenChangeRequestLink beside it.
/**
 * Opens a clicked link in the right panel, which is always the selected thread's. Returns false,
 * with the click left alone, for a link that isn't a pull request's or that goes to the browser.
 */
export function useOpenPullRequestLink() {
  const environmentState = useEntity(useProvider(Environment));
  const opensHere = usePullRequestLinksOpenHere();
  const dispatch = useDispatch();
  return (event: MouseEvent, url: string): boolean => {
    if (event.defaultPrevented || event.button !== 0 || !opensHere()) return false;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    const { EnvironmentId, Local, Replica } = environmentState();
    const threadId = Local.SelectedThreadId;
    const session = threadId === null ? undefined : Local.ThreadSessions[threadId];
    if (threadId === null || session === undefined || Replica.Config === null) return false;
    const project = threadProjectId(Replica, threadId, session.NewThreadProjectId);
    const link = pullRequestLink(EnvironmentId, Replica.Shell.Projects, project, url);
    if (link === null) return false;
    event.preventDefault();
    void dispatch(openPullRequest, session.$Id, link.Reference, url, false, link.Place);
    return true;
  };
}
