import { toggleThreadGroupCollapse } from "@t3tools/client-runtime/state/thread-groups";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import {
  type ActionGenerator,
  attempt,
  closeResource,
  type OpenGenerator,
  type SelectorGenerator,
  isEnded,
  open,
  openResource,
  resource,
  select,
  handOff,
  named,
  type ResourceDeliveryOf,
  action,
} from "treflex";

import { codeThemeFor, type ICodeTheme } from "./codeThemes";
import type { IAppearanceMode, IColorScheme } from "./colorScheme";
import { type IStageMark, serverStage, stageMark, themeShowsArt } from "./environmentIdentity";
import { appliedTheme, bootTheme, type IAppliedTheme } from "./themes";
import { activeProjects, type IEnvironment } from "./Environment";
import { minute } from "./Infrastructure/clock";
import { olderSettledEffect } from "./Infrastructure/commandEffects";
import { type IPreferences, storePreferencesEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";
import type { IProjectSort } from "./projectOrder";
import {
  heldRows,
  holdOlderPage,
  notifyScope,
  shellInbox,
  sidebarRowThreadId,
  sidebarThreads,
  splitsWorking,
  subagentRequests,
  threadGroupsOn,
} from "./Shell";
import { SETTLED_PAGE } from "./olderSettled";
import { type ISidebarLayout, layoutSidebar } from "./sidebarLayout";
import { autoRefreshLimits } from "./Settings";
import { applyTerminalLook } from "./Terminal";
import type { IGroupSection } from "./threadGroups";
import { loadUsage, usageDays, usageMetric } from "./UsagePage";
import { liveScope } from "./threadSearch";

declare module "treflex" {
  interface ResourceRegistry {
    "Device/Appearance": { type: "appearance" };
    "Device/ThemeBackground": { type: "themeBackground" };
  }
}

/** Opens what keeps `Local`'s system scheme current. */
export function* followDevice(draft: IEnvironment): ActionGenerator {
  yield* openResource(draft, "Device/Appearance", { type: "appearance", action: Appearance });
}

// Follows closeHiddenPending in apps/web/src/components/ThreadNotificationCoordinator.tsx.
/** Closes what already shows for a thread the sidebar's project filter leaves out. */
export function* closeFilteredNotifications(draft: IEnvironment): ActionGenerator {
  const { Shell } = draft.Replica;
  const scope = new Set(yield* select(notifyScope, Shell));
  if (scope.size === 0) return;
  const shown = Object.values(Shell.Threads).filter((thread) => scope.has(thread.projectId));
  yield* resource(draft, "Notify/Device").filtered(shown.map((thread) => thread.id));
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
  if (patch.ProjectScope !== undefined || patch.HiddenProjects !== undefined) {
    yield* closeFilteredNotifications(draft);
    yield* handOff(fillSettled(draft));
  }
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

/** Folds or unfolds a thread group. Snoozed and Settled remember theirs apart from the lists above. */
export const toggleGroup = action(function* toggleGroup(
  draft: IEnvironment,
  section: IGroupSection,
  groupId: string,
): ActionGenerator {
  const held = draft.Local.Preferences.ToggledGroups;
  yield* setPreferences(draft, {
    ToggledGroups: toggleThreadGroupCollapse(held, section, groupId),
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
  else {
    shelves.SettledOpen = !shelves.SettledOpen;
    yield* handOff(fillSettled(draft));
  }
});

export const showMoreSettled = action(function* showMoreSettled(
  draft: IEnvironment,
): ActionGenerator {
  const shelves = draft.Local.Shelves;
  // The page that failed was already counted when it was first asked for.
  if (!shelves.SettledFailed) shelves.SettledShown += SETTLED_PAGE;
  yield* handOff(fillSettled(draft));
});

// Follows wantedOlderSettledPages in packages/client-runtime/src/state/olderSettledThreads.ts and
// useOlderSettledShelfGrowth in apps/web/src/state/olderSettledShelf.ts.
/** Reads pages of older settled threads until the open Settled shelf has as many rows as it shows. */
export const fillSettled = action(
  function* fillSettled(draft: IEnvironment): OpenGenerator {
    const shelves = draft.Local.Shelves;
    shelves.SettledFailed = false;
    while (shelves.SettledOpen) {
      const { Listed, Scope, Frontier } = (yield* select(sidebarLayout, draft)).Settled;
      if (Frontier === null || Listed >= shelves.SettledShown) return;
      const [failure, page] = yield* attempt(
        open(
          olderSettledEffect({
            EnvironmentId: draft.EnvironmentId,
            Before: { ...Frontier },
            ProjectIds: Scope.ProjectIds,
            Limit: SETTLED_PAGE,
          }),
        ),
        ServerError,
      );
      if (failure) {
        shelves.SettledFailed = true;
        return;
      }
      yield* holdOlderPage(draft.Replica.Shell, Scope, page);
    }
  },
  { whileRunning: "ignore" },
);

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

export const setSeparateFonts = action(function* setSeparateFonts(
  draft: IEnvironment,
  separate: boolean,
): ActionGenerator {
  yield* setPreferences(draft, { SeparateFonts: separate });
  yield* applyTerminalLook(draft);
});

export const applyColorScheme = action(function* applyColorScheme(
  draft: IEnvironment,
): ActionGenerator {
  yield* resource(draft, "Device/Appearance").apply(
    yield* select(paintedTheme, draft),
    bootTheme(draft.Local.Themes),
  );
  yield* followThemeBackground(draft);
  yield* applyTerminalLook(draft);
});

/** Opens the image the server publishes beside the theme in use, or closes the last one's. */
export function* followThemeBackground(draft: IEnvironment): ActionGenerator {
  const { Themes, Preferences, SystemDark } = draft.Local;
  // The editor's draft keeps the image of the theme it covers.
  const { Id } = appliedTheme({ ...Themes, Draft: null }, Preferences.AppearanceMode, SystemDark);
  const revision = Themes.Saved.some((theme) => theme.id === Id)
    ? undefined
    : draft.Replica.Config?.environmentThemes?.find((theme) => theme.id === Id)?.background;
  if (Id === null || revision === undefined) {
    yield* closeResource(draft, "Device/ThemeBackground");
    return;
  }
  yield* openResource(draft, "Device/ThemeBackground", {
    type: "themeBackground",
    params: { EnvironmentId: draft.EnvironmentId, ThemeId: Id, Revision: revision },
  });
}

/** The theme the page is painted in, and the scheme it's painted for. */
export function* paintedTheme(draft: IEnvironment): SelectorGenerator<IAppliedTheme> {
  const { Themes, Preferences, SystemDark } = draft.Local;
  return appliedTheme(Themes, Preferences.AppearanceMode, SystemDark);
}

export function* colorScheme(draft: IEnvironment): SelectorGenerator<IColorScheme> {
  return (yield* paintedTheme(draft)).Scheme;
}

/** What code is colored in, wherever it shows. */
export function* codeTheme(draft: IEnvironment): SelectorGenerator<ICodeTheme> {
  const { Scheme, Syntax } = yield* paintedTheme(draft);
  return codeThemeFor(Scheme, Syntax);
}

export function* shownStage(draft: IEnvironment): SelectorGenerator<IStageMark> {
  return stageMark(
    draft.Local.ClientSettings?.environmentIdentificationMode ??
      DEFAULT_CLIENT_SETTINGS.environmentIdentificationMode,
    serverStage(draft.Replica.Config?.environment?.serverVersion ?? null),
    themeShowsArt((yield* paintedTheme(draft)).Id),
  );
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
    Older: shell.OlderSettled,
    Grouped: yield* threadGroupsOn(shell),
    Boring: draft.Local.ClientSettings?.boringSidebarEnabled === true,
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
  if (message.Themes !== null) Object.assign(draft.Local.Themes, message.Themes);
  yield* handOff(applyColorScheme(draft));
});

named("Device", { Appearance });
