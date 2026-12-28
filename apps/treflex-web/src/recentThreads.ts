import type { KeybindingCommand } from "@t3tools/contracts";

// Follows recentThreadSwitcher.logic.ts and recentThreadVisits.logic.ts in
// apps/web/src/components/recentThreads.

export const RECENT_THREAD_LIMIT = 10;

export interface IRecentThreads {
  ThreadIds: readonly string[];
  /** How many of them were opened in this window; the rest fill the list up. */
  Visited: number;
}

/** This window's visits, newest first and never cut, then the most recently used others up to the limit. */
export function recentThreads(
  visits: readonly string[],
  openable: (threadId: string) => boolean,
  others: readonly { ThreadId: string; RecentUse: number }[],
): IRecentThreads {
  const visited = visits.filter(openable);
  const seen = new Set(visited);
  const filling = others
    .filter(({ ThreadId }) => !seen.has(ThreadId) && openable(ThreadId))
    .toSorted((left, right) => right.RecentUse - left.RecentUse)
    .slice(0, Math.max(0, RECENT_THREAD_LIMIT - visited.length));
  return {
    ThreadIds: [...visited, ...filling.map(({ ThreadId }) => ThreadId)],
    Visited: visited.length,
  };
}

export interface ISwitcher {
  Order: readonly string[];
  Highlight: number;
  Shown: boolean;
  /** The first thread isn't on screen, as while a page covers it, so choosing it goes somewhere. */
  Covered: boolean;
}

export type ISwitcherEvent =
  | { Kind: "tab"; Backwards: boolean }
  | { Kind: "show" }
  | { Kind: "commit" }
  | { Kind: "choose"; Index: number }
  | { Kind: "cancel" };

export interface ISwitcherStep {
  Switcher: ISwitcher | null;
  /** The thread to open. */
  Target: string | null;
}

const CLOSED: ISwitcherStep = { Switcher: null, Target: null };

/** Null when there's nothing to switch to. */
export function openSwitcher(
  recent: IRecentThreads,
  options: { Backwards: boolean; Covered: boolean },
): ISwitcher | null {
  const order = recent.ThreadIds;
  if (order.length < (options.Covered ? 1 : 2)) return null;
  const back = recent.Visited >= 2 ? recent.Visited - 1 : order.length - 1;
  return {
    Order: order,
    Highlight: options.Covered ? 0 : options.Backwards ? back : 1,
    Shown: false,
    Covered: options.Covered,
  };
}

function choose(held: ISwitcher, index: number): ISwitcherStep {
  const threadId = held.Order[index];
  return threadId === undefined || (index === 0 && !held.Covered)
    ? CLOSED
    : { Switcher: null, Target: threadId };
}

export function stepSwitcher(held: ISwitcher, event: ISwitcherEvent): ISwitcherStep {
  switch (event.Kind) {
    case "tab": {
      const count = held.Order.length;
      const highlight = (held.Highlight + (event.Backwards ? -1 : 1) + count) % count;
      return { Switcher: { ...held, Highlight: highlight, Shown: true }, Target: null };
    }
    case "show":
      return { Switcher: { ...held, Shown: true }, Target: null };
    case "commit":
      return choose(held, held.Highlight);
    case "choose":
      return choose(held, event.Index);
    case "cancel":
      return CLOSED;
  }
}

/** What a key does while the switcher is open, which it is for as long as Ctrl is held. */
export function switcherKeyEvent(
  press: { key: string; ctrlKey: boolean; shiftKey: boolean },
  command: KeybindingCommand | null,
): ISwitcherEvent | null {
  if (press.key === "Escape") return { Kind: "cancel" };
  // Ctrl was let go where this window couldn't hear it.
  if (!press.ctrlKey) return { Kind: "commit" };
  if (command === "thread.recent.next") return { Kind: "tab", Backwards: false };
  if (command === "thread.recent.previous") return { Kind: "tab", Backwards: true };
  if (press.key === "Tab") return { Kind: "tab", Backwards: press.shiftKey };
  if (press.key === "Enter") return { Kind: "commit" };
  return null;
}
