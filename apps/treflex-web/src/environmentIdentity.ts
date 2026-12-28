// Follows the logic in apps/web/src/components/SidebarStageBackdrop.tsx, and
// resolveEnvironmentIdentificationMode in apps/web/src/hooks/useSettings.ts.
import type { EnvironmentIdentificationMode } from "@t3tools/contracts";
import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";

import { resolveServerBackedAppStageLabel } from "./stockFiles";

export type IStage = "dev" | "nightly";

export const STAGE_LABELS: Record<IStage, string> = { dev: "Dev", nightly: "Nightly" };

/** The channel the server runs. This client is only ever built from source, so the rest is Dev. */
export const serverStage = (version: string | null): IStage =>
  resolveServerBackedAppStageLabel({
    primaryServerVersion: version,
    fallbackStageLabel: STAGE_LABELS.dev,
  }) === STAGE_LABELS.nightly
    ? "nightly"
    : "dev";

/** Whether the artwork has colors for a theme: this client's own and stock's built-ins do. */
export const themeShowsArt = (id: string | null): boolean =>
  id === null || BUILT_IN_THEMES.some((theme) => theme.id === id && theme.sidebarArtwork === true);

/** How the sidebar and the send button show the stage: as artwork, a pill, or not at all. */
export interface IStageMark {
  Art: IStage | null;
  Pill: string | null;
}

export function stageMark(
  mode: EnvironmentIdentificationMode,
  stage: IStage,
  showsArt: boolean,
): IStageMark {
  if (mode === "none") return { Art: null, Pill: null };
  if (mode === "pill" || !showsArt) return { Art: null, Pill: STAGE_LABELS[stage] };
  if (mode === "nightly-artwork") return { Art: "nightly", Pill: null };
  return { Art: mode === "dev-artwork" ? "dev" : stage, Pill: null };
}
