import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import { isLocalEditorFileUrl } from "@t3tools/contracts";
import {
  buildFileLinkParentSuffixByPath,
  fileLinkLabel,
  parseFileUrlHref,
  splitFilePathPosition,
} from "@t3tools/shared/fileLinks";
import {
  absoluteFilePathMatches,
  extractInlineCodeSpans,
  extractMarkdownLinkHrefs,
  inlineCodeFilePathCandidate,
  isMarkdownFileLinkLabel,
  isRelativeFilePath,
  normalizeMarkdownLinkDestination,
  parseMarkdownFileLink,
  resolveMarkdownFileLink,
} from "@t3tools/shared/markdownLinks";
import {
  isAbsolutePath,
  isHostPath,
  isWindowsDrivePath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";

// Follows resolveMarkdownFileLinkMeta, resolveInlineCodeFileLinkMeta, rewriteMarkdownFileUriHref,
// normalizeMarkdownLinkHrefKey and isLocalEditorFileHref in apps/web/src/markdown-links.ts, and
// fileLinkSourcesKey and the drive-path checks of ChatMarkdown.tsx.

export interface IFileLink {
  FilePath: string;
  // The path with its `:line:column` position, as the editor opens it.
  TargetPath: string;
  /** The path as written, when it's from the workspace root and may name its file loosely. */
  LookupPath?: string;
  Line?: number;
  Column?: number;
  EndLine?: number;
}

/** What the server's machine can open: `WindowsDrivePaths` false on a host with no drives. */
export interface IFileLinkHost {
  WindowsDrivePaths?: boolean | undefined;
  HomeDirectory?: string | undefined;
}

export type ProsePart = string | { Path: string };

/** A link's path without the leading `./` that says it names its file exactly. */
export const exactLinkPath = (path: string) => path.replace(/^(?:\.[\\/]+)+/, "");

const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/;

export function linkHrefKey(href: string): string {
  const normalized = normalizeMarkdownLinkDestination(href);
  const fileUrl = parseFileUrlHref(normalized);
  const path = fileUrl === null ? null : `${fileUrl.path}${fileUrl.hash}`;
  // Only the scheme marks some host paths, like `/nix/store/x/bin/tool`, as files.
  const rewritten =
    path !== null && (parseMarkdownFileLink(path) || !parseMarkdownFileLink(normalized))
      ? path
      : normalized;
  return WINDOWS_DRIVE_PATH.test(rewritten) ? rewritten.replaceAll("\\", "/") : rewritten;
}

/** `baseDir` is the folder a relative link is written from: a previewed file's own. */
function fileLinkFrom(
  source: string,
  cwd: string | undefined,
  baseDir: string | undefined,
  host: IFileLinkHost,
): IFileLink | null {
  const resolved = resolveMarkdownFileLink(source, cwd, baseDir, host.HomeDirectory);
  if (resolved === null) return null;
  const { path, line, column, endLine } = resolved.position;
  return {
    FilePath: path,
    TargetPath: resolved.targetPath,
    ...(!isAbsolutePath(resolved.sourcePath) &&
    baseDir !== undefined &&
    workspaceRelativeFilePath(baseDir, cwd) === "."
      ? { LookupPath: resolved.sourcePath }
      : {}),
    ...(line === undefined ? {} : { Line: line }),
    ...(column === undefined ? {} : { Column: column }),
    ...(endLine === undefined ? {} : { EndLine: endLine }),
  };
}

export const fileLinkFromHref = (
  href: string,
  cwd: string | undefined,
  baseDir: string | undefined = cwd,
  host: IFileLinkHost = {},
): IFileLink | null => fileLinkFrom(linkHrefKey(href), cwd, baseDir, host);

// A link found by its shape alone, in code or prose: `C:\x` on a host with no drives names a file
// on another machine.
const shownOnHost = (link: IFileLink | null, host: IFileLinkHost): IFileLink | null =>
  link !== null && host.WindowsDrivePaths === false && isWindowsDrivePath(link.FilePath)
    ? null
    : link;

/** A path in prose holds no escapes: `%20` in it is part of the file's name. */
export const fileLinkFromProse = (
  path: string,
  cwd: string | undefined,
  host: IFileLinkHost = {},
): IFileLink | null =>
  shownOnHost(fileLinkFromHref(path.replaceAll("%", "%25"), cwd, cwd, host), host);

// Follows inlineCodePathNamesFromWorkspaceRoot in apps/web/src/markdown-links.ts: a code span
// naming a nested path is read from the workspace root, as agents write them.
function codeNamesFromRoot(
  candidate: string,
  cwd: string | undefined,
  baseDir: string | undefined,
): boolean {
  if (!cwd || !baseDir || !isRelativeFilePath(candidate)) return false;
  if (/^(?:~|\.{1,2})\//.test(candidate)) return false;
  if (!splitFilePathPosition(candidate).path.includes("/")) return false;
  return workspaceRelativeFilePath(baseDir, cwd) !== null;
}

export function fileLinkFromCode(
  code: string,
  cwd: string | undefined,
  baseDir: string | undefined = cwd,
  host: IFileLinkHost = {},
): IFileLink | null {
  const candidate = inlineCodeFilePathCandidate(code);
  if (candidate === null) return null;
  const from = codeNamesFromRoot(candidate, cwd, baseDir) ? cwd : baseDir;
  return shownOnHost(fileLinkFrom(candidate, cwd, from, host), host);
}

// A link's own text names the file, so the chip replaces it rather than following it.
export const labelNamesFile = (label: string, href: string): boolean =>
  isMarkdownFileLinkLabel(label, linkHrefKey(href));

/** The Markdown for a file link that raw HTML wrote. */
export function fileLinkSource(label: string, href: string, link: IFileLink): string {
  const name = label.trim() || (link.FilePath.split(/[\\/]/).at(-1) ?? link.FilePath);
  // A drive path keeps backslash escapes literally, so character references stand in.
  const text = name.replace(/[\\[\]]/g, (char) => `&#${char.charCodeAt(0)};`);
  const destination = href.replaceAll("<", "%3C").replaceAll(">", "%3E");
  return `[${text}](${/[\s()]/.test(destination) ? `<${destination}>` : destination})`;
}

export function isEditorLinkHref(href: string): boolean {
  try {
    return isLocalEditorFileUrl(new URL(href));
  } catch {
    return false;
  }
}

export function prosePathParts(text: string, windowsDrivePaths?: boolean): ProsePart[] {
  const parts: ProsePart[] = [];
  let offset = 0;
  for (const { index, path } of absoluteFilePathMatches(text, windowsDrivePaths)) {
    if (index > offset) parts.push(text.slice(offset, index));
    parts.push({ Path: path });
    offset = index + path.length;
  }
  if (offset === 0) return [text];
  if (offset < text.length) parts.push(text.slice(offset));
  return parts;
}

// The paths a message links, as a string that stays equal while streamed text adds none.
export function fileLinkPathsKey(
  text: string,
  cwd: string | undefined,
  baseDir: string | undefined = cwd,
  host: IFileLinkHost = {},
): string {
  const paths = new Set<string>();
  for (const href of extractMarkdownLinkHrefs(text)) {
    const link = fileLinkFromHref(href, cwd, baseDir, host);
    if (link !== null) paths.add(link.FilePath);
  }
  for (const span of extractInlineCodeSpans(text)) {
    const link = fileLinkFromCode(span, cwd, baseDir, host);
    if (link !== null) paths.add(link.FilePath);
  }
  return JSON.stringify([...paths]);
}

export const parentSuffixes = (pathsKey: string): Map<string, string> =>
  buildFileLinkParentSuffixByPath(JSON.parse(pathsKey) as string[]);

export const chipLabel = (link: IFileLink, suffixes: ReadonlyMap<string, string>): string =>
  fileLinkLabel(
    {
      path: link.FilePath,
      ...(link.Line === undefined ? {} : { line: link.Line }),
      ...(link.Column === undefined ? {} : { column: link.Column }),
      ...(link.EndLine === undefined ? {} : { endLine: link.EndLine }),
    },
    suffixes,
  );

// Follows the chip's `onClick` and `handleOpenInFilePreview` in
// apps/web/src/components/chat/MarkdownFileLink.tsx and `panelPath` in ChatMarkdown.tsx's
// `fileLinkChip`.
export type IFileChipAction = "editor" | "panel" | "media" | "menu";

/** Where a workspace file opens in the Files preview: its relative path, or a host path. */
export function chipPanelPath(
  link: IFileLink,
  cwd: string | undefined,
  media: boolean,
): string | null {
  const relative = workspaceRelativeFilePath(link.FilePath, cwd);
  return relative ?? (!media && isHostPath(link.FilePath) ? link.FilePath : null);
}

export function fileChipAction(input: {
  /** The editor opens on this client's machine. */
  Editor: boolean;
  /** The platform's open-in-editor modifier was held. */
  Modifier: boolean;
  PanelPath: string | null;
  Media: boolean;
}): IFileChipAction {
  if (!input.Editor && input.PanelPath === null && !input.Media) return "menu";
  if (input.Editor && input.Modifier) return "editor";
  if (input.PanelPath !== null) return "panel";
  if (input.Media) return "media";
  return "editor";
}

export interface IFileChipMenuItem {
  Id:
    | "preview-media"
    | "open"
    | "open-in-browser"
    | "reveal"
    | "download"
    | "copy-relative"
    | "copy-full";
  Label: string;
}

const atPosition = (link: IFileLink, path: string) =>
  `${path}${link.TargetPath.slice(link.FilePath.length)}`;

// Follows markdownFileEditorTarget and markdownFileCopyPaths in apps/web/src/markdownFileHostPath.ts.
/** Where the editor opens a link whose file was found at `path`. */
export const editorTarget = (link: IFileLink, path: string): string =>
  path === link.FilePath ? link.TargetPath : atPosition(link, path);

export function fileChipCopy(
  id: "copy-relative" | "copy-full",
  link: IFileLink,
  path: string,
  cwd: string | undefined,
): string {
  const copied =
    id === "copy-full"
      ? editorTarget(link, path)
      : atPosition(link, workspaceRelativeFilePath(path, cwd) ?? link.FilePath);
  return formatFilePathForClipboard(copied, link.TargetPath);
}

// Follows showFileContextMenu and markdownFileCopyMenuItems in MarkdownFileLink.tsx and
// MarkdownFileLink.logic.ts.
export function fileChipMenu(input: {
  Link: IFileLink;
  Cwd: string | undefined;
  Media: boolean;
  /** The open-in-editor label, present when the editor opens on this machine. */
  EditorLabel: string | null;
  /** The file opens as a page in the browser tab. */
  Browser: boolean;
  /** The reveal label, present when the file manager opens on this machine. */
  RevealLabel: string | null;
  Download: boolean;
}): IFileChipMenuItem[] {
  return [
    ...(input.Media ? [{ Id: "preview-media" as const, Label: "Preview media" }] : []),
    ...(input.EditorLabel === null ? [] : [{ Id: "open" as const, Label: input.EditorLabel }]),
    ...(input.Browser
      ? [{ Id: "open-in-browser" as const, Label: "Open in integrated browser" }]
      : []),
    ...(input.RevealLabel === null ? [] : [{ Id: "reveal" as const, Label: input.RevealLabel }]),
    ...(input.Download ? [{ Id: "download" as const, Label: "Download" }] : []),
    ...(workspaceRelativeFilePath(input.Link.FilePath, input.Cwd) === null
      ? []
      : [{ Id: "copy-relative" as const, Label: "Copy relative path" }]),
    { Id: "copy-full" as const, Label: "Copy full path" },
  ];
}
