import type { SearchRange } from "@t3tools/shared/paletteSearch";
import { isHostPath, resolveWorkspaceFilePath } from "@t3tools/shared/path";
import { collectToolFilePaths } from "@t3tools/shared/toolActivity";

import type { IWireTurnItem } from "./Infrastructure/wire";

type IItem<K extends IWireTurnItem["type"]> = Extract<IWireTurnItem, { type: K }>;

// Follows apps/web/src/components/chat/V2ItemInspector.logic.ts.
export function fileReadNotFoundText(
  item: IWireTurnItem,
  output: string | null,
  cwd: string | undefined,
): string | null {
  if (item.type !== "dynamic_tool" || item.status !== "failed") return null;
  const match = /^(File not found:)[ \t]*([^\r\n]+)$/.exec(output?.trim() ?? "");
  const path = match?.[2]?.trim();
  if (!match || !path) return null;
  if (isHostPath(path)) return `${match[1]} ${path}`;

  const paths = collectToolFilePaths({ input: item.input });
  const [inputPath] = paths;
  const relative = path.replaceAll("\\", "/").replace(/^\.\//, "");
  const absoluteInput =
    paths.length === 1 &&
    inputPath &&
    isHostPath(inputPath) &&
    inputPath.replaceAll("\\", "/").endsWith(`/${relative}`)
      ? inputPath
      : undefined;
  const resolvedPath = absoluteInput ?? (cwd ? resolveWorkspaceFilePath(path, cwd) : path);
  return `${match[1]} ${resolvedPath}`;
}

type IFileChange = NonNullable<IItem<"file_change">["changes"]>[number];

function editPath(path: string, workspaceRoot: string | undefined): string {
  return workspaceRoot ? resolveWorkspaceFilePath(path, workspaceRoot) : path;
}

function formatFileChangeLine(change: IFileChange, workspaceRoot: string | undefined): string {
  const path = editPath(change.path, workspaceRoot);
  const fileTypes = [change.fileType, change.mimeType].filter(Boolean).join(", ");
  const fileType = fileTypes ? ` (${fileTypes})` : "";
  const { operation, oldPath } = change;
  if (oldPath) return `${operation} ${editPath(oldPath, workspaceRoot)} → ${path}${fileType}`;
  return `${operation} ${path}${fileType}`;
}

export function fileChangeInspectorPaths(
  item: Pick<IItem<"file_change">, "fileName" | "changes">,
  workspaceRoot: string | undefined,
) {
  const changes = item.changes ?? [];
  const change = changes.length === 1 ? changes[0] : undefined;
  if (changes.length === 0) {
    return { filePath: editPath(item.fileName, workspaceRoot), lines: [] };
  }
  if (
    change &&
    !change.oldPath &&
    !change.fileType &&
    !change.mimeType &&
    (change.operation === "update" || change.operation === "modify")
  ) {
    return { filePath: editPath(change.path, workspaceRoot), lines: [] };
  }
  return {
    filePath: null,
    lines: changes.map((change) => ({
      key: JSON.stringify([change.operation, change.oldPath, change.path]),
      text: formatFileChangeLine(change, workspaceRoot),
    })),
  };
}

/** The row label names the file by its path or a tail, optionally wrapped in other text. */
export function labelNamesFile(label: string, filePath: string): boolean {
  const text = ` ${label.trim().replaceAll("\\", "/")} `;
  const path = filePath.replaceAll("\\", "/");
  for (let start = 0; start < path.length;) {
    if (text.includes(` ${path.slice(start)} `)) return true;
    const slash = path.indexOf("/", start);
    if (slash === -1) break;
    start = slash + 1;
  }
  return false;
}

/** The row label already shows a search pattern unless the provider titled the search itself. */
export function fileSearchInspectorShowsPattern(item: IItem<"file_search">): boolean {
  const pattern = item.pattern?.trim();
  return Boolean(pattern && item.title && !item.title.includes(pattern));
}

// The rest follows apps/web/src/components/chat/FileSearchResults.tsx.
const MAX_HIGHLIGHTS_PER_LINE = 20;
const MAX_HIGHLIGHTED_LINE_CHARS = 1_000;

// JavaScript backtracks where ripgrep runs in linear time: one quantifier (not on a group) and
// three `|` keep a match within about 8·n² steps, and other patterns go unhighlighted.
function backtracksSafely(pattern: string) {
  const unescaped = pattern.replace(/\\./g, "");
  return (
    (unescaped.match(/[*+?{]/g) ?? []).length <= 1 &&
    (unescaped.match(/\|/g) ?? []).length <= 3 &&
    !/\)[*+{]/.test(unescaped)
  );
}

function compilePattern(pattern: string, flags: string) {
  try {
    return new RegExp(pattern, `${flags}u`);
  } catch {
    return new RegExp(pattern, flags);
  }
}

// Every matched line is known to match, so when the case-sensitive form misses one the search
// was case-insensitive.
export function patternMatcher(
  pattern: string | undefined,
  lines: ReadonlyArray<string>,
): RegExp | undefined {
  if (!pattern?.trim() || !backtracksSafely(pattern)) return undefined;
  try {
    const caseSensitive = compilePattern(pattern, "g");
    const ignoreCase = compilePattern(pattern, "gi");
    const ignoredCase = lines.some(
      (text) =>
        matchRanges(text, caseSensitive).length === 0 && matchRanges(text, ignoreCase).length > 0,
    );
    return ignoredCase ? ignoreCase : caseSensitive;
  } catch {
    return undefined;
  }
}

export function visibleLine(line: string) {
  const trimmedStart = line.trimStart();
  return { text: trimmedStart.trimEnd(), offset: line.length - trimmedStart.length };
}

// Ranges are in the trimmed preview's coordinates. Matching the original line keeps anchors like
// `^ {2}` working.
export function matchRanges(line: string, matcher: RegExp | undefined): ReadonlyArray<SearchRange> {
  const { text, offset } = visibleLine(line);
  if (!matcher || text.length > MAX_HIGHLIGHTED_LINE_CHARS) return [];
  const [source, shift] = line.length > MAX_HIGHLIGHTED_LINE_CHARS ? [text, 0] : [line, offset];
  const ranges: SearchRange[] = [];
  for (const match of source.matchAll(matcher)) {
    const start = Math.max(0, match.index - shift);
    const end = Math.min(text.length, match.index + match[0].length - shift);
    if (start >= end) continue;
    ranges.push({ start, end });
    if (ranges.length === MAX_HIGHLIGHTS_PER_LINE) break;
  }
  return ranges;
}

/** Follows jsonWithWrapPoints in V2ItemInspector.tsx: a break point after each `,` and `:`. */
export function jsonWrapPoints(text: string): string[] {
  return text.split(/(?<=[,:])(?!\s)/u);
}
