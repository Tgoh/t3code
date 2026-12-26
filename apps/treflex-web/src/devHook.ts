import type { Runtime, RuntimeRecord, Selector } from "treflex";

import type { IRoot } from "./Root";

const LOG_LENGTH = 200;

/**
 * Puts a read-only `__treflex` on `window`, for checking live state from the console or a preview
 * `evaluate`. State isn't redacted, so this stays out of a production build.
 */
export function installDevHook(runtime: Runtime<IRoot>): void {
  let log: RuntimeRecord[] = [];
  runtime.on(
    "record",
    (record) => {
      log = [record, ...log.slice(0, LOG_LENGTH - 1)];
    },
    { kinds: ["action:start", "action:end"] },
  );
  Object.assign(window, {
    __treflex: {
      state: () => runtime.state,
      select: <S = IRoot, R = unknown>(selector: Selector<S, R>, node?: S) =>
        runtime.select(selector, node ?? (runtime.state as S)),
      log: () => log,
    },
  });
}
