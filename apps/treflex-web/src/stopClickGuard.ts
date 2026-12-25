// Follows useStopPhase in apps/web/src/components/chat/ComposerPrimaryActions.tsx.
export const STOP_LANDED_CLICK_GUARD_MS = 500;

/**
 * Once a clicked Stop lands, the button that takes its place swallows clicks briefly, so a double
 * click doesn't send. A shortcut leaves no pointer over the swapped-in button, so it isn't guarded.
 */
export function createStopClickGuard(now = () => performance.now()) {
  let clicked = false;
  let until = 0;
  return {
    stopClicked() {
      clicked = true;
    },
    /** Called with whether the turn can still be stopped, each time that changes. */
    settled(stoppable: boolean) {
      if (stoppable) return;
      if (clicked) until = now() + STOP_LANDED_CLICK_GUARD_MS;
      clicked = false;
    },
    swallows: () => now() < until,
  };
}
