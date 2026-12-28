import { projectEntryPath } from "@t3tools/client-runtime/project-entry-path";
import { isHostPath } from "@t3tools/shared/path";

import type { IDiffPanel } from "./Diff";
import { type IFilePanel, type IFileSource, isFolder } from "./FilePanel";
import type { IFileTree } from "./FileTree";
import { type IPullRequestPanel, pullRequestKey } from "./PullRequest";
import type { ISubagentFamily } from "./subagentsOverview";
import type { ITerminal } from "./Terminal";

// Follows ThreadRightPanelState and RightPanelSurface in apps/web/src/rightPanelStore.ts.
export type ISurface =
  | { Kind: "diff"; Panel: IDiffPanel }
  | { Kind: "file"; Panel: IFilePanel }
  /** The workspace's own folder. A folder below it is a `file` whose path names a folder. */
  | {
      Kind: "files";
      Cwd: string;
      /** The deeper path its breadcrumbs keep after going up, or null. */
      Trail: string | null;
    }
  | { Kind: "pullRequest"; Panel: IPullRequestPanel }
  | { Kind: "pullRequests" }
  /** `Id` is its first shell's id, kept once that shell is closed. */
  | { Kind: "terminal"; Id: string; Panel: ITerminal }
  | { Kind: "subagents" }
  | { Kind: "thread"; ThreadId: string };

export interface IRightPanel {
  Open: boolean;
  /** An open panel fills the thread's whole area. */
  Maximized: boolean;
  /** The dragged width in pixels, or null for the default. */
  Width: number | null;
  /** The tabs, in their shown order. */
  Surfaces: ISurface[];
  /** The `surfaceId` of the tab in front, kept while the panel is hidden. Null without tabs. */
  FrontId: string | null;
  /** An open file has the folder browser beside it. */
  Explorer: boolean;
  /** The folder browser last shown, kept with its open folders while other tabs are in front. */
  Tree: IFileTree | null;
  /** What the Subagents tab read, once it has shown. */
  Family: ISubagentFamily | null;
}

export const getDefaultRightPanel = (): IRightPanel => ({
  Open: false,
  Maximized: false,
  Width: null,
  Surfaces: [],
  FrontId: null,
  Explorer: false,
  Tree: null,
  Family: null,
});

export const DIFF_SURFACE = "diff";
export const FILES_SURFACE = "files";
export const SUBAGENTS_SURFACE = "subagents";
export const threadSurfaceId = (threadId: string): string => `thread:${threadId}`;

export const fileSurfaceId = (source: IFileSource): string =>
  source.Kind === "workspace" ? `file:${source.Path}` : `attachment:${source.Id}`;

export function surfaceId(surface: ISurface): string {
  switch (surface.Kind) {
    case "diff":
      return DIFF_SURFACE;
    case "file":
      return fileSurfaceId(surface.Panel.Source);
    case "files":
      return FILES_SURFACE;
    case "pullRequest":
      return `pull-request:${pullRequestKey(surface.Panel.Reference)}`;
    case "pullRequests":
      return "pull-requests";
    case "terminal":
      return `terminal:${surface.Id}`;
    case "subagents":
      return SUBAGENTS_SURFACE;
    case "thread":
      return threadSurfaceId(surface.ThreadId);
  }
}

export const surfaceOf = (panel: IRightPanel, id: string | null): ISurface | null =>
  panel.Surfaces.find((surface) => surfaceId(surface) === id) ?? null;

/** The tab on screen. */
export const shownSurface = (panel: IRightPanel): ISurface | null =>
  panel.Open ? surfaceOf(panel, panel.FrontId) : null;

export function diffOf(panel: IRightPanel): IDiffPanel | null {
  const held = surfaceOf(panel, DIFF_SURFACE);
  return held?.Kind === "diff" ? held.Panel : null;
}

export const pullRequestsOf = (panel: IRightPanel): IPullRequestPanel[] =>
  panel.Surfaces.flatMap((surface) => (surface.Kind === "pullRequest" ? [surface.Panel] : []));

export type ITerminalSurface = Extract<ISurface, { Kind: "terminal" }>;

export const terminalTabsOf = (panel: IRightPanel): ITerminalSurface[] =>
  panel.Surfaces.filter((surface) => surface.Kind === "terminal");

