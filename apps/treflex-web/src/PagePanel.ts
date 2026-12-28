import { action, type ActionGenerator, entity, type Entity, publishToNearest } from "treflex";

import type { IIssueReference } from "./Infrastructure/issues";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import {
  type IRememberedSurface,
  rememberedPanelEffect,
  rememberPanelEffect,
} from "./Infrastructure/rightPanelMemory";
import { getDefaultIssuePanel, type IIssuePanel, issueKey, showIssue } from "./Issue";
import {
  followPullRequest,
  getDefaultPullRequestPanel,
  goToPlace,
  type IPullRequestPanel,
  pullRequestKey,
  unfollowPullRequest,
} from "./PullRequest";
import {
  bringForward,
  getDefaultRightPanel,
  hidePanel,
  type IRightPanel,
  issuesOf,
  movedOrder,
  openSurface,
  pullRequestsOf,
  removeSurfaces,
  shownSurface,
  surfaceId,
  surfaceOf,
} from "./RightPanel";

declare module "treflex" {
  interface MessageRegistry {
    /** Another tab, or none, may be in front beside a page's list. */
    "PagePanel/Changed": Record<string, never>;
  }
}

/** The issues and pull requests open in tabs beside a page's list. */
export interface IPagePanel extends IRightPanel, Entity<IPagePanel> {
  EnvironmentId: string;
  /** Stands for a thread's id where the device remembers panels. */
  MemoryId: string;
  /** Its page is on screen, so the tab in front is kept up to date. */
  Live: boolean;
}

/** Makes a page's panel with the tabs this device left in it. */
export function* restoredPagePanel(
  environmentId: string,
  memoryId: string,
): ActionGenerator<IPagePanel> {
  const panel = yield* entity<IPagePanel>({
    ...getDefaultRightPanel(),
    EnvironmentId: environmentId,
    MemoryId: memoryId,
    Live: false,
  });
  const held = yield* rememberedPanelEffect({ ThreadId: memoryId });
  if (held === null) return panel;
  for (const surface of held.Surfaces) {
    if (surface.Kind === "issue") {
      const { Reference, Url, DisplayKey } = surface;
      const issue = getDefaultIssuePanel(environmentId, Reference, Url, DisplayKey);
      panel.Surfaces.push({ Kind: "issue", Panel: yield* entity<IIssuePanel>(issue) });
    } else if (surface.Kind === "pullRequest") {
      const { Reference, Url, Tab } = surface;
      const pull = getDefaultPullRequestPanel(environmentId, Reference, Url, false, Tab);
      panel.Surfaces.push({ Kind: "pullRequest", Panel: yield* entity<IPullRequestPanel>(pull) });
    }
  }
  const front = surfaceOf(panel, held.FrontId) ?? panel.Surfaces[0];
  panel.FrontId = front === undefined ? null : surfaceId(front);
  panel.Open = held.Open && front !== undefined;
  panel.Maximized = held.Maximized;
  panel.Width = held.Width;
  return panel;
}

const rememberedTabs = ({ Surfaces }: IRightPanel) =>
  Surfaces.flatMap((surface): IRememberedSurface[] => {
    if (surface.Kind === "issue") {
      const { Reference, Url, DisplayKey, Detail } = surface.Panel;
      return [
        {
          Kind: "issue",
          Reference: { ...Reference },
          Url,
          DisplayKey: Detail?.displayKey ?? DisplayKey,
        },
      ];
    }
    if (surface.Kind !== "pullRequest") return [];
    const { Reference, Url, FromList, Tab } = surface.Panel;
    return [{ Kind: "pullRequest", Reference: { ...Reference }, Url, FromList, Tab }];
  });

function* storeTabs(draft: IPagePanel): ActionGenerator {
  const { MemoryId, Open, Maximized, Width, FrontId } = draft;
  const tabs = rememberedTabs(draft);
  yield* rememberPanelEffect({
    ThreadId: MemoryId,
    Panel:
      tabs.length === 0 && Width === null
        ? null
        : { Open, Maximized, Width, FrontId, Surfaces: tabs },
  });
}

