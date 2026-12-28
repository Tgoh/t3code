import { INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
} from "treflex";

import { type IEnvironment, selectThread, sessionOf } from "./Environment";
import { type IClosedTab, storeClosedTabsEffect } from "./Infrastructure/closedTabsMemory";
import { threadFamilyEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import { surfaceOf } from "./RightPanel";
import { shellSynchronized } from "./Shell";
import { reopenSurface } from "./ThreadSession";

const TABS_KEPT = 20;

const sameTab = (left: IClosedTab, right: IClosedTab) =>
  left.ThreadId === right.ThreadId && left.SurfaceId === right.SurfaceId;

function* keepTabs(draft: IEnvironment, tabs: IClosedTab[]): ActionGenerator {
  if (tabs.length === 0 && draft.Local.ClosedTabs.length === 0) return;
  draft.Local.ClosedTabs = tabs;
  yield* storeClosedTabsEffect({
    Tabs: tabs.filter(
      ({ Surface }) =>
        Surface.Kind !== "browser" || Surface.Page.ProfileId !== INCOGNITO_BROWSER_PROFILE_ID,
    ),
  });
}

// Follows `remember` in apps/web/src/closedViewStore.ts.
/** Remembers tabs the person closed, the last of `closed` as the first to come back. */
export function* rememberClosed(draft: IEnvironment, closed: IClosedTab[]): ActionGenerator {
  const others = draft.Local.ClosedTabs.filter((held) => !closed.some((tab) => sameTab(held, tab)));
  yield* keepTabs(draft, [...closed.toReversed(), ...others].slice(0, TABS_KEPT));
}

/** Forgets the closed tabs of a thread that's gone, and those that showed it. */
export function* forgetClosed(draft: IEnvironment, threadId: string): ActionGenerator {
  const kept = draft.Local.ClosedTabs.filter(
    ({ ThreadId, Surface }) =>
      ThreadId !== threadId && !(Surface.Kind === "thread" && Surface.ThreadId === threadId),
  );
  if (kept.length < draft.Local.ClosedTabs.length) yield* keepTabs(draft, kept);
}

function* closedTabs(draft: IEnvironment): SelectorGenerator<IClosedTab[]> {
  return draft.Local.ClosedTabs;
}

// Follows planNextReopen in apps/web/src/reopenClosedView.ts and its caller, ReopenClosedViewShortcut.tsx.
/**
 * Brings back the tab closed last, and opens its thread. One already on its panel is forgotten, and
 * one whose thread, or side thread, can't be found is passed over.
 */
export const reopenClosedTab = action(
  function* reopenClosedTab(draft: IEnvironment): OpenGenerator {
    const { SelectedThreadId, View } = draft.Local;
    const found = new Map<string, boolean>();
    for (const tab of yield* select(closedTabs, draft)) {
      const needed =
        tab.Surface.Kind === "thread" ? [tab.ThreadId, tab.Surface.ThreadId] : [tab.ThreadId];
      for (const threadId of needed) {
        if (draft.Replica.Shell.Threads[threadId] !== undefined || found.has(threadId)) continue;
        // The shell leaves out older settled threads and idle subagents, so only the server knows.
        if (!(yield* select(shellSynchronized, draft.Replica.Shell))) return;
        const [failure, family] = yield* attempt(
          open(threadFamilyEffect({ EnvironmentId: draft.EnvironmentId, ThreadId: threadId })),
          ServerError,
        );
        if (failure) {
          yield* toastFailure("Could not reopen view", failure);
          return;
        }
        found.set(
          threadId,
          family.Threads.some((thread) => thread.id === threadId),
        );
      }
      if (draft.Local.SelectedThreadId !== SelectedThreadId || draft.Local.View !== View) return;
      if (needed.some((threadId) => found.get(threadId) === false)) continue;
      const session = yield* sessionOf(draft, tab.ThreadId);
      const { Right } = session.Panels;
      const alreadyOpen = Right.Open && surfaceOf(Right, tab.SurfaceId) !== null;
      yield* keepTabs(
        draft,
        draft.Local.ClosedTabs.filter((held) => !sameTab(held, tab)),
      );
      if (alreadyOpen) continue;
      yield* selectThread(draft, tab.ThreadId);
      yield* reopenSurface(session, tab.Surface);
      return;
    }
  },
  { whileRunning: "ignore" },
);
