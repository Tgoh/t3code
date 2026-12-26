import { external, type Runtime, type SelectorGenerator } from "treflex";

import { clockNow, MINUTE } from "../timestamps";

declare module "treflex" {
  interface ExternalRegistry {
    Minute: number;
  }
}

export function provideMinute(runtime: Runtime<object>): void {
  runtime.provideExternal("Minute", {
    read: () => Math.floor(clockNow() / MINUTE) * MINUTE,
    subscribe: (changed) => {
      const id = setInterval(changed, 1_000);
      return () => clearInterval(id);
    },
  });
}

/** The device clock rounded down to the minute, for views and selectors. */
export function* minute(_draft?: object): SelectorGenerator<number> {
  return (yield* external("Minute")) ?? 0;
}
