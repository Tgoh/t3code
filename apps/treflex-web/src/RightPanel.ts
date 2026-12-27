import type { IDiffPanel } from "./Diff";
import type { IFilePanel, IFileSource } from "./FilePanel";

// Follows ThreadRightPanelState and RightPanelSurface in apps/web/src/rightPanelStore.ts.
export type ISurface =
  | { Kind: "diff"; Panel: IDiffPanel }
  | { Kind: "file"; Panel: IFilePanel }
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
}

export const getDefaultRightPanel = (): IRightPanel => ({
  Open: false,
  Maximized: false,
  Width: null,
  Surfaces: [],
  FrontId: null,
});

export const DIFF_SURFACE = "diff";
export const threadSurfaceId = (threadId: string): string => `thread:${threadId}`;

export const fileSurfaceId = (source: IFileSource): string =>
  source.Kind === "workspace" ? `file:${source.Path}` : `attachment:${source.Id}`;

export function surfaceId(surface: ISurface): string {
  switch (surface.Kind) {
    case "diff":
      return DIFF_SURFACE;
    case "file":
      return fileSurfaceId(surface.Panel.Source);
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

/** The file on screen. */
export function fileOf(panel: IRightPanel): IFilePanel | null {
  const shown = shownSurface(panel);
  return shown?.Kind === "file" ? shown.Panel : null;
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
