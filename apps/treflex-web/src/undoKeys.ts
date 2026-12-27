const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift"]);

// Follows registerThreadUndoCommands in apps/web/src/components/AppSidebarLayout.tsx and the
// shortcut claim in apps/web/src/hooks/showThreadUndoNotice.ts.
/**
 * Runs the undo shortcut ahead of the text field that has focus. A new notice owns the shortcut
 * there until the person presses another key or edits text; then it's the field's own undo again.
 */
export function createUndoKeys(input: {
  /** Counts the notices offered, or null while none is on screen. */
  offer: () => number | null;
  /** Whether the notice's sidebar is on screen, without which a text field keeps its own undo. */
  sidebarShown: () => boolean;
  /** Whether a page, dialog or palette owns the keys. */
  covered: () => boolean;
  /** Whether the event is the undo shortcut; `claimed` counts a text field as none. */
  matches: (event: KeyboardEvent, claimed: boolean) => boolean;
  undo: () => void;
}) {
  let released: number | null = null;
  let heldCode: string | null = null;
  const release = () => {
    released = input.offer();
  };
  const handled = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  return {
    /** For the capture phase, before the field handles the key. */
    onKeyDown: (event: KeyboardEvent) => {
      const modifier = MODIFIER_KEYS.has(event.key);
      if (event.repeat) {
        // A held shortcut undoes once, and its repeats mustn't reach the field either.
        if (event.code === heldCode) handled(event);
        return;
      }
      if (!modifier) heldCode = null;
      if (input.covered()) return;
      const offer = input.offer();
      const claimed = offer !== null && offer !== released && input.sidebarShown();
      if (!input.matches(event, claimed)) {
        if (!modifier) release();
        return;
      }
      if (offer === null) return;
      heldCode = event.code;
      handled(event);
      input.undo();
    },
    /** A paste from a menu, dictation or a drop edits text without a key. */
    onInput: () => {
      if (!input.covered()) release();
    },
  };
}
