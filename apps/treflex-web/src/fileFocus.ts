import { createContext, onCleanup } from "solid-js";

// Follows focusEditorOnTreeRowClickOrEnter and focusEditorFromContent in
// apps/web/src/components/files/FilePreviewPanel.tsx.

type IFocus = () => void;

/** Tells the files surface how to focus the file shown, until the answer is called. */
export type IOfferFocus = (focus: IFocus) => () => void;

/** Null where a file doesn't take the focus, as an attachment. */
export const OfferFocus = createContext<IOfferFocus | null>(null);

/**
 * Hands the focus from the folder browser to the file picked in it, once that file has loaded.
 * Whatever the person presses meanwhile keeps the focus where it is.
 */
export function createFileFocus() {
  let wanted: string | null = null;
  let shown: { Path: string; Focus: IFocus } | null = null;
  let frame = 0;
  const settle = () => {
    if (wanted === null || shown?.Path !== wanted) return;
    cancelAnimationFrame(frame);
    // The Enter that picked the file would be typed into it if the focus moved at once.
    frame = requestAnimationFrame(() => {
      if (wanted === null || shown?.Path !== wanted) return;
      wanted = null;
      shown.Focus();
    });
  };
  const cancel = () => {
    wanted = null;
  };
  document.addEventListener("pointerdown", cancel, true);
  document.addEventListener("keydown", cancel, true);
  onCleanup(() => {
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", cancel, true);
    document.removeEventListener("keydown", cancel, true);
  });
  return {
    request: (path: string) => {
      wanted = path;
      settle();
    },
    offer: (path: string, focus: IFocus) => {
      const offered = { Path: path, Focus: focus };
      shown = offered;
      settle();
      return () => {
        if (shown === offered) shown = null;
      };
    },
  };
}
