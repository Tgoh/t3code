import type { IDiffPanel } from "./Diff";
import type { IFilePanel } from "./FilePanel";

// Follows ThreadRightPanelState and RightPanelSurface in apps/web/src/rightPanelStore.ts.
export type ISurface =
  | { Kind: "diff"; Panel: IDiffPanel }
  | { Kind: "file"; Panel: IFilePanel }
  | { Kind: "thread"; ThreadId: string };

export interface IRightPanel {
  Open: boolean;
  /** The last opened is last, and closing the front one brings the last one left forward. */
  Surfaces: ISurface[];
  /** The `surfaceId` in front. Null in an open panel shows the launcher. */
  FrontId: string | null;
}

export const DIFF_SURFACE = "diff";
export const threadSurfaceId = (threadId: string): string => `thread:${threadId}`;

export function surfaceId(surface: ISurface): string {
  switch (surface.Kind) {
    case "diff":
      return DIFF_SURFACE;
    case "file": {
      const source = surface.Panel.Source;
      return source.Kind === "workspace" ? `file:${source.Path}` : `attachment:${source.Id}`;
    }
    case "thread":
      return threadSurfaceId(surface.ThreadId);
  }
}

export const frontSurface = (panel: IRightPanel): ISurface | null =>
  panel.Surfaces.find((surface) => surfaceId(surface) === panel.FrontId) ?? null;

export const launcherShown = (panel: IRightPanel): boolean => panel.Open && panel.FrontId === null;

const lastOf = <K extends ISurface["Kind"]>(panel: IRightPanel, kind: K) =>
  panel.Surfaces.findLast(
    (surface): surface is Extract<ISurface, { Kind: K }> => surface.Kind === kind,
  );

export const diffOf = (panel: IRightPanel): IDiffPanel | null =>
  lastOf(panel, "diff")?.Panel ?? null;

export const fileOf = (panel: IRightPanel): IFilePanel | null =>
  lastOf(panel, "file")?.Panel ?? null;

/** The thread beside the panel's own, whether it's in front or under a diff, a file or the launcher. */
export const sideThreadOf = (panel: IRightPanel): string | null =>
  lastOf(panel, "thread")?.ThreadId ?? null;

/** Adds a surface in front. A diff or a file gives way to whatever opens after it. */
export function openSurface(panel: IRightPanel, surface: ISurface): void {
  const id = surfaceId(surface);
  panel.Surfaces = panel.Surfaces.filter(
    (held) => held.Kind === "thread" && surfaceId(held) !== id,
  );
  panel.Surfaces.push(surface);
  bringForward(panel, id);
}

/** Shows a surface the panel holds, or the launcher for null, over the rest, which stay open. */
export function bringForward(panel: IRightPanel, id: string | null): void {
  panel.Open = true;
  panel.FrontId = id;
}

function fallBack(panel: IRightPanel): void {
  const last = panel.Surfaces.at(-1);
  panel.FrontId = last === undefined ? null : surfaceId(last);
  if (last === undefined) panel.Open = false;
}

/** Shows the surface the launcher covers, or hides the panel when it covers none. */
export function hideLauncher(panel: IRightPanel): void {
  if (launcherShown(panel)) fallBack(panel);
}

/** Takes a surface out. One that was in front gives way to the last one left. */
export function removeSurface(panel: IRightPanel, id: string): void {
  panel.Surfaces = panel.Surfaces.filter((held) => surfaceId(held) !== id);
  if (panel.FrontId === id) fallBack(panel);
}