/** Keeps the tab in front up to date while its page is on screen, and no other. */
export function* followFront(draft: IPagePanel): ActionGenerator {
  const shown = draft.Live ? shownSurface(draft) : null;
  for (const panel of pullRequestsOf(draft))
    if (shown?.Kind !== "pullRequest" || shown.Panel !== panel) yield* unfollowPullRequest(panel);
  if (shown?.Kind === "pullRequest") yield* followPullRequest(shown.Panel);
  else if (shown?.Kind === "issue") yield* showIssue(shown.Panel);
}

function* tabsChanged(draft: IPagePanel): ActionGenerator {
  yield* storeTabs(draft);
  yield* followFront(draft);
  yield* publishToNearest(draft, "PagePanel/Changed", {});
}

/** Puts an issue in front, in the tab that has it or a new one, before the page shows. */
export function* placePageIssue(
  draft: IPagePanel,
  reference: IIssueReference,
  url: string | null,
  displayKey: string,
): ActionGenerator {
  const key = issueKey(reference);
  const panel =
    issuesOf(draft).find((tab) => issueKey(tab.Reference) === key) ??
    (yield* entity<IIssuePanel>(
      getDefaultIssuePanel(draft.EnvironmentId, reference, url, displayKey),
    ));
  openSurface(draft, { Kind: "issue", Panel: panel });
  yield* storeTabs(draft);
}

/** Puts a pull request in front, in the tab that has it or a new one, before the page shows. */
export function* placePagePull(
  draft: IPagePanel,
  reference: IPullRequestReference,
  url: string | null,
): ActionGenerator {
  const key = pullRequestKey(reference);
  const panel =
    pullRequestsOf(draft).find((tab) => pullRequestKey(tab.Reference) === key) ??
    (yield* entity<IPullRequestPanel>(
      getDefaultPullRequestPanel(draft.EnvironmentId, reference, url, false),
    ));
  openSurface(draft, { Kind: "pullRequest", Panel: panel });
  if (url !== null) yield* goToPlace(panel, url);
  yield* storeTabs(draft);
}

export const openPageIssue = action(function* openPageIssue(
  draft: IPagePanel,
  reference: IIssueReference,
  url: string | null,
  displayKey: string,
): ActionGenerator {
  yield* placePageIssue(draft, reference, url, displayKey);
  yield* tabsChanged(draft);
});

export const openPagePull = action(function* openPagePull(
  draft: IPagePanel,
  reference: IPullRequestReference,
  url: string | null,
): ActionGenerator {
  yield* placePagePull(draft, reference, url);
  yield* tabsChanged(draft);
});

export const showPageTab = action(function* showPageTab(
  draft: IPagePanel,
  id: string,
): ActionGenerator {
  if (surfaceOf(draft, id) === null) return;
  bringForward(draft, id);
  yield* tabsChanged(draft);
});

export const closePageTabs = action(function* closePageTabs(
  draft: IPagePanel,
  ids: string[],
): ActionGenerator {
  for (const id of ids) {
    const surface = surfaceOf(draft, id);
    if (surface?.Kind === "pullRequest") yield* unfollowPullRequest(surface.Panel);
  }
  removeSurfaces(draft, ids);
  if (!draft.Open) draft.Maximized = false;
  yield* tabsChanged(draft);
});

export const movePageTabs = action(function* movePageTabs(
  draft: IPagePanel,
  ids: string[],
  targetId: string,
): ActionGenerator {
  const order = movedOrder(draft.Surfaces.map(surfaceId), ids, targetId);
  if (order === null) return;
  draft.Surfaces = order.map((id) => surfaceOf(draft, id)!);
  yield* storeTabs(draft);
});

/** Hides the tabs, or brings back the ones that were open. */
export const togglePagePanel = action(function* togglePagePanel(
  draft: IPagePanel,
): ActionGenerator {
  if (draft.Open) hidePanel(draft);
  else if (draft.FrontId !== null) draft.Open = true;
  yield* tabsChanged(draft);
});

export const maximizePagePanel = action(function* maximizePagePanel(
  draft: IPagePanel,
): ActionGenerator {
  if (draft.FrontId === null) return;
  draft.Maximized = !(draft.Open && draft.Maximized);
  draft.Open = true;
  yield* tabsChanged(draft);
});

export const resizePagePanel = action(function* resizePagePanel(
  draft: IPagePanel,
  width: number,
): ActionGenerator {
  draft.Width = width;
  yield* storeTabs(draft);
});
