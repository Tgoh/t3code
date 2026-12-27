import type { VcsActionState } from "@t3tools/client-runtime/state/vcs";
import type { ResourceImplementation } from "treflex";

import { cancelVcsAction, followVcsAction } from "./sourceControl";

declare module "treflex" {
  interface ResourceTypeRegistry {
    gitProgress: {
      params: { EnvironmentId: string; Cwd: string };
      value: VcsActionState;
      methods: { cancel(): void };
    };
  }
}

/** The git work running in a folder, whichever thread started it. */
export const gitProgress: ResourceImplementation<"gitProgress"> = (params, r) => {
  r.methods({ cancel: () => cancelVcsAction(params) });
  const stop = followVcsAction(params, (state) => r.expose(state));
  r.signal.addEventListener("abort", stop);
};
