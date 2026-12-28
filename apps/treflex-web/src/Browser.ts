import {
  type BrowserProfile,
  DEFAULT_BROWSER_PROFILE_ID,
  FILL_PREVIEW_VIEWPORT,
  findBrowserProfile,
  INCOGNITO_BROWSER_PROFILE_ID,
  resolveBrowserProfiles,
  type PreviewAppearancePreference,
  type PreviewEvent,
  type PreviewListResult,
  type PreviewSessionSnapshot,
  type PreviewViewportSetting,
  type PreviewZoomFactor,
} from "@t3tools/contracts";
import { parseUrl } from "@t3tools/shared/url";
import {
  action,
  type ActionGenerator,
  attempt,
  closeResource,
  getData,
  isEnded,
  named,
  open,
  type OpenGenerator,
  openResource,
  publishToNearest,
  type ResourceDeliveryOf,
  select,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import type { IBrowserVisit, IPage } from "./browserHistory";
import { checkout, type IThreadPart } from "./checkout";
import {
  adjustBrowserTabEffect,
  browserVisitsEffect,
  changeBrowserVisitsEffect,
  closeBrowserTabEffect,
  type IBrowserChange,
  type IVisitChange,
  resizeBrowserTabEffect,
} from "./Infrastructure/browserEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import type { IDeviceTarget } from "./RightPanel";

declare module "treflex" {
  interface ResourceRegistry {
    "Browser/Sessions": { type: "browserSessions" };
  }
  interface MessageRegistry {
    /** The thread's open browser tabs aren't the ones they were. `Openers` names, for each tab gone, the one that opened it. */
    "Browser/TabsChanged": {
      ThreadId: string;
      Openers: Record<string, string>;
      Revealed: IRevealedTab[];
    };
    /** A device has stopped floating over the chat. */
    "Browser/DeviceLanded": {};
  }
}

/** A tab an agent asked to show. */
export interface IRevealedTab {
  TabId: string;
  /** It asked for the tab to come to the front. */
  Force: boolean;
}

/** What a closed or copied tab opens again with. */
export interface IBrowserPage {
  Url?: string;
  ProfileId?: string;
  Viewport?: PreviewViewportSetting;
  ZoomFactor?: PreviewZoomFactor;
  ColorScheme?: PreviewAppearancePreference;
}

export interface IFloatPlace {
  x: number;
  y: number;
}

/** A tab or a device shown in a small player over the chat. */
export interface IBrowserFloat {
  /** The tab's id, or the device's `deviceSurfaceId`. */
  Id: string;
  Device?: IDeviceTarget;
  /** Where it was dragged to in the chat, or null for the default corner. */
  Place: IFloatPlace | null;
  /** The dragged width in pixels, or null for the default. */
  Width: number | null;
}

/** A thread's browser tabs, which run on the server and are shared by every client. */
export interface IBrowser extends IThreadPart<IBrowser> {
  /** This session may use the server's browser. */
  Allowed: boolean;
  Tabs: Record<string, PreviewSessionSnapshot>;
  /** Tabs closed here that the server hasn't said are gone. */
  Closing: string[];
  /** The server has listed the tabs since the page loaded. */
  Listed: boolean;
  /** The server process `Revision` counts for. */
  Epoch: string | null;
  Revision: number;
  /** The tab shown last. */
  ActiveTabId: string | null;
  Float: IBrowserFloat | null;
  Visits: IBrowserVisit[];
}

export const getDefaultBrowser = (
  environmentId: string,
  threadId: string,
): Omit<IBrowser, "$Id"> => ({
  EnvironmentId: environmentId,
  ThreadId: threadId,
  Allowed: false,
  Tabs: {},
  Closing: [],
  Listed: false,
  Epoch: null,
  Revision: 0,
  ActiveTabId: null,
  Float: null,
  Visits: [],
});

export const isIncognito = (tab: Pick<PreviewSessionSnapshot, "profileId">): boolean =>
  tab.profileId === INCOGNITO_BROWSER_PROFILE_ID;

export const tabUrl = (tab: PreviewSessionSnapshot): string | null =>
  tab.navStatus._tag === "Idle" ? null : tab.navStatus.url;

// Follows surfaceTitle in apps/web/src/components/RightPanelTabs.tsx.
export function browserTabTitle(tab: PreviewSessionSnapshot | null): string {
  if (tab === null || tab.navStatus._tag === "Idle") return "Browser";
  const { title, url } = tab.navStatus;
  return title.trim() || parseUrl(url)?.host || "Browser";
}

export const pageOf = (tab: PreviewSessionSnapshot): IBrowserPage => {
  const url = tabUrl(tab);
  return {
    ...(url === null ? {} : { Url: url }),
    ...(tab.profileId === undefined ? {} : { ProfileId: tab.profileId }),
    ...(tab.viewport === undefined ? {} : { Viewport: tab.viewport }),
    ...(tab.zoomFactor === undefined ? {} : { ZoomFactor: tab.zoomFactor }),
    ...(tab.colorScheme === undefined ? {} : { ColorScheme: tab.colorScheme }),
  };
};

/** The tabs the panel may show. One an agent works in out of sight isn't among them. */
export const panelTabs = (draft: IBrowser): PreviewSessionSnapshot[] =>
  Object.values(draft.Tabs).filter(
    (tab) =>
      !draft.Closing.includes(tab.tabId) && !(tab.runtime === "server" && tab.reveal === false),
  );

export interface IBrowserDefaults {
  Viewport: PreviewViewportSetting;
  ZoomFactor: PreviewZoomFactor;
  ColorScheme: PreviewAppearancePreference;
  ProfileId: string;
  Profiles: readonly BrowserProfile[];
}

// Follows resolveBrowserDefaults in apps/web/src/browser/browserDefaults.ts.
export function* browserDefaults(draft: IBrowser): SelectorGenerator<IBrowserDefaults> {
  const settings = (yield* getData(draft, "Selection"))?.ClientSettings;
  const profiles = resolveBrowserProfiles(settings?.browserProfiles ?? []);
  const chosen = findBrowserProfile(profiles, settings?.browserDefaultProfileId);
  return {
    Viewport: settings?.browserDefaultViewport ?? FILL_PREVIEW_VIEWPORT,
    ZoomFactor: settings?.browserDefaultZoomFactor ?? 1,
    ColorScheme: settings?.browserDefaultAppearance ?? "system",
    ProfileId:
      chosen === undefined || chosen.kind === "incognito" ? DEFAULT_BROWSER_PROFILE_ID : chosen.id,
    Profiles: profiles,
  };
}

/** Follows the server's tabs for the thread, or stops. */
export const followBrowser = action(function* followBrowser(
  draft: IBrowser,
  shown: boolean,
  allowed: boolean,
): ActionGenerator {
  draft.Allowed = allowed;
  if (shown && allowed)
    yield* openResource(draft, "Browser/Sessions", {
      type: "browserSessions",
      action: Sessions,
      params: { EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId },
    });
  else yield* closeResource(draft, "Browser/Sessions");
});

export const Sessions = action(function* Sessions(
  draft: IBrowser,
  message: ResourceDeliveryOf<"Browser/Sessions">,
): ActionGenerator {
  if (isEnded(message)) return;
  // Read now, since the news replaces the tabs these come from.
  const held = Object.values(draft.Tabs);
  const pages = Object.fromEntries(held.map((tab) => [tab.tabId, loadedPage(tab)]));
  const openers = held.flatMap(({ tabId, openerTabId }) =>
    openerTabId === undefined ? [] : [[tabId, openerTabId] as const],
  );
  const requests = new Map(held.map((tab) => [tab.tabId, tab.revealRequest?.id]));
  const shownTabs = () => panelTabs(draft).map((tab) => tab.tabId);
  const shown = shownTabs();
  const listed = draft.Listed;
  if ("List" in message.Item) applyList(draft, message.Item.List);
  else applyEvent(draft, message.Item.Event);
  // Only a tab that was listed: a page's popup floats before the server's news of it arrives.
  const floating = draft.Float?.Id;
  if (floating !== undefined && floating in pages && draft.Tabs[floating] === undefined) {
    const opener = openers.find(([tabId]) => tabId === floating)?.[1];
    if (opener !== undefined && draft.Tabs[opener] !== undefined) changeFloat(draft, opener);
    else draft.Float = null;
  }
  yield* namePages(draft, pages);
  const now = shownTabs();
  const same = now.length === shown.length && now.every((tabId) => shown.includes(tabId));
  const revealed = listed ? revealedTabs(draft, requests) : [];
  if (same && listed === draft.Listed && revealed.length === 0) return;
  yield* publishToNearest(draft, "Browser/TabsChanged", {
    ThreadId: draft.ThreadId,
    Openers: Object.fromEntries(openers.filter(([tabId]) => draft.Tabs[tabId] === undefined)),
    Revealed: revealed,
  });
});

// Follows freshlyRevealedServerTabs in apps/web/src/components/preview/agentOpenedPreviews.ts.
/** The tabs an agent has asked to show since `requests`, which holds each earlier tab's last ask. */
const revealedTabs = (
  { Tabs, Closing }: IBrowser,
  requests: ReadonlyMap<string, string | undefined>,
): IRevealedTab[] =>
  Object.values(Tabs)
    .filter(({ tabId, runtime, reveal, revealRequest }) => {
      if (runtime !== "server" || reveal !== true || Closing.includes(tabId)) return false;
      return revealRequest === undefined
        ? !requests.has(tabId)
        : requests.get(tabId) !== revealRequest.id;
    })
    .map(({ tabId, revealRequest }) => ({ TabId: tabId, Force: revealRequest?.force === true }));

const newer = (
  held: PreviewSessionSnapshot | undefined,
  tab: PreviewSessionSnapshot,
): PreviewSessionSnapshot => (held !== undefined && held.updatedAt > tab.updatedAt ? held : tab);

// Follows reconcilePreviewServerSessions in apps/web/src/previewStateStore.ts.
function applyList(draft: IBrowser, list: PreviewListResult): void {
  const sameServer = draft.Epoch === list.serverEpoch;
  if (sameServer && list.revision < draft.Revision) return;
  draft.Tabs = Object.fromEntries(
    list.sessions.map((tab) => [tab.tabId, sameServer ? newer(draft.Tabs[tab.tabId], tab) : tab]),
  );
  draft.Closing =
    sameServer || draft.Epoch === null
      ? draft.Closing.filter((tabId) => draft.Tabs[tabId] !== undefined)
      : [];
  draft.Listed = true;
  draft.Epoch = list.serverEpoch;
  draft.Revision = list.revision;
}

// Follows applyPreviewServerEvent in apps/web/src/previewStateStore.ts.
function applyEvent(draft: IBrowser, event: PreviewEvent): void {
  if (draft.Epoch !== null && event.serverEpoch !== draft.Epoch) return;
  if (event.revision < draft.Revision) return;
  draft.Epoch = event.serverEpoch;
  draft.Revision = event.revision;
  if (event.type === "closed") {
    delete draft.Tabs[event.tabId];
    draft.Closing = draft.Closing.filter((tabId) => tabId !== event.tabId);
    return;
  }
  if (event.type !== "failed") {
    draft.Tabs[event.tabId] = event.snapshot;
    return;
  }
  const held = draft.Tabs[event.tabId];
  if (held === undefined) return;
  const { url, title, code, description, download } = event;
  draft.Tabs[event.tabId] = {
    ...held,
    navStatus: {
      _tag: "LoadFailed",
      url,
      title,
      code,
      description,
      ...(download === undefined ? {} : { download }),
    },
    canGoBack: event.canGoBack ?? held.canGoBack,
    canGoForward: event.canGoForward ?? held.canGoForward,
    updatedAt: event.createdAt,
  };
}

const loadedPage = ({ navStatus: page }: PreviewSessionSnapshot): IPage | null =>
  page._tag === "Success" && page.title !== "" ? { Url: page.url, Title: page.title } : null;

/** Names the visits to pages that loaded or changed their title since `before`, by tab. */
function* namePages(draft: IBrowser, before: Record<string, IPage | null>): ActionGenerator {
  for (const tab of Object.values(draft.Tabs)) {
    const page = isIncognito(tab) ? null : loadedPage(tab);
    if (page === null) continue;
    const last = before[tab.tabId];
    if (last?.Url === page.Url && last.Title === page.Title) continue;
    yield* changeVisits(draft, { Kind: "title", Page: page });
  }
}

function* changeVisits(draft: IBrowser, change: IVisitChange): ActionGenerator {
  const held = yield* select(checkout, draft);
  if (held === null) return;
  draft.Visits = yield* changeBrowserVisitsEffect({ ProjectId: held.ProjectId, Change: change });
}

/** Remembers an address the person opened, unless its tab is incognito. */
export const recordVisit = action(function* recordVisit(
  draft: IBrowser,
  tabId: string,
  url: string,
): ActionGenerator {
  const tab = draft.Tabs[tabId];
  if (tab === undefined || isIncognito(tab)) return;
  const pages = Object.values(draft.Tabs)
    .filter((held) => !isIncognito(held))
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .flatMap((held) => loadedPage(held) ?? []);
  yield* changeVisits(draft, { Kind: "visit", Url: url, Pages: pages });
});

export const forgetVisit = action(function* forgetVisit(
  draft: IBrowser,
  url: string,
): ActionGenerator {
  yield* changeVisits(draft, { Kind: "forget", Url: url });
});

/** Reads the visits again, which the project's other threads add to, for a tab now on screen. */
export const browserTabShown = action(function* browserTabShown(
  draft: IBrowser,
  tabId: string,
): ActionGenerator {
  draft.ActiveTabId = tabId;
  const held = yield* select(checkout, draft);
  if (held !== null) draft.Visits = yield* browserVisitsEffect({ ProjectId: held.ProjectId });
});

// Follows apps/web/src/previewMiniPlayerStore.ts.
/** Floats a tab, or a device, where and as wide as what it takes over from. */
export function changeFloat(draft: IBrowser, id: string, device?: IDeviceTarget): void {
  const { Place, Width } = draft.Float ?? { Place: null, Width: null };
  draft.Float = {
    Id: id,
    ...(device === undefined ? {} : { Device: { ...device } }),
    Place: Place === null ? null : { ...Place },
    Width,
  };
}

export const floatTab = action(function* floatTab(draft: IBrowser, tabId: string): ActionGenerator {
  const device = draft.Float?.Device !== undefined;
  changeFloat(draft, tabId);
  if (device) yield* publishToNearest(draft, "Browser/DeviceLanded");
});

export const closeFloat = action(function* closeFloat(draft: IBrowser): ActionGenerator {
  const device = draft.Float?.Device !== undefined;
  draft.Float = null;
  if (device) yield* publishToNearest(draft, "Browser/DeviceLanded");
});

/** Keeps where a drag or a resize left the player, unless something else has taken it over. */
export const placeFloat = action(function* placeFloat(
  draft: IBrowser,
  id: string,
  place: IFloatPlace | null,
  width: number | null,
): ActionGenerator {
  if (draft.Float?.Id !== id) return;
  draft.Float.Place = place === null ? null : { x: place.x, y: place.y };
  draft.Float.Width = width;
});

/** The tab floating over the chat, once the server has listed it and while it isn't closing. */
export function floatingTab({ Float, Tabs, Closing }: IBrowser): string | null {
  if (Float === null || Tabs[Float.Id] === undefined || Closing.includes(Float.Id)) return null;
  return Float.Id;
}

/** Takes in a tab the server answered with, which its event may have brought already. */
export function holdTab(draft: IBrowser, tab: PreviewSessionSnapshot): void {
  draft.Tabs[tab.tabId] = newer(draft.Tabs[tab.tabId], tab);
}

/** Changes a tab's zoom or colour scheme, reloads it past its cache, or clears what it stored. */
export const adjustBrowserTab = action(function* adjustBrowserTab(
  draft: IBrowser,
  tabId: string,
  change: IBrowserChange,
): OpenGenerator {
  const { EnvironmentId, ThreadId } = draft;
  const [failure, tab] = yield* attempt(
    open(adjustBrowserTabEffect({ EnvironmentId, ThreadId, TabId: tabId, Change: change })),
    ServerError,
  );
  if (failure) yield* toastFailure("Unable to change the browser tab", failure);
  else if (draft.Tabs[tabId] !== undefined) holdTab(draft, tab);
});

export const resizeBrowserTab = action(function* resizeBrowserTab(
  draft: IBrowser,
  tabId: string,
  viewport: PreviewViewportSetting,
): OpenGenerator<boolean> {
  const { EnvironmentId, ThreadId } = draft;
  const [failure, tab] = yield* attempt(
    open(resizeBrowserTabEffect({ EnvironmentId, ThreadId, TabId: tabId, Viewport: viewport })),
    ServerError,
  );
  if (failure) {
    yield* toastFailure("Unable to resize browser viewport", failure);
    return false;
  }
  if (draft.Tabs[tabId] !== undefined) holdTab(draft, tab);
  return true;
});

/** Ends a tab on the server. The panel has let go of it already, and gets it back if that fails. */
export const closeBrowserTab = action(function* closeBrowserTab(
  draft: IBrowser,
  tabId: string,
): OpenGenerator {
  if ((draft.Listed && draft.Tabs[tabId] === undefined) || draft.Closing.includes(tabId)) return;
  draft.Closing.push(tabId);
  const { EnvironmentId, ThreadId } = draft;
  const [failure] = yield* attempt(
    open(closeBrowserTabEffect({ EnvironmentId, ThreadId, TabId: tabId })),
    ServerError,
  );
  if (!failure) return;
  draft.Closing = draft.Closing.filter((held) => held !== tabId);
  yield* publishToNearest(draft, "Browser/TabsChanged", { ThreadId, Openers: {}, Revealed: [] });
  yield* toastFailure("Unable to close the browser tab", failure);
});

named("Browser", { Sessions });

export default createProvider<IBrowser>("Browser");
