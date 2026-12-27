import { sortInboxThreadsByReturn } from "@t3tools/client-runtime/state/thread-inbox";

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
}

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
  /** Ordered project folders while grouped by project, else empty. */
  Folders: IProjectFolder[];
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
    Rows: shelves.SettledOpen ? shown : open === undefined ? [] : [open],
    Listed: listed.length,
    Count: count,
    Hidden: Math.max(0, count - shown.length),
    Scope: scope,
    Frontier: frontier,
  };
}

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
  // Grouped by project, pinned threads lead their own folder rather than a Pinned section.
  const sections = preferences.GroupByProject
    ? { ...sorted, Pinned: [] }
    : input.Inbox === null
      ? sorted
      : workingSplit(sorted, input.Inbox, input.Subagents, visible);
  const folders = preferences.GroupByProject
    ? orderFolders(
        projectFolders(
          [...sorted.Pinned, ...waitingFirst(sorted.Active, input)],
          input.Projects,
          hidden,
        ).filter(
          (folder) => scope.size === 0 || scope.has(folder.ProjectId) || folder.Threads.length > 0,
        ),
        input.ProjectSort,
        preferences.ProjectOrder,
        visible,
      )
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
  const order = [
    ...sections.Pinned,
    ...(preferences.GroupByProject
      ? folders.flatMap((folder) =>
          closed.has(folder.ProjectId) ? onlySelected(folder.Threads) : folder.Threads,
        )
      : sections.Active),
    ...(shelves.WorkingOpen ? sections.Working : onlySelected(sections.Working)),
    ...(shelves.SnoozedOpen ? sections.Snoozed : onlySelected(sections.Snoozed)),
    ...settled.Rows,
  ].map((thread) => thread.id);
  return {
    Scope: [...scope],
    Visible: visible,
    Sections: sections,
    Settled: settled,
    Folders: folders,
    Order: order,
  };
}
