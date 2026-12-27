import {
  FILESYSTEM_METADATA_BATCH_LIMIT,
  FILESYSTEM_METADATA_PATH_MAX_LENGTH,
} from "@t3tools/contracts";
import { parseFileUrlHref, splitFilePathPosition } from "@t3tools/shared/fileLinks";
import { safeDecodeURIComponent } from "@t3tools/shared/markdownLinks";
import { isAbsolutePath, isNetworkPath } from "@t3tools/shared/path";
import { extractTerminalLinks, type TerminalLinkKind } from "@t3tools/terminal-ghostty/links";

// Follows findTerminalLinkAt in packages/terminal-ghostty/src/surface.ts, which gives each cell
// its first match and keeps the later ones as fallbacks: xterm draws every link it's handed, so
// overlapping matches become one link here.

export interface ITerminalLinkReading {
  Text: string;
  Start: number;
  End: number;
}

export interface ITerminalLink {
  Kind: TerminalLinkKind;
  Start: number;
  End: number;
  /** Best first; a path is the first that names a file. */
  Readings: ITerminalLinkReading[];
}

export function terminalLinks(line: string): ITerminalLink[] {
  const groups: ITerminalLink[] = [];
  for (const match of extractTerminalLinks(line)) {
    const reading = { Text: match.text, Start: match.start, End: match.end };
    const group = groups.find((held) => match.start < held.End && held.Start < match.end);
    if (group === undefined) {
      groups.push({ Kind: match.kind, Start: match.start, End: match.end, Readings: [reading] });
      continue;
    }
    group.Start = Math.min(group.Start, match.start);
    group.End = Math.max(group.End, match.end);
    if (!group.Readings.some((held) => held.Text === match.text)) group.Readings.push(reading);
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

/** The path links on a line that name a file or folder, each as its first reading that does. */
export async function existingPathLinks(
  line: string,
  resolve: (text: string) => string | null,
  kindsOf: (paths: string[]) => Promise<readonly IFileKind[]>,
): Promise<ITerminalLinkReading[]> {
  const links = terminalLinks(line)
    .filter((link) => link.Kind === "path")
    .map((link) =>
      link.Readings.flatMap((reading) => {
        const target = resolve(reading.Text);
        const path = target === null ? null : terminalMetadataPath(target);
        return path === null ? [] : [{ reading, path }];
      }),
    );
  const paths = [...new Set(links.flat().map(({ path }) => path))].slice(
    0,
    FILESYSTEM_METADATA_BATCH_LIMIT,
  );
  if (paths.length === 0) return [];
  const kinds = await kindsOf(paths);
  const existing = new Set(
    paths.filter((_path, index) => kinds[index] === "file" || kinds[index] === "directory"),
  );
  return links.flatMap(
    (readings) => readings.find(({ path }) => existing.has(path))?.reading ?? [],
  );
}
