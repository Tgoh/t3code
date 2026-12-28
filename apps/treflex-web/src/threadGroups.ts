import {
  createListedThreadGroupsCache,
  threadGroupCollapsed,
  threadGroupEditTargets,
  threadGroupIcons,
  threadGroupPinTargets,
  threadGroups,
  pinnedThreadsByGroup,
} from "@t3tools/client-runtime/state/thread-groups";
import type { ProjectIconColor, ThreadGroup } from "@t3tools/contracts";

import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";

export type IThreadGroup = NonNullable<IWireThreadShell["group"]>;

export type IGroupSection = "active" | "pinned" | "snoozed" | "settled";

// Follows Outline in apps/web/src/components/sidebar/SidebarThreadGroup.tsx.
export interface IGroupHeading {
  Id: string;
  /** With the icon of the first member that has one, as only some members may carry it. */
  Group: IThreadGroup;
  Section: IGroupSection;
  Members: IWireThreadShell[];
  /** `Members` and, under a project folder, the group's threads in the other folders too. */
  Whole: IWireThreadShell[];
  /** The Settled shelf lists only some of the group's settled threads. */
  Partial: boolean;
  /** Its members are in more than one project. */
  Mixed: boolean;
  /** Holds the open thread. */
  Active: boolean;
  Collapsed: boolean;
  /** When every member wakes, if that's one time. */
  WakeAt: string | null;
}

export interface IGroupedRow {
  Heading: string;
  First: boolean;
  /** The last of the group's rows that shows. */
  Last: boolean;
  /** Its group is collapsed, and it isn't the open thread. */
  Hidden: boolean;
}

export interface ISidebarGroups {
  Headings: Record<string, IGroupHeading>;
  /** By thread id. A row under a closed folder or shelf has none. */
  Rows: Record<string, IGroupedRow>;
}

/** Some of the sidebar's rows, with each group's members already together. */
export interface IGroupPlace {
  /** Names the place in its headings' ids. */
  Key: string;
  /** Null for a project folder, which holds pinned threads and the rest. */
  Section: IGroupSection | null;
  Threads: IWireThreadShell[];
}

export function sidebarGroups(input: {
  Places: IGroupPlace[];
  /** The threads in every project folder, closed ones included. */
  InFolders: IWireThreadShell[];
  /** Every loaded thread, as the member that has the icon may be out of sight. */
  Loaded: IWireThreadShell[];
  Settled: IWireThreadShell[];
  Toggled: string[];
  SelectedId: string | null;
}): ISidebarGroups {
  const toggled = new Set(input.Toggled);
  const icons = threadGroupIcons(input.Loaded as never);
  const settled = threadGroups(input.Settled);
  const inFolders = threadGroups(input.InFolders);
  const headings: ISidebarGroups["Headings"] = {};
  const rows: ISidebarGroups["Rows"] = {};
  for (const place of input.Places) {
    for (const [groupId, members] of threadGroups(place.Threads)) {
      const whole = place.Section === null ? (inFolders.get(groupId) ?? members) : members;
      const section =
        place.Section ??
        (whole.some((thread) => thread.pinnedAt != null)
          ? ("pinned" as const)
          : ("active" as const));
      const id = `${place.Key}:${groupId}`;
      const held = members[0]!.group!;
      const icon = icons.get(groupId);
      const collapsed = threadGroupCollapsed(section, groupId, toggled);
      const wakeAt = members[0]!.snoozedUntil ?? null;
      headings[id] = {
        Id: id,
        Group: icon === undefined ? held : { ...held, icon },
        Section: section,
        Members: members,
        Whole: whole,
        Partial: section === "settled" && (settled.get(groupId)?.length ?? 0) > members.length,
        Mixed: members.some((thread) => thread.projectId !== members[0]!.projectId),
        Active: members.some((thread) => thread.id === input.SelectedId),
        Collapsed: collapsed,
        WakeAt:
          section === "snoozed" && members.every((thread) => thread.snoozedUntil === wakeAt)
            ? wakeAt
            : null,
      };
      const last = members.findLast((thread) => !collapsed || thread.id === input.SelectedId);
      for (const thread of members)
        rows[thread.id] = {
          Heading: id,
          First: thread === members[0],
          Last: thread === last,
          Hidden: collapsed && thread.id !== input.SelectedId,
        };
    }
  }
  return { Headings: headings, Rows: rows };
}

/** The rows of a list, where a string is the id of the group heading that goes there. */
export function groupedRows(
  threads: IWireThreadShell[],
  groups: ISidebarGroups | null,
): Array<IWireThreadShell | string> {
  if (groups === null) return threads;
  return threads.flatMap((thread): Array<IWireThreadShell | string> => {
    const row = groups.Rows[thread.id];
    if (row === undefined) return [thread];
    return [...(row.First ? [row.Heading] : []), ...(row.Hidden ? [] : [thread])];
  });
}

