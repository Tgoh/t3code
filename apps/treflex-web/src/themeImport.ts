// Follows apps/web/src/components/settings/ThemeImportDialog.tsx.
import {
  isReservedThemeId,
  renameTheme,
  themeIdFromName,
  withInstalledThemeId,
} from "@t3tools/shared/themeFile";
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import {
  humanizeThemeName,
  numberedThemeName,
  pairVsCodeThemes,
  parseThemeImport,
  resolveThemeLabelCollisions,
  truncateThemeName,
} from "@t3tools/shared/vscodeThemeImport";

import { errorText } from "./errorText";
import { formatBytes } from "./MachineLoad";

const MAX_BYTES = 256 * 1024;

/** Why a file of this size isn't read, or null when it is. */
export const oversizedTheme = (bytes: number): string | null =>
  bytes <= MAX_BYTES
    ? null
    : `That file is ${formatBytes(bytes)}. Theme files are only a few KB, so this one was not read (limit ${formatBytes(MAX_BYTES)}).`;

export type IParsedTheme = { Theme: ThemeDefinition } | { Refused: string };

export function parseTheme(source: string): IParsedTheme {
  try {
    return { Theme: parseThemeImport(source) };
  } catch (error) {
    return { Refused: errorText(error) };
  }
}

const isInstalled = (theme: ThemeDefinition, saved: readonly ThemeDefinition[]) =>
  saved.some((held) => held.id === theme.id);

export interface ISortedThemes {
  New: ThemeDefinition[];
  /** Under the id of the saved theme each would replace. */
  Installed: ThemeDefinition[];
}

export function sortThemes(
  themes: readonly ThemeDefinition[],
  saved: readonly ThemeDefinition[],
): ISortedThemes {
  const sorted: ISortedThemes = { New: [], Installed: [] };
  for (const parsed of themes) {
    const theme = withInstalledThemeId(parsed, saved);
    (isInstalled(theme, saved) ? sorted.Installed : sorted.New).push(theme);
  }
  return sorted;
}

/** Several files' themes, a light and a dark one of the same name paired into one. */
export const pairThemes = (
  files: readonly { theme: ThemeDefinition; sourceName: string }[],
): readonly ThemeDefinition[] =>
  resolveThemeLabelCollisions(
    pairVsCodeThemes(resolveThemeLabelCollisions(files)).map((theme) => ({ theme })),
  );

/** A copy under a name no saved theme has: the file's own where it can be, else a numbered one. */
export function versionedCopy(
  theme: ThemeDefinition,
  saved: readonly ThemeDefinition[],
  fileName: string | null,
): IParsedTheme {
  const isFree = (copy: ThemeDefinition) => !isInstalled(withInstalledThemeId(copy, saved), saved);
  const preferred =
    fileName === null
      ? ""
      : truncateThemeName(humanizeThemeName(fileName.replace(/\.[^.]+$/, ""))).trimEnd();
  if (
    preferred !== "" &&
    preferred.toLowerCase() !== theme.label.toLowerCase() &&
    !isReservedThemeId(themeIdFromName(preferred))
  ) {
    const copy = renameTheme(theme, preferred);
    if (isFree(copy)) return { Theme: copy };
  }
  for (let count = 1; count < 100; count += 1) {
    const copy = renameTheme(theme, numberedThemeName(theme.label, ` (${count})`));
    if (isFree(copy)) return { Theme: copy };
  }
  return { Refused: `Too many copies of “${theme.label}”.` };
}

export interface IJsonToken {
  Text: string;
  Kind: "plain" | "key" | "string" | "number" | "word";
}

// A comment is matched only so a quote inside it can't open a string.
const TOKENS =
  /"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g;

/** JSON split for highlighting, as it's typed and so not always valid. */
export function jsonTokens(source: string): IJsonToken[] {
  const tokens: IJsonToken[] = [];
  let end = 0;
  for (const match of source.matchAll(TOKENS)) {
    const text = match[0];
    if (match.index > end) tokens.push({ Text: source.slice(end, match.index), Kind: "plain" });
    end = match.index + text.length;
    const kind = text.startsWith("/")
      ? "plain"
      : text.startsWith('"')
        ? /^\s*:/.test(source.slice(end))
          ? "key"
          : "string"
        : /^[tfn]/.test(text)
          ? "word"
          : "number";
    tokens.push({ Text: text, Kind: kind });
  }
  if (end < source.length) tokens.push({ Text: source.slice(end), Kind: "plain" });
  return tokens;
}
