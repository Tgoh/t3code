// Follows apps/web/src/components/preview/PreviewPanelShell.tsx, which keeps the same room for the chat.
export const DEFAULT_PANEL_WIDTH = 540;
const MIN_PANEL_WIDTH = 360;
const MIN_CHAT_WIDTH = 360;
const MAX_VIEWPORT_SHARE = 0.7;

/** The width the column takes, for a row that holds it and the chat. */
export function fitPanelWidth(width: number, viewportWidth: number, rowWidth: number): number {
  const max = Math.max(
    MIN_PANEL_WIDTH,
    Math.min(Math.floor(viewportWidth * MAX_VIEWPORT_SHARE), rowWidth - MIN_CHAT_WIDTH),
  );
  return Math.round(Math.min(max, Math.max(MIN_PANEL_WIDTH, width)));
}

/** `fitPanelWidth` as a flex basis, so the column refits itself as the window changes. */
export const panelBasis = (width: number): string =>
  `clamp(${MIN_PANEL_WIDTH}px, ${width}px, max(${MIN_PANEL_WIDTH}px, min(${MAX_VIEWPORT_SHARE * 100}vw, 100% - ${MIN_CHAT_WIDTH}px)))`;
