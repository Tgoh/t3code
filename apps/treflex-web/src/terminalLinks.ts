import { FILESYSTEM_METADATA_PATH_MAX_LENGTH } from "@t3tools/contracts";
import { parseFileUrlHref, splitFilePathPosition } from "@t3tools/shared/fileLinks";
import { safeDecodeURIComponent } from "@t3tools/shared/markdownLinks";
import { isAbsolutePath, isNetworkPath } from "@t3tools/shared/path";
import { extractTerminalLinks, type TerminalLinkKind } from "@t3tools/terminal-ghostty/links";

// Follows findTerminalLinkAt in packages/terminal-ghostty/src/surface.ts, which gives each cell
// its first match and keeps the later ones as fallbacks: xterm draws every link it's handed, so
// overlapping matches become one link here.

export interface ITerminalLink {
  Kind: TerminalLinkKind;
  Start: number;
  End: number;
  /** The readings, best first; a path opens the first that names a file. */
  Texts: string[];
}

export function terminalLinks(line: string): ITerminalLink[] {
  const groups: ITerminalLink[] = [];
  for (const match of extractTerminalLinks(line)) {
    const group = groups.find((held) => match.start < held.End && held.Start < match.end);
    if (group === undefined) {
      groups.push({ Kind: match.kind, Start: match.start, End: match.end, Texts: [match.text] });
      continue;
    }
    group.Start = Math.min(group.Start, match.start);
    group.End = Math.max(group.End, match.end);
    if (!group.Texts.includes(match.text)) group.Texts.push(match.text);
  }
  return groups.toSorted((a, b) => a.Start - b.Start);
}

// Follows getFileMetadataQueryAtom in apps/web/src/hooks/useFileMetadata.ts.
/** The host path a resolved target names, or null when the server mustn't stat it. */
export function terminalMetadataPath(target: string): string | null {
  const uri = /^file:\/\//iu.test(target) ? parseFileUrlHref(target) : null;
  const path = uri ? safeDecodeURIComponent(uri.path) : splitFilePathPosition(target).path;
  // Statting a network path signs Windows in to its host with the user's NTLM credentials.
  return (isAbsolutePath(path) || path.startsWith("~/")) &&
    !isNetworkPath(path) &&
    path.length <= FILESYSTEM_METADATA_PATH_MAX_LENGTH
    ? path
    : null;
}

export type IFileKind = "file" | "directory" | "other" | null;

/**
 * The target to open: the first reading the server found as a file or folder, or the best one
 * when it couldn't say. Null when it said none exist.
 */
export function existingTarget(
  targets: readonly string[],
  kinds: ReadonlyMap<string, IFileKind> | null,
): string | null {
  if (kinds === null) return targets[0] ?? null;
  return (
    targets.find((target) => {
      const path = terminalMetadataPath(target);
      const kind = path === null ? null : kinds.get(path);
      return kind === "file" || kind === "directory";
    }) ?? null
  );
}
