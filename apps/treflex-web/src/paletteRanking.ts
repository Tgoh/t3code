import { insertLead } from "@t3tools/client-runtime/state/thread-search";
import type { KeybindingCommand } from "@t3tools/contracts";
import {
  foldSearchQuery,
  isMessagePhraseMatch,
  isWholeNameMatch,
  PALETTE_MESSAGE_LIMIT,
  PALETTE_SECONDARY_LIMIT,
  PALETTE_THREAD_LIMIT,
  rankSearchGroups,
  scoreSearchTerms,
  scoreThreadSearch,
  type SearchMatchHint,
  type SearchRange,
  threadRecentUse,
  type ThreadSearchSubject,
} from "@t3tools/shared/paletteSearch";

import type { IThemePreview } from "./ThemePreview";
import type { IResultFind } from "./threadSearch";

export const RECENT_THREAD_LIMIT = 12;

export type IPaletteIcon =
  | "new-thread"
  | "add-project"
  | "project"
  | "thread"
  | "files"
  | "contents"
  | "focus"
  | "rename"
  | "link"
  | "guest"
  | "subagents"
  | "workflows"
  | "issues"
  | "pull-requests"
  | "settings"
  | "folder"
  | "theme"
  | "appearance"
  | "light"
  | "dark";

export interface IPaletteItem {
  /** Unique across the palette: `action:…`, `project:<id>`, `thread:<id>`. */
  Value: string;
  Title: string;
  /** Text in the title shown bold, as stock's `New thread in <project>`. */
  Emphasis?: string;
  /** A nested row's parent stem, which starts `Title`: "New thread in " before a project. */
  TitlePrefix?: string;
  Description?: string;
  /** Shown beside the title, where `Description` goes below it. */
  Aside?: string;
  /** Marks the theme or mode in use now. */
  Current?: boolean;
  /** A theme's colors, shown as circles. */
  Swatches?: readonly IThemePreview[];
  SearchTerms: readonly string[];
  Icon: IPaletteIcon;
  /** Thread rows rank by this, with use history, instead of by `SearchTerms`. */
  Thread?: ThreadSearchSubject;
  /** Shows the thread's status and its project, environment, branch and provider line. */
  ThreadId?: string;
  Shortcut?: KeybindingCommand;
  /** Listed last in its group, as the open thread is. */
  Secondary?: boolean;
  /** Opens this nested list instead of running. */
  Submenu?: IPaletteGroup[];
  Timestamp?: string;
  Ranges?: ReadonlyArray<SearchRange>;
  Hint?: SearchMatchHint;
  Snippet?: string;
  /** A message match's query and quality, which decide whether it's an exact phrase. */
  MessageMatch?: { Query: string; Quality: number | undefined };
  /** What a message match searches its thread for as it opens. */
  Find?: IResultFind;
}

export interface IPaletteGroup {
  Value: string;
  Label: string;
  Items: IPaletteItem[];
}

// Follows scorePaletteItem and rankPaletteItem in apps/web/src/components/CommandPalette.logic.ts.
function rankItem(
  item: IPaletteItem,
  query: string,
  now: number,
  options: { readonly typos: boolean },
) {
  const match = item.Thread
    ? scoreThreadSearch(query, item.Thread, now, options)
    : (() => {
        const terms =
          item.Title !== item.SearchTerms[0] ? [item.Title, ...item.SearchTerms] : item.SearchTerms;
        return scoreSearchTerms(query, terms, options);
      })();
  return match && item.Secondary ? { ...match, groupQuality: 0 } : match;
}

// Follows buildRootGroups and the recent threads in apps/web/src/components/CommandPalette.tsx:
// recent means used recently, written in or opened, and the open thread is left out.
export function rootGroups(
  actions: readonly IPaletteItem[],
  threads: readonly IPaletteItem[],
  currentThreadValue: string | null,
): IPaletteGroup[] {
  const recent = threads
    .filter((item) => item.Value !== currentThreadValue)
    .toSorted(
      (left, right) =>
        (right.Thread ? threadRecentUse(right.Thread) : 0) -
        (left.Thread ? threadRecentUse(left.Thread) : 0),
    )
    .slice(0, RECENT_THREAD_LIMIT);
  return [
    ...(actions.length > 0 ? [{ Value: "actions", Label: "Actions", Items: [...actions] }] : []),
    ...(recent.length > 0
      ? [{ Value: "recent-threads", Label: "Recent Threads", Items: recent }]
      : []),
  ];
}

// Follows buildNestedSearchItems in apps/web/src/components/CommandPalette.logic.ts.
function nestedItems(actions: readonly IPaletteItem[], query: string): IPaletteItem[] {
  const topLevel = new Set(actions.map((item) => item.Title));
  const folded = foldSearchQuery(query);
  return actions.flatMap((parent) => {
    if (parent.Submenu === undefined) return [];
    const stem = parent.Title.replace(/(\.\.\.|…)$/u, "");
    if (foldSearchQuery(stem).startsWith(folded)) return [];
    const prefix = stem === parent.Title ? `${stem}: ` : `${stem.trimEnd()} `;
    return parent.Submenu.flatMap((group) =>
      group.Items.flatMap((child) => {
        if (child.Submenu !== undefined) return [];
        const title = `${prefix}${child.Title}`;
        if (topLevel.has(title)) return [];
        const { Emphasis: _emphasis, ...rest } = child;
        return [{ ...rest, Title: title, TitlePrefix: prefix, SearchTerms: [title] }];
      }),
    );
  });
}

