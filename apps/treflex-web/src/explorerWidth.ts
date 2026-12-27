// Follows apps/web/src/components/files/FileExplorerPane.tsx.

export const EXPLORER_MIN_WIDTH = 160;
const MAX_WIDTH = 560;
const DEFAULT_WIDTH = 256;
/** The least a file keeps beside the folder browser, while the browser is above its own minimum. */
const FILE_MIN_WIDTH = 256;

export const explorerMaxWidth = (rowWidth: number): number =>
  Math.max(EXPLORER_MIN_WIDTH, Math.min(MAX_WIDTH, rowWidth - FILE_MIN_WIDTH));

/** The folder browser's width in a row, from the stored one or the default. */
export const fitExplorerWidth = (width: number | null, rowWidth: number): number =>
  Math.round(
    Math.max(EXPLORER_MIN_WIDTH, Math.min(explorerMaxWidth(rowWidth), width ?? DEFAULT_WIDTH)),
  );

/** The width a key on the rail asks for, or null for a key it doesn't take. */
export function explorerWidthFromKey(key: string, width: number, rowWidth: number): number | null {
  switch (key) {
    case "ArrowLeft":
      return fitExplorerWidth(width + 16, rowWidth);
    case "ArrowRight":
      return fitExplorerWidth(width - 16, rowWidth);
    case "Home":
      return EXPLORER_MIN_WIDTH;
    case "End":
      return explorerMaxWidth(rowWidth);
    default:
      return null;
  }
}
