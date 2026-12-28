// Follows apps/web/src/components/threadSidebarWidth.ts and the `shouldAcceptWidth` check in
// AppSidebarLayout.tsx.
export const SIDEBAR_DEFAULT_WIDTH = 16 * 16;
const MIN_WIDTH_REM = 13;
export const SIDEBAR_MIN_WIDTH = MIN_WIDTH_REM * 16;
export const MAIN_CONTENT_MIN_WIDTH = 40 * 16;

// Follows SIDEBAR_COLLAPSE_DRAG_RATIO and SidebarRestoreHandle in
// apps/web/src/components/ui/sidebar.tsx.
/** Dragging the open sidebar's edge to under this share of its minimum width collapses it. */
export const SIDEBAR_COLLAPSE_RATIO = 0.25;
/** Dragging the collapsed sidebar out this far brings it back. */
export const SIDEBAR_RESTORE_FROM = 48;

export interface ISidebarSize {
  Width: number;
  Collapsed: boolean;
}

/** The rows are sized in rem, so a larger interface font needs a wider minimum. */
export const sidebarMinWidth = (fontSize: number): number =>
  Math.max(SIDEBAR_MIN_WIDTH, MIN_WIDTH_REM * fontSize);

export function sidebarMaxWidth(viewportWidth: number, minWidth = SIDEBAR_MIN_WIDTH): number {
  return Math.max(minWidth, Math.floor(viewportWidth) - MAIN_CONTENT_MIN_WIDTH);
}

/** The width the sidebar shows at: the stored one or the default, within this viewport's bounds. */
export function shownSidebarWidth(
  stored: number | null,
  viewportWidth: number,
  minWidth = SIDEBAR_MIN_WIDTH,
): number {
  const width = Math.max(minWidth, stored ?? SIDEBAR_DEFAULT_WIDTH);
  return Math.min(sidebarMaxWidth(viewportWidth, minWidth), width);
}

/**
 * One drag step. A step that would leave the main content under its minimum is refused, so the
 * width stays where it was; shrinking is always allowed.
 */
export function dragSidebarWidth(input: {
  Current: number;
  Next: number;
  MinWidth?: number;
  ViewportWidth: number;
  LayoutWidth: number;
}): number {
  const { MinWidth = SIDEBAR_MIN_WIDTH } = input;
  const next = Math.max(
    MinWidth,
    Math.min(sidebarMaxWidth(input.ViewportWidth, MinWidth), input.Next),
  );
  return next <= input.Current || input.LayoutWidth - next >= MAIN_CONTENT_MIN_WIDTH
    ? next
    : input.Current;
}