/** The groups a menu offers for `threads`: each one that doesn't already hold them all. */
export function joinableGroups(
  threads: readonly IWireThreadShell[],
  loaded: readonly IWireThreadShell[],
): IThreadGroup[] {
  return createListedThreadGroupsCache()(loaded as never).filter((group) =>
    threads.some((thread) => thread.group?.id !== group.id),
  ) as IThreadGroup[];
}

/** Every thread an edit of the group covers, those a filter hides included. */
export const groupMembers = (
  loaded: readonly IWireThreadShell[],
  groupId: string,
): IWireThreadShell[] => threadGroupEditTargets(loaded as never, groupId) as never;

/** What Pin group or Unpin group acts on. */
export const pinTargets = (
  heading: IGroupHeading,
  loaded: readonly IWireThreadShell[],
): IWireThreadShell[] => [
  ...(threadGroupPinTargets(
    { section: heading.Section, groupId: heading.Group.id },
    heading.Whole as never,
    pinnedThreadsByGroup(loaded as never) as never,
  ) as readonly IWireThreadShell[]),
];

// Follows threadGroupDestinations in apps/web/src/components/Sidebar.logic.ts.
/** The projects a new thread in the group can start in: each open one that holds a member. */
export function groupDestinations(
  members: readonly IWireThreadShell[],
  projects: Record<string, IWireProject>,
): IWireProject[] {
  return [...new Set(members.map((thread) => thread.projectId))].flatMap((id) => {
    const project = projects[id];
    return project === undefined || project.archivedAt != null ? [] : [project];
  });
}

export type IGroupDrop = { Group: IThreadGroup | null };

/**
 * What dropping `threads` on a row does: join its group, or leave theirs over a row with none. Null
 * where a drop does nothing. `isParked` tells a snoozed or settled row, which takes no drop.
 */
export function groupDrop(
  threads: readonly IWireThreadShell[],
  target: IWireThreadShell | IGroupHeading,
  isParked: (thread: IWireThreadShell) => boolean,
): IGroupDrop | null {
  const heading = "Members" in target ? target : null;
  const row = heading === null ? (target as IWireThreadShell) : heading.Members[0]!;
  if (threads.length === 0 || isParked(row) || threads.some(isParked)) return null;
  const group = heading?.Group ?? row.group ?? null;
  if (group !== null)
    return threads.some((thread) => thread.group?.id !== group.id) ? { Group: group } : null;
  const leaves = threads.some((thread) => thread.group != null);
  return leaves && threads.every((thread) => thread.id !== row.id) ? { Group: null } : null;
}

export function groupColor(group: Pick<ThreadGroup, "icon"> | null): ProjectIconColor | undefined {
  const icon = group?.icon;
  return icon == null || icon.kind === "emoji" ? undefined : icon.color;
}

// Each is `tintClassName` of apps/web/src/projectIconColors.ts on the `after` pseudo-element, as a
// folder's rows draw their guide line with `before`.
export const GROUP_TINTS: Record<ProjectIconColor, string> = {
  gray: "after:bg-gray-500/8 dark:after:bg-gray-400/10",
  red: "after:bg-red-500/8 dark:after:bg-red-400/10",
  orange: "after:bg-orange-500/8 dark:after:bg-orange-400/10",
  amber: "after:bg-amber-500/8 dark:after:bg-amber-400/10",
  yellow: "after:bg-yellow-500/8 dark:after:bg-yellow-400/10",
  lime: "after:bg-lime-500/8 dark:after:bg-lime-400/10",
  green: "after:bg-green-500/8 dark:after:bg-green-400/10",
  emerald: "after:bg-emerald-500/8 dark:after:bg-emerald-400/10",
  teal: "after:bg-teal-500/8 dark:after:bg-teal-400/10",
  cyan: "after:bg-cyan-500/8 dark:after:bg-cyan-400/10",
  sky: "after:bg-sky-500/8 dark:after:bg-sky-400/10",
  blue: "after:bg-blue-500/8 dark:after:bg-blue-400/10",
  indigo: "after:bg-indigo-500/8 dark:after:bg-indigo-400/10",
  violet: "after:bg-violet-500/8 dark:after:bg-violet-400/10",
  purple: "after:bg-purple-500/8 dark:after:bg-purple-400/10",
  fuchsia: "after:bg-fuchsia-500/8 dark:after:bg-fuchsia-400/10",
  pink: "after:bg-pink-500/8 dark:after:bg-pink-400/10",
  rose: "after:bg-rose-500/8 dark:after:bg-rose-400/10",
};
