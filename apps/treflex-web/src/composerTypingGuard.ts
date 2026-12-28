import { createMemo, createSignal, onCleanup } from "solid-js";

// Follows apps/web/src/components/chat/composerTypingGuard.ts and useComposerTypingGuard.ts.
export const COMPOSER_TYPING_IDLE_MS = 1500;

export type ITypingGuard = ReturnType<typeof useTypingGuard>;

/**
 * Holds back a request that lands while the person is typing, so an Enter already on its way
 * can't answer something they haven't seen. It counts as seen once they pause, send or leave.
 */
export function createTypingGuard(onRelease: () => void, now = () => Date.now()) {
  const seen = new Set<string>();
  let held: ReadonlySet<string> = new Set();
  let focused = false;
  let lastTypedAt = -Infinity;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(idle);
    if (held.size > 0) idle = setTimeout(release, lastTypedAt + COMPOSER_TYPING_IDLE_MS - now());
  };
  const release = () => {
    clearTimeout(idle);
    lastTypedAt = -Infinity;
    if (held.size === 0) return;
    held = new Set();
    onRelease();
  };
  return {
    /** The requests to keep off screen, of those pending. */
    requests(ids: ReadonlyArray<string>): ReadonlySet<string> {
      const typing = focused && now() - lastTypedAt < COMPOSER_TYPING_IDLE_MS;
      const next = new Set([...held].filter((id) => ids.includes(id)));
      for (const id of ids) {
        if (typing && !seen.has(id)) next.add(id);
        seen.add(id);
      }
      if (next.size !== held.size || [...next].some((id) => !held.has(id))) held = next;
      wait();
      return held;
    },
    typed() {
      lastTypedAt = now();
      wait();
    },
    focus() {
      focused = true;
    },
    leave() {
      focused = false;
      release();
    },
    release,
    dispose: () => clearTimeout(idle),
  };
}

/** A typing guard over the requests pending now, with those it holds as `held`. */
export function useTypingGuard(pending: () => ReadonlyArray<string>) {
  const [released, setReleased] = createSignal(0);
  const guard = createTypingGuard(() => void setReleased((count) => count + 1));
  onCleanup(() => guard.dispose());
  const held = createMemo(() => {
    released();
    return guard.requests(pending());
  });
  return { ...guard, held };
}
