import type { KeybindingRule } from "@t3tools/contracts";
import { action, attempt, open, type OpenGenerator } from "treflex";

import type { IEnvironment } from "./Environment";
import { ServerError } from "./Infrastructure/serverError";
import { changeKeybindingEffect, type IKeybindingChange } from "./Infrastructure/settings";
import { toastFailure } from "./Infrastructure/toasts";

function* changeKeybinding(
  draft: IEnvironment,
  change: IKeybindingChange,
  failureTitle: string,
): OpenGenerator<boolean> {
  const [failure] = yield* attempt(
    open(changeKeybindingEffect({ EnvironmentId: draft.EnvironmentId, Change: change })),
    ServerError,
  );
  if (failure) yield* toastFailure(failureTitle, failure);
  return !failure;
}

/** Writes a shortcut to the server's keybindings file, over `replace`, and says whether it did. */
export const saveKeybinding = action(function* saveKeybinding(
  draft: IEnvironment,
  rule: KeybindingRule,
  replace: KeybindingRule | null,
): OpenGenerator<boolean> {
  return yield* changeKeybinding(
    draft,
    { Kind: "upsert", Rule: rule, Replace: replace },
    "Unable to save keybinding",
  );
});

export const removeKeybinding = action(function* removeKeybinding(
  draft: IEnvironment,
  rule: KeybindingRule,
): OpenGenerator<boolean> {
  return yield* changeKeybinding(
    draft,
    { Kind: "remove", Rule: rule },
    "Unable to remove keybinding",
  );
});
