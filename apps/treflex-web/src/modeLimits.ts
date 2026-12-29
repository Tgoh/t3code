import type { ProviderRuntimeModeLimit } from "@t3tools/contracts";
import { type ActionGenerator, action, attempt, type Entity } from "treflex";

import { folderKey, type IFolderTarget } from "./folderSkills";
import { modeLimitsEffect } from "./Infrastructure/modeLimits";
import { clockNowEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";

const FRESH_MS = 5_000;

/** The modes the composer's provider can't run in the composer's folder, as last asked. */
export interface IModeLimits extends Entity<IModeLimits> {
  Key: string | null;
  Limits: ProviderRuntimeModeLimit[];
  /** When the server may next be asked, in device time. */
  NextAt: number;
}

export const getDefaultModeLimits = (): Omit<IModeLimits, "$Id"> => ({
  Key: null,
  Limits: [],
  NextAt: 0,
});

// Follows useProviderRuntimeModeLimits in apps/web/src/state/runtimeModeLimits.ts.
/** Asks which modes can't run in the folder, unless it was asked a moment ago. */
export const loadModeLimits = action(
  function* loadModeLimits(draft: IModeLimits, target: IFolderTarget): ActionGenerator {
    const key = folderKey(target);
    if (draft.Key !== key) {
      draft.Key = key;
      draft.Limits = [];
      draft.NextAt = 0;
    }
    if ((yield* clockNowEffect()) < draft.NextAt) return;
    const [failure, limits] = yield* attempt(modeLimitsEffect(target), ServerError);
    draft.Limits = failure ? [] : limits;
    draft.NextAt = failure ? 0 : (yield* clockNowEffect()) + FRESH_MS;
  },
  { whileRunning: "restart" },
);
