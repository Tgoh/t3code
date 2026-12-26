import {
  type ActionGenerator,
  type SelectorGenerator,
  isEnded,
  openResource,
  resource,
  select,
  handOff,
  named,
  type ResourceDeliveryOf,
  action,
} from "treflex";

import { type IAppearanceMode, type IColorScheme, resolveScheme } from "./colorScheme";
import { activeProjects, type IEnvironment } from "./Environment";
import { minute } from "./Infrastructure/clock";
import { type IPreferences, storePreferencesEffect } from "./Infrastructure/preferences";
import type { IProjectSort } from "./projectOrder";
import {
  followInbox,
  heldRows,
  shellInbox,
  sidebarRowThreadId,
  sidebarThreads,
  splitsWorking,
  subagentRequests,
} from "./Shell";
import { type ISidebarLayout, layoutSidebar, SETTLED_PAGE } from "./sidebarLayout";
import { autoRefreshLimits } from "./Settings";
import { followColorScheme } from "./Terminal";
import { loadUsage, usageDays, usageMetric } from "./UsagePage";
import { liveScope } from "./threadSearch";

declare module "treflex" {
  interface ResourceRegistry {
    "Device/Appearance": { type: "appearance" };
  }
}

/** Opens what keeps `Local`'s system scheme current. */
export function* followDevice(draft: IEnvironment): ActionGenerator {
  yield* openResource(draft, "Device/Appearance", { type: "appearance", action: Appearance });
}

export const setPreferences = action(function* setPreferences(
  draft: IEnvironment,
  patch: Partial<IPreferences>,
): ActionGenerator {
  const held = draft.Local.Preferences.Usage;
  const days = usageDays(held.Days);
  const limits = usageMetric(held.Metric) === "limits";
  Object.assign(draft.Local.Preferences, patch);
  yield* storePreferencesEffect({ Patch: patch });
  if (patch.GroupByProject !== undefined) yield* handOff(followInbox(draft.Replica.Shell));
  const page = draft.Local.UsagePage;
  if (patch.Usage === undefined || page === null) return;
  const nextDays = usageDays(patch.Usage.Days);
  if (nextDays !== days) yield* handOff(loadUsage(page, nextDays));
  if (!limits && usageMetric(patch.Usage.Metric) === "limits")
    yield* handOff(autoRefreshLimits(draft));
});

const toggled = (held: readonly string[], id: string, on: boolean) =>
  on ? (held.includes(id) ? [...held] : [...held, id]) : held.filter((other) => other !== id);

export const setProjectHidden = action(function* setProjectHidden(
  draft: IEnvironment,
  projectId: string,
  hide: boolean,
): ActionGenerator {
  const held = draft.Local.Preferences.HiddenProjects;
  yield* setPreferences(draft, { HiddenProjects: toggled(held, projectId, hide) });
});

export const toggleFolder = action(function* toggleFolder(
  draft: IEnvironment,
  projectId: string,
): ActionGenerator {
  const held = draft.Local.Preferences.ClosedFolders;
  yield* setPreferences(draft, {
    ClosedFolders: toggled(held, projectId, !held.includes(projectId)),
  });
});

/** Adds or removes a project from the filter, or clears it with null. */
export const toggleProjectScope = action(function* toggleProjectScope(
  draft: IEnvironment,
  projectId: string | null,
): ActionGenerator {
  if (projectId === null) {
    yield* setPreferences(draft, { ProjectScope: [] });
    return;
  }
  const preferences = draft.Local.Preferences;
  const pickable = (yield* select(activeProjects, draft))
    .filter((project) => !preferences.HiddenProjects.includes(project.id))
    .map((project) => project.id);
  const held = [...liveScope(new Set(preferences.ProjectScope), new Set(pickable))];
  yield* setPreferences(draft, {
    ProjectScope: toggled(held, projectId, !held.includes(projectId)),
  });
});

export const toggleShelf = action(function* toggleShelf(
  draft: IEnvironment,
  shelf: "Working" | "Snoozed" | "Settled",
): ActionGenerator {
  const shelves = draft.Local.Shelves;
  if (shelf === "Working") shelves.WorkingOpen = !shelves.WorkingOpen;
  else if (shelf === "Snoozed") shelves.SnoozedOpen = !shelves.SnoozedOpen;
  else shelves.SettledOpen = !shelves.SettledOpen;
});

export const showMoreSettled = action(function* showMoreSettled(
  draft: IEnvironment,
): ActionGenerator {
  draft.Local.Shelves.SettledShown += SETTLED_PAGE;
});

export const toggleViewportDebug = action(function* toggleViewportDebug(
  draft: IEnvironment,
): ActionGenerator {
  draft.Local.ViewportDebug = !draft.Local.ViewportDebug;
});

export const setAppearanceMode = action(function* setAppearanceMode(
  draft: IEnvironment,
  mode: IAppearanceMode,
): ActionGenerator {
  yield* setPreferences(draft, { AppearanceMode: mode });
  yield* applyColorScheme(draft);
});

const applyColorScheme = action(function* applyColorScheme(draft: IEnvironment): ActionGenerator {
  const scheme = yield* select(colorScheme, draft);
  yield* resource(draft, "Device/Appearance").apply(scheme);
  const selectedId = draft.Local.SelectedThreadId;
  const session = selectedId === null ? undefined : draft.Local.ThreadSessions[selectedId];
  if (session?.Terminal.Open === true) yield* handOff(followColorScheme(session.Terminal, scheme));
});

export function* colorScheme(draft: IEnvironment): SelectorGenerator<IColorScheme> {
  return resolveScheme(draft.Local.Preferences.AppearanceMode, draft.Local.SystemDark);
}

export function* sidebarLayout(draft: IEnvironment): SelectorGenerator<ISidebarLayout> {
  const shell = draft.Replica.Shell;
  return layoutSidebar({
    Threads: yield* sidebarThreads(shell),
    Projects: shell.Projects,
    SelectedId: yield* sidebarRowThreadId(shell),
    Now: yield* minute(),
    Subagents: yield* subagentRequests(shell),
    Preferences: draft.Local.Preferences,
    ProjectSort: yield* projectSort(draft),
    Inbox: splitsWorking(draft.Local) ? yield* shellInbox(shell) : null,
    Held: yield* heldRows(shell),
    Shelves: draft.Local.Shelves,
  });
}

/** The sidebar's thread order, and the threads parked in its Settled and Snoozed shelves. */
export function* sidebarStops(
  _draft: IEnvironment,
): SelectorGenerator<{ Order: string[]; Parked: string[] }> {
  const { Order, Sections } = yield* select(sidebarLayout, _draft);
  return {
    Order,
    Parked: [...Sections.Settled, ...Sections.Snoozed].map((row) => row.id),
  };
}

export function* projectSort(draft: IEnvironment): SelectorGenerator<IProjectSort> {
  return draft.Local.ClientSettings?.sidebarProjectSortOrder ?? "manual";
}

export const Appearance = action(function* Appearance(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Device/Appearance">,
) {
  if (isEnded(message)) return;
  draft.Local.SystemDark = message.SystemDark;
  if (message.Mode !== null) draft.Local.Preferences.AppearanceMode = message.Mode;
  yield* handOff(applyColorScheme(draft));
});

named("Device", { Appearance });
