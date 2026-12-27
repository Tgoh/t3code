// Follows apps/web/src/components/chat/composerTypingGuard.ts and useComposerTypingGuard.ts.
export const COMPOSER_TYPING_IDLE_MS = 1500;

/**
 * Holds back an approval that lands while the person is typing, so an Enter already on its way
 * can't decline something they haven't seen. It counts as seen once they pause, send or leave.
 */
export function createTypingGuard(
  onChange: (held: ReadonlySet<string>) => void,
  now = () => Date.now(),
) {
  const seen = new Set<string>();
  let held: ReadonlySet<string> = new Set();
  let focused = false;
  let lastTypedAt = -Infinity;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const hold = (next: ReadonlySet<string>) => {
    clearTimeout(idle);
    if (next.size > 0) idle = setTimeout(release, lastTypedAt + COMPOSER_TYPING_IDLE_MS - now());
    if (next.size === 0 && held.size === 0) return;
    held = next;
    onChange(held);
  };
  const release = () => {
    lastTypedAt = -Infinity;
    hold(new Set());
  };
  return {
    requests(ids: ReadonlyArray<string>) {
      const typing = focused && now() - lastTypedAt < COMPOSER_TYPING_IDLE_MS;
      const next = new Set([...held].filter((id) => ids.includes(id)));
      for (const id of ids) {
        if (typing && !seen.has(id)) next.add(id);
        seen.add(id);
      }
      hold(next);
    },
    typed() {
      lastTypedAt = now();
      hold(held);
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