/** The terminal tab on screen. */
export function terminalOf(panel: IRightPanel): ITerminal | null {
  const shown = shownSurface(panel);
  return shown?.Kind === "terminal" ? shown.Panel : null;
}

/** The file on screen. */
export function fileOf(panel: IRightPanel): IFilePanel | null {
  const shown = shownSurface(panel);
  return shown?.Kind === "file" ? shown.Panel : null;
}

export const isPreviewTab = (surface: ISurface): boolean =>
  surface.Kind === "file" && surface.Panel.Preview;

export interface IShownTree {
  Root: string;
  /** The root is a folder outside the workspace. */
  Host: boolean;
  /** The entry the tab is on, or null at the root. */
  Path: string | null;
  PathIsFolder: boolean;
  /** Changes when a link asks for the same path again. */
  RevealId: number;
}

// Follows shouldShowFileExplorer in apps/web/src/components/files/filePreviewMode.ts.
/** The folder browser the tab on screen shows, alone or beside its file. */
export function shownTree(panel: IRightPanel): IShownTree | null {
  const shown = shownSurface(panel);
  if (shown?.Kind === "files")
    return { Root: shown.Cwd, Host: false, Path: null, PathIsFolder: false, RevealId: 0 };
  if (shown?.Kind !== "file" || shown.Panel.Source.Kind !== "workspace") return null;
  const { Path, Cwd } = shown.Panel.Source;
  const folder = isFolder(shown.Panel);
  if (isHostPath(Path))
    return folder ? { Root: Path, Host: true, Path: null, PathIsFolder: false, RevealId: 0 } : null;
  if (!folder && !panel.Explorer) return null;
  return {
    Root: Cwd,
    Host: false,
    Path: projectEntryPath(Path),
    PathIsFolder: folder,
    RevealId: shown.Panel.RevealId,
  };
}

/** The side thread on screen, the only one whose stream stays open. */
export function sideThreadOf(panel: IRightPanel): string | null {
  const shown = shownSurface(panel);
  return shown?.Kind === "thread" ? shown.ThreadId : null;
}

/** Shows a surface in front, in the tab that already holds it or in a new last one. */
export function openSurface(panel: IRightPanel, surface: ISurface): void {
  const id = surfaceId(surface);
  const at = panel.Surfaces.findIndex((held) => surfaceId(held) === id);
  if (at === -1) panel.Surfaces.push(surface);
  else panel.Surfaces[at] = surface;
  bringForward(panel, id);
}

export function bringForward(panel: IRightPanel, id: string): void {
  panel.Open = true;
  panel.FrontId = id;
}

/** Takes the panel off screen with its tabs kept. */
export function hidePanel(panel: IRightPanel): void {
  panel.Open = false;
  panel.Maximized = false;
}

// Follows withoutSurfaces in apps/web/src/rightPanelStore.ts.
/** Takes tabs out. One in front gives way to its right neighbour, else its left. */
export function removeSurfaces(panel: IRightPanel, ids: readonly string[]): void {
  const stays = (surface: ISurface) => !ids.includes(surfaceId(surface));
  const kept = panel.Surfaces.filter(stays);
  const front = panel.Surfaces.findIndex((held) => surfaceId(held) === panel.FrontId);
  if (front !== -1 && !stays(panel.Surfaces[front]!)) {
    const before = panel.Surfaces.slice(0, front).filter(stays).length;
    const next = kept[Math.min(before, kept.length - 1)];
    panel.FrontId = next === undefined ? null : surfaceId(next);
    if (next === undefined) panel.Open = false;
  }
  panel.Surfaces = kept;
}

// Follows moveSurfaces in apps/web/src/rightPanelStore.ts.
/** The order after `ids` move together to the target's place, or null when nothing moves. */
export function movedOrder(
  order: readonly string[],
  ids: readonly string[],
  targetId: string,
): string[] | null {
  const first = order.findIndex((id) => ids.includes(id));
  const rest = order.filter((id) => !ids.includes(id));
  const target = rest.indexOf(targetId);
  if (first === -1 || target === -1) return null;
  const rightward = first < order.indexOf(targetId);
  rest.splice(target + (rightward ? 1 : 0), 0, ...order.filter((id) => ids.includes(id)));
  return rest;
}