/**
 * Follows filterCommandPaletteGroups in apps/web/src/components/CommandPalette.logic.ts. Other
 * message matches than exact phrases and the lead stay in a final group, so late results can't
 * move earlier rows.
 */
export function filterPalette(input: {
  /** The groups on screen: the root's, or a submenu's. */
  groups: readonly IPaletteGroup[];
  query: string;
  inSubmenu: boolean;
  actions: readonly IPaletteItem[];
  projects: readonly IPaletteItem[];
  threads: readonly IPaletteItem[];
  /** Threads whose messages match, best first; threads already listed are skipped. */
  messages: readonly IPaletteItem[];
  /** The value of the message item that leads; see `leadFor`. */
  leadingMessageValue?: string | null;
  now: number;
}): IPaletteGroup[] {
  const actionsOnly = input.query.startsWith(">");
  const query = foldSearchQuery(actionsOnly ? input.query.slice(1) : input.query);
  if (query.length === 0) {
    return actionsOnly
      ? input.groups.filter((group) => group.Value === "actions")
      : [...input.groups];
  }
  const everything = !input.inSubmenu && !actionsOnly;
  const searched = input.groups.filter((group) =>
    actionsOnly ? group.Value === "actions" : input.inSubmenu || group.Value !== "recent-threads",
  );
  if (everything) {
    const nested = nestedItems(input.actions, input.query);
    if (nested.length > 0)
      searched.push({ Value: "nested-search", Label: "Suggestions", Items: nested });
    if (input.threads.length > 0)
      searched.push({ Value: "threads-search", Label: "Threads", Items: [...input.threads] });
    if (input.projects.length > 0)
      searched.push({ Value: "projects-search", Label: "Projects", Items: [...input.projects] });
  }
  const messageItems = everything ? input.messages : [];
  const typed = (actionsOnly ? input.query.slice(1) : input.query).trim();
  const phraseItems = messageItems.filter(
    (item) => item.MessageMatch?.Query === typed && isMessagePhraseMatch(item.MessageMatch.Quality),
  );
  const phraseValues = new Set(phraseItems.map((item) => item.Value));
  const ranked = rankSearchGroups(
    searched.map((group) =>
      group.Value === "threads-search"
        ? {
            group,
            items: group.Items,
            limit:
              PALETTE_THREAD_LIMIT +
              group.Items.filter((item) => item.Secondary).length +
              phraseValues.size,
          }
        : { group, items: group.Items },
    ),
    (item, options) => rankItem(item, query, input.now, options),
  );
  const threadsMatch = ranked.some(({ group }) => group.Value === "threads-search");
  const wholeNames: IPaletteGroup[] = [];
  const groups: IPaletteGroup[] = [];
  const contextOnly = new Set<string>();
  for (const { group, ranked: entries } of ranked) {
    const limit =
      group.Value === "threads-search"
        ? PALETTE_THREAD_LIMIT
        : group.Value === "nested-search" || (everything && threadsMatch)
          ? PALETTE_SECONDARY_LIMIT
          : entries.length;
    const exactItems: IPaletteItem[] = [];
    const items: IPaletteItem[] = [];
    // Secondary items stay below the rest; the sort is stable, so score order holds.
    for (const { item, match } of entries.toSorted(
      (left, right) => Number(left.item.Secondary ?? false) - Number(right.item.Secondary ?? false),
    )) {
      if (exactItems.length + items.length >= limit) break;
      const wholeName = !item.Secondary && phraseValues.size > 0 && isWholeNameMatch(match.quality);
      if (!wholeName && phraseValues.has(item.Value)) continue;
      (wholeName ? exactItems : items).push(withMatch(item, match));
      if ("contextOnly" in match && match.contextOnly === true) contextOnly.add(item.Value);
    }
    if (exactItems.length > 0)
      wholeNames.push({ ...group, Value: `${group.Value}-exact`, Items: exactItems });
    if (items.length > 0) groups.push({ ...group, Items: items });
  }
  if (messageItems.length === 0) return groups;
  const listed = new Set(
    [...wholeNames, ...groups].flatMap((group) => group.Items.map((item) => item.Value)),
  );
  const phrases = phraseItems.filter((item) => !listed.has(item.Value));
  const unlisted = messageItems.filter(
    (item) => !listed.has(item.Value) && !phraseValues.has(item.Value),
  );
  const lead =
    contextOnly.size === 0
      ? undefined
      : unlisted.find((item) => item.Value === input.leadingMessageValue);
  const others = unlisted.filter((item) => item !== lead).slice(0, PALETTE_MESSAGE_LIMIT);
  return [
    ...wholeNames,
    ...(phrases.length > 0
      ? [{ Value: "threads-message-phrases", Label: "In messages", Items: phrases }]
      : []),
    ...groups.map((group) =>
      lead === undefined || group.Value !== "threads-search"
        ? group
        : {
            ...group,
            Items: [...insertLead(group.Items, lead, (item) => contextOnly.has(item.Value))],
          },
    ),
    ...(others.length > 0
      ? [{ Value: "threads-messages", Label: "In messages", Items: others }]
      : []),
  ];
}

function withMatch(
  item: IPaletteItem,
  match: { ranges: ReadonlyArray<SearchRange>; explain?: unknown },
): IPaletteItem {
  if (match.ranges.length > 0) return { ...item, Ranges: match.ranges };
  const hint =
    typeof match.explain === "function"
      ? (match.explain() as SearchMatchHint | undefined)
      : undefined;
  return hint ? { ...item, Hint: hint } : item;
}

export function paletteRows(groups: readonly IPaletteGroup[]): IPaletteItem[] {
  return groups.flatMap((group) => group.Items);
}
