// Follows PullRequestGuideRunCoordinator.tsx in apps/web/src/components/pullRequest/guide, and
// onGuideShown in PullRequestsPage.tsx beside it.
import { action, type ActionGenerator, entity, handOff, resource } from "treflex";

import type { IEnvironment } from "./Environment";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import {
  followPanelGuide,
  type IGuideFollow,
  type IPullRequestPanel,
  pullRequestKey,
  setPullRequestView,
} from "./PullRequest";
import {
  followReviewGuide,
  getDefaultReviewGuide,
  type IReviewGuide,
  writeReviewGuide,
} from "./ReviewGuide";
import { pullRequestsOf, shownSurface } from "./RightPanel";
import { openView } from "./Settings";
import { threadNotificationTag } from "./threadNotifications";

function* guideOf(
  draft: IEnvironment,
  reference: IPullRequestReference,
  title: string,
): ActionGenerator<IReviewGuide> {
  const key = pullRequestKey(reference);
  draft.Local.Guides[key] ??= yield* entity<IReviewGuide>(
    getDefaultReviewGuide(draft.EnvironmentId, reference, title),
  );
  return draft.Local.Guides[key];
}

/** Gives the tour the whole Pull requests page, when that's where it is on screen. */
export function* showTour(draft: IEnvironment, reference: IPullRequestReference): ActionGenerator {
  const key = pullRequestKey(reference);
  const page = draft.Local.PullRequestsPage;
  if (page?.Shown !== true || draft.Local.Guides[key]?.Data?.guide == null) return;
  const front = shownSurface(page.Panel);
  if (front?.Kind !== "pullRequest" || front.Panel.Tab !== "guide") return;
  if (pullRequestKey(front.Panel.Reference) === key) page.Panel.Maximized = true;
}

export function* followGuide(draft: IEnvironment, held: IGuideFollow): ActionGenerator {
  const { Reference, Title, Head, Front, Arrived, Read } = held;
  const guide = yield* guideOf(draft, Reference, Title);
  yield* followReviewGuide(guide, { Title, Head, Front, Read });
  if (Arrived) yield* showTour(draft, Reference);
}

export const writeGuide = action(function* writeGuide(
  draft: IEnvironment,
  reference: IPullRequestReference,
  title: string,
): ActionGenerator {
  yield* handOff(writeReviewGuide(yield* guideOf(draft, reference, title)));
});

function panelsOf({ Local }: IEnvironment): IPullRequestPanel[] {
  const { ThreadSessions, PullRequestsPage, IssuesPage, WorkflowsPage } = Local;
  return [
    ...Object.values(ThreadSessions).flatMap((session) => pullRequestsOf(session.Panels.Right)),
    ...(PullRequestsPage === null ? [] : pullRequestsOf(PullRequestsPage.Panel)),
    ...(IssuesPage === null ? [] : pullRequestsOf(IssuesPage.Panel)),
    ...(WorkflowsPage?.PullRequest ? [WorkflowsPage.PullRequest] : []),
  ];
}

/** Reads the guides of the pull requests on screen, for when the setting comes on after them. */
export function* followGuides(draft: IEnvironment): ActionGenerator {
  for (const panel of panelsOf(draft))
    if (panel.Following) yield* followPanelGuide(panel, { Arrived: true, Read: false });
}

export function* tellOfGuide(
  draft: IEnvironment,
  held: { Reference: IPullRequestReference; Title: string; Failure: string | null },
): ActionGenerator {
  const { Reference, Title, Failure } = held;
  const key = pullRequestKey(Reference);
  const shown = panelsOf(draft).some(
    (panel) => panel.Following && panel.Tab === "guide" && pullRequestKey(panel.Reference) === key,
  );
  yield* resource(draft, "Notify/Device").guide({
    Reference: { ...Reference },
    Name: Title || `${Reference.Repository} #${Reference.Number}`,
    Failure,
    // Windows refuses a tag past 64 characters, which the key can be.
    Tag: threadNotificationTag(draft.EnvironmentId, `guide:${key}`),
    Shown: shown,
  });
}

/** Opens a guide in the Pull requests page, as its notification does. */
export const openGuide = action(function* openGuide(
  draft: IEnvironment,
  reference: IPullRequestReference,
): ActionGenerator {
  yield* openView(draft, { Kind: "pulls", Selected: { ...reference } });
  const page = draft.Local.PullRequestsPage;
  const key = pullRequestKey(reference);
  const panel =
    page === null
      ? undefined
      : pullRequestsOf(page.Panel).find((held) => pullRequestKey(held.Reference) === key);
  if (panel !== undefined) yield* setPullRequestView(panel, { Tab: "guide" });
});
