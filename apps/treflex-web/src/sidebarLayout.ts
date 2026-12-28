import {
  adjacentGroupMembers,
  placePinnedGroups,
} from "@t3tools/client-runtime/state/thread-groups";
import { sortInboxThreadsByReturn } from "@t3tools/client-runtime/state/thread-inbox";
import { sortPinnedThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";

import { type IInbox, isWorkingIn } from "./inbox";
import type { IPreferences } from "./Infrastructure/preferences";
import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";
import {
  frontierOf,
  type IOlderCursor,
  type IOlderSettled,
  type ISettledScope,
  isListedSettled,
  settledScope,
  unloadedCount,
} from "./olderSettled";
import { type IProjectSort, orderFolders } from "./projectOrder";
import {
  type IProjectFolder,
  type ISidebarSections,
  type ISubagentRequest,
  projectFolders,
  runCompletedAt,
  sidebarSections,
  threadWorking,
  unhiddenThreads,
} from "./Shell";
import { type ISidebarGroups, sidebarGroups } from "./threadGroups";
import { liveScope, scopeThreads } from "./threadSearch";

/** Which of the sidebar's shelves are open on this page. Not kept across reloads. */
export interface IShelves {
  WorkingOpen: boolean;
  SnoozedOpen: boolean;
  SettledOpen: boolean;
  SettledShown: number;
  /** The last page of older settled threads failed to load. */
  SettledFailed: boolean;
}

export interface ISidebarInput {
  Threads: IWireThreadShell[];
  Projects: Record<string, IWireProject>;
  SelectedId: string | null;
  Now: number;
  Subagents: Record<string, ISubagentRequest>;
  Preferences: IPreferences;
  ProjectSort: IProjectSort;
  /** Which threads read as working, or null while nothing splits them from the rest. */
  Inbox: IInbox | null;
  /** The folders' split as it stood when a hold on the rows began, by thread id. */
  Held: Record<string, boolean> | null;
  Shelves: IShelves;
  /** The settled threads the shell left out, or null when it holds them all. */
  Older: IOlderSettled | null;
  /** Thread groups are on, so each group's rows sit together under its heading. */
  Grouped: boolean;
  /** The Labs sidebar: project folders in send order, whatever `GroupByProject` says. */
  Boring: boolean;
}

/** Grouped by project, pinned threads lead their own folder rather than a Pinned section. */
const pinsInFolders = (input: ISidebarInput) => input.Preferences.GroupByProject && !input.Boring;

const sortable = (value: string | null | undefined) => {
  const at = value == null ? NaN : Date.parse(value);
  return Number.isFinite(at) ? at : 0;
};

const newestFirst =
  (stamps: Map<IWireThreadShell, number>) => (left: IWireThreadShell, right: IWireThreadShell) =>
    stamps.get(right)! - stamps.get(left)! || left.id.localeCompare(right.id);

type IInboxRow = Parameters<typeof sortInboxThreadsByReturn>[0][number] & {
  Thread: IWireThreadShell;
};

// Shells are replaced on change, so an unchanged one keeps its row and stock's cached sort key.
const inboxRows = new WeakMap<IWireThreadShell, IInboxRow>();

function inboxRow(thread: IWireThreadShell): IInboxRow {
  let row = inboxRows.get(thread);
  if (row === undefined) {
    row = {
      Thread: thread,
      id: thread.id as never,
      environmentId: "" as never,
      createdAt: thread.createdAt,
      unsettledAt: thread.unsettledAt,
      activeOrderKey: thread.activeOrderKey,
      activeOrderAt: thread.activeOrderAt,
      archivedAt: thread.archivedAt,
      group: thread.group,
      latestRun: (thread.latestRunId === null
        ? null
        : {
            requestedAt: thread.latestRunRequestedAt ?? null,
            completedAt: runCompletedAt(thread),
          }) as never,
    } as IInboxRow;
    inboxRows.set(thread, row);
  }
  return row;
}

function byReturn(
  threads: IWireThreadShell[],
  inbox: IInbox,
  context: IWireThreadShell[],
): IWireThreadShell[] {
  return sortInboxThreadsByReturn(
    threads.map(inboxRow),
    (row) => inbox.Returns[row.Thread.id],
    context.map(inboxRow),
  ).map((row) => row.Thread);
}

// Follows sortWorkingThreadsBySend in packages/client-runtime/src/state/threadInbox.ts.
function bySend(threads: IWireThreadShell[]): IWireThreadShell[] {
  const stamps = new Map(
    threads.map((thread) => [
      thread,
      Math.max(
        sortable(thread.createdAt),
        sortable(
          thread.latestUserAuthoredMessageAt === undefined
            ? thread.latestRunId === null
              ? null
              : thread.latestRunRequestedAt
            : thread.latestUserAuthoredMessageAt,
        ),
      ),
    ]),
  );
  return threads.toSorted(newestFirst(stamps));
}

export interface ISettledShelf {
  /** The rows to show: a closed shelf keeps only the open thread's. */
  Rows: IWireThreadShell[];
  /** How many rows an open shelf could show from the threads held. */
  Listed: number;
  /** Every settled thread past the filter, held or not. */
  Count: number;
  /** How many of `Count` an open shelf doesn't show yet. */
  Hidden: number;
  Scope: ISettledScope;
  /** Where the next page starts, or null when nothing is left to read. */
  Frontier: IOlderCursor | null;
}

export interface ISidebarLayout {
  /** The project filter, less projects that are gone or hidden. */
  Scope: string[];
  /** Threads past the hidden projects and the filter, which search also reads. */
  Visible: IWireThreadShell[];
  Sections: ISidebarSections;
  Settled: ISettledShelf;
  /** Ordered project folders while grouped by project or boring, else empty. */
  Folders: IProjectFolder[];
  /** The thread groups' headings and rows, or null while thread groups are off. */
  Groups: ISidebarGroups | null;
  /** Thread ids as the sidebar lists them, for next and previous thread. */
  Order: string[];
}

// Follows partitionSidebarThreads in apps/web/src/components/Sidebar.tsx with the Working shelf on.
function workingSplit(
  sections: ISidebarSections,
  inbox: IInbox,
  subagents: Record<string, ISubagentRequest>,
  visible: IWireThreadShell[],
): ISidebarSections {
  const active: IWireThreadShell[] = [];
  const working: IWireThreadShell[] = [];
  for (const thread of sections.Active) {
    const held = isWorkingIn(inbox, thread.id, threadWorking(thread, subagents[thread.id]));
    (held ? working : active).push(thread);
  }
  return { ...sections, Active: byReturn(active, inbox, visible), Working: bySend(working) };
}

/** The threads whose next step is the user's, then those the agent is busy on. */
function waitingFirst(threads: IWireThreadShell[], input: ISidebarInput): IWireThreadShell[] {
  const waiting: IWireThreadShell[] = [];
  const working: IWireThreadShell[] = [];
  for (const thread of threads) {
    const own = threadWorking(thread, input.Subagents[thread.id]);
    const busy =
      input.Held?.[thread.id] ??
      (input.Inbox === null ? own : isWorkingIn(input.Inbox, thread.id, own));
    (busy ? working : waiting).push(thread);
  }
  return [...waiting, ...working];
}

/**
 * The hidden projects that showing again would bring back: an archived one has no folder of its
 * own, so only while it has `threads`.
 */
export function restorableProjects(
  projects: Record<string, IWireProject>,
  hidden: ReadonlySet<string>,
  threads: readonly IWireThreadShell[],
  older: IOlderSettled | null = null,
): IWireProject[] {
  return Object.values(projects)
    .filter(
      (project) =>
        hidden.has(project.id) &&
        (project.archivedAt == null ||
          (older?.Counts[project.id] ?? 0) > 0 ||
          threads.some((thread) => thread.projectId === project.id)),
    )
    .sort((left, right) => left.title.localeCompare(right.title));
}

// Follows the Settled part of deriveThreadListShelves in
// packages/client-runtime/src/state/threadList.ts.
function settledShelf(
  input: ISidebarInput,
  settled: IWireThreadShell[],
  visible: IWireThreadShell[],
  scope: ISettledScope,
): ISettledShelf {
  const { Older: older, SelectedId: selectedId, Shelves: shelves } = input;
  const frontier = frontierOf(older, scope);
  const listed = settled.filter((thread) => isListedSettled(thread, frontier));
  const shown = listed.slice(0, shelves.SettledShown);
  const open = settled.find((thread) => thread.id === selectedId);
  if (open !== undefined && !shown.includes(open)) shown.push(open);
  const count = settled.length + unloadedCount(older, scope.ProjectIds, visible);
  return {
    Rows: shelves.SettledOpen
      ? input.Grouped
        ? together(shown)
        : shown
      : open === undefined
        ? []
        : [open],
    Listed: listed.length,
    Count: count,
    Hidden: Math.max(0, count - shown.length),
    Scope: scope,
    Frontier: frontier,
  };
}

/** The lists with each group's members together, which stay out of Working while they work. */
function groupedSections(
  sorted: ISidebarSections,
  input: ISidebarInput,
  visible: IWireThreadShell[],
): ISidebarSections {
  const { Inbox: inbox, Subagents: subagents } = input;
  const pinned = [...sorted.Pinned];
  const active = [...sorted.Active];
  if (!pinsInFolders(input)) placePinnedGroups(pinned, active);
  const lone = active.filter((thread) => thread.group == null);
  const split =
    inbox === null || pinsInFolders(input)
      ? null
      : workingSplit({ ...sorted, Active: lone }, inbox, subagents, visible);
  const working = split?.Working ?? [];
  const waiting = active.filter((thread) => !working.includes(thread));
  return {
    Pinned: together(sortPinnedThreadsByOrderKey(pinned)),
    Active: together(split === null ? waiting : byReturn(waiting, inbox!, visible), true),
    Working: working,
    Snoozed: together(sorted.Snoozed, true),
    Settled: sorted.Settled,
  };
}

const together = (threads: IWireThreadShell[], groupsFirst = false): IWireThreadShell[] => [
  ...adjacentGroupMembers(threads, groupsFirst),
];

export function layoutSidebar(input: ISidebarInput): ISidebarLayout {
  const { Preferences: preferences, Shelves: shelves, SelectedId: selectedId } = input;
  const hidden = new Set(preferences.HiddenProjects);
  const shown = new Set(
    Object.values(input.Projects)
      .filter((project) => project.archivedAt == null && !hidden.has(project.id))
      .map((project) => project.id),
  );
  const scope = liveScope(new Set(preferences.ProjectScope), shown);
  const visible = scopeThreads(
    unhiddenThreads(input.Threads, hidden, selectedId),
    scope,
    selectedId,
  );
  const sorted = sidebarSections(visible, input.Now, input.Subagents);
  const grouped = input.Grouped ? groupedSections(sorted, input, visible) : null;
  const sections = pinsInFolders(input)
    ? { ...sorted, Pinned: [], Snoozed: grouped?.Snoozed ?? sorted.Snoozed }
    : (grouped ??
      (input.Inbox === null
        ? sorted
        : workingSplit(sorted, input.Inbox, input.Subagents, visible)));
  const foldered = input.Boring || preferences.GroupByProject;
  const headed = input.Grouped && !input.Boring;
  // Follows keepEmptyFolders in apps/web/src/components/Sidebar.tsx while boring.
  const keepsEmpty = (folder: IProjectFolder) =>
    scope.size === 0
      ? !input.Boring || (folder.Project?.pinnedAt != null && folder.Project.archivedAt == null)
      : scope.has(folder.ProjectId);
  const folders = foldered
    ? orderFolders(
        projectFolders(
          input.Boring
            ? bySend(sections.Active)
            : [...sorted.Pinned, ...waitingFirst(sorted.Active, input)],
          input.Projects,
          hidden,
        ).filter((folder) => folder.Threads.length > 0 || keepsEmpty(folder)),
        input.ProjectSort,
        preferences.ProjectOrder,
        visible,
      ).map((folder) => (headed ? { ...folder, Threads: together(folder.Threads) } : folder))
    : [];
  // A closed folder or shelf still lists the open thread, so its row doesn't vanish on settling it.
  const onlySelected = (threads: IWireThreadShell[]) =>
    threads.filter((thread) => thread.id === selectedId);
  const closed = new Set(preferences.ClosedFolders);
  const settled = settledShelf(
    input,
    sections.Settled,
    visible,
    settledScope(Object.keys(input.Projects), hidden, scope),
  );
  const groups = input.Grouped
    ? sidebarGroups({
        Places: [
          { Key: "pinned", Section: "pinned", Threads: sections.Pinned },
          ...(foldered
            ? folders
                .filter((folder) => headed && !closed.has(folder.ProjectId))
                .map((folder) => ({
                  Key: `folder:${folder.ProjectId}`,
                  Section: null,
                  Threads: folder.Threads,
                }))
            : [{ Key: "active", Section: "active" as const, Threads: sections.Active }]),
          {
            Key: "snoozed",
            Section: "snoozed",
            Threads: shelves.SnoozedOpen ? sections.Snoozed : [],
          },
          {
            Key: "settled",
            Section: "settled",
            Threads: shelves.SettledOpen ? settled.Rows : [],
          },
        ],
        InFolders: folders.flatMap((folder) => folder.Threads),
        Loaded: input.Threads,
        Settled: sections.Settled,
        Toggled: preferences.ToggledGroups,
        SelectedId: selectedId,
      })
    : null;
  const order = [
    ...sections.Pinned,
    ...(foldered
      ? folders.flatMap((folder) =>
          closed.has(folder.ProjectId) ? onlySelected(folder.Threads) : folder.Threads,
        )
      : sections.Active),
    ...(shelves.WorkingOpen ? sections.Working : onlySelected(sections.Working)),
    ...(shelves.SnoozedOpen ? sections.Snoozed : onlySelected(sections.Snoozed)),
    ...settled.Rows,
  ]
    .map((thread) => thread.id)
    .filter((id) => groups?.Rows[id]?.Hidden !== true);
  return {
    Scope: [...scope],
    Visible: visible,
    Sections: sections,
    Settled: settled,
    Folders: folders,
    Groups: groups,
    Order: order,
  };
}
