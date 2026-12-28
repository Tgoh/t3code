import { downloadWithRetry, readFilePreviewResponse } from "@t3tools/client-runtime/file-preview";
import { type AssetResource, ThreadId } from "@t3tools/contracts";
import {
  binaryPreviewKind as binaryKind,
  type FilePreviewDecodeError,
  filePreviewKind,
  isFilePreviewDecodeError,
  isWorkspaceAudioPreviewPath,
  isWorkspaceImagePreviewPath,
  isWorkspaceVideoPreviewPath,
  officePreviewKind as officeKind,
} from "@t3tools/shared/filePreview";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { resolveEventKeys, type ShortcutEventLike } from "@t3tools/shared/keybindingMatching";
import { audioMimeTypeFromExtension } from "@t3tools/shared/mediaPreview";
import {
  isAbsolutePath,
  isPosixAbsolutePath,
  isWindowsAbsolutePath,
  normalizeFileMetadataPath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";

// Follows resolveFilePreviewPath, isMarkdownPreviewFile and filePreviewReadErrorMessage in
// apps/web/src/components/files/filePreviewMode.ts, clampFileLine and the copy and rendered-toggle
// rules in FilePreviewPanel.tsx and AttachmentFilePreview.tsx, and openFile's path normalization in
// apps/web/src/rightPanelStore.ts.

export function panelFilePath(requested: string): string {
  return /^[A-Za-z]:\/+$/.test(requested) ? requested : requested.replace(/\/+$/, "") || requested;
}

/** Null for the workspace folder itself, which opens the folder browser. */
export function previewPath(path: string, cwd: string): string | null {
  return path === "." || workspaceRelativeFilePath(path, cwd) === "." ? null : path;
}

export const isMarkdownPreviewFile = (path: string): boolean =>
  /\.(?:md|mdx|markdown|mdown|mkd)$/i.test(path);

export function clampFileLine(contents: string, requestedLine: number): number {
  let lineCount = 1;
  for (let index = 0; index < contents.length; index += 1) {
    const character = contents.charCodeAt(index);
    if (character === 10) {
      lineCount += 1;
    } else if (character === 13) {
      lineCount += 1;
      if (contents.charCodeAt(index + 1) === 10) index += 1;
    }
  }
  return Math.min(Math.max(1, requestedLine), lineCount);
}

export interface IFileReadError {
  Message: string;
  Failure: string | null;
  Operation: string | null;
  AttemptedPath: string | null;
  Cwd: string | null;
}

export function readErrorMessage(error: IFileReadError): string {
  switch (error.Failure) {
    case "path_not_file":
      return "The path is a directory or special file, not a regular file.";
    case "binary_file":
      return "The file is binary and cannot be displayed as text.";
    case "workspace_path_outside_root":
      return "The requested path is outside the workspace.";
    case "resolved_path_outside_root":
      return "The path resolves to a location outside the workspace.";
    case "operation_failed":
      return error.Operation === "realpath-workspace-root"
        ? "The workspace folder could not be accessed."
        : "The file could not be accessed or read. It may be missing or inaccessible.";
    default:
      return error.Message;
  }
}

export type IAttachmentPreviewKind = ReturnType<typeof filePreviewKind>;

/** The kinds whose text an attachment's preview shows; the rest load from the signed URL. */
export function attachmentNeedsText(kind: IAttachmentPreviewKind): boolean {
  return kind === "text" || kind === "markdown" || kind === "mermaid" || kind === "html";
}

export type IUnsupportedText = FilePreviewDecodeError["code"];

export type IPreviewText = { Text: string; Truncated: boolean } | { Unsupported: IUnsupportedText };

// Follows the text download and no-preview text in AttachmentFilePreview.tsx, with the two decode
// messages of previewFailureMessages.ts.
/** The first megabyte as text, tried once more after a drop; bytes that aren't text answer why. */
export async function previewText(
  load: (isRetry: boolean) => Promise<Response>,
  signal: AbortSignal,
): Promise<IPreviewText> {
  try {
    const { text, truncated } = await downloadWithRetry(
      async (_, isRetry) => readFilePreviewResponse(await load(isRetry), signal),
      { signal },
    );
    return { Text: text, Truncated: truncated };
  } catch (error) {
    if (isFilePreviewDecodeError(error)) return { Unsupported: error.code };
    throw error;
  }
}

const UNSUPPORTED_TEXT: Record<IUnsupportedText, string> = {
  "text-binary": "This file contains binary data.",
  "text-not-utf8": "This file is not UTF-8 text. Open it in another app to view its contents.",
};

export function noPreviewHint(name: string, unsupported: IUnsupportedText | null): string {
  if (unsupported !== null) return UNSUPPORTED_TEXT[unsupported];
  const basename = name.split(/[\\/]/).at(-1) ?? "";
  const dot = basename.lastIndexOf(".");
  return dot > 0 && dot < basename.length - 1
    ? `Save it to open in an app that supports ${basename.slice(dot + 1)} files.`
    : "Save it to open in an app that supports this format.";
}

export const workspaceCopyable = (
  read: { Contents: string; Truncated: boolean } | null,
  media: boolean,
): string | null =>
  read !== null && !media && !read.Truncated && read.Contents.length > 0 ? read.Contents : null;

export const isHtmlPreviewFile = (path: string): boolean => /\.html?$/i.test(path);

export const isMermaidPreviewFile = (path: string): boolean => /\.(?:mmd|mermaid)$/i.test(path);

export const isPdfPreviewFile = (path: string): boolean => /\.pdf$/i.test(path);

export { binaryKind, officeKind };

export type IOfficeKind = NonNullable<ReturnType<typeof officeKind>>;
export type IBinaryKind = NonNullable<ReturnType<typeof binaryKind>>;

export type IRenderedMode = "markdown" | "table" | "html" | "mermaid";

export function renderedToggleLabel(mode: IRenderedMode, rendered: boolean): string {
  if (mode === "mermaid") return rendered ? "Show Mermaid source" : "Show rendered diagram";
  if (mode === "html") return rendered ? "Show HTML source" : "Show rendered page";
  if (mode === "table") return rendered ? "Show source" : "Show table";
  return rendered ? "Show markdown source" : "Show rendered markdown";
}

// Follows resolveDiffPathForWorkspace in apps/web/src/diffFileActions.ts.
function relativeSegments(
  filePath: string,
  windowsRoot: boolean,
  allowDrivePrefix: boolean,
): ReadonlyArray<string> | null {
  if (
    filePath.startsWith("/") ||
    isWindowsAbsolutePath(filePath) ||
    (!allowDrivePrefix && /^[a-zA-Z]:/.test(filePath))
  ) {
    return null;
  }
  // A tool call's patch can name files with either separator, so `..` is refused in both.
  const parts = filePath.split(/[\\/]/);
  if (parts.includes("..")) return null;
  const segments = (windowsRoot ? parts : filePath.split("/")).filter(
    (segment) => segment.length > 0 && segment !== ".",
  );
  return segments.length === 0 ? null : segments;
}

function workspaceInRepository(
  workspaceRoot: string | undefined,
  repositoryRoot: string | undefined,
): ReadonlyArray<string> | null {
  if (!workspaceRoot || !repositoryRoot) return null;
  const workspace = normalizeFileMetadataPath(workspaceRoot);
  const repository = normalizeFileMetadataPath(repositoryRoot);
  if (workspace === repository) return [];
  const separator = isWindowsAbsolutePath(repository) ? "\\" : "/";
  const prefix = repository.endsWith(separator) ? repository : `${repository}${separator}`;
  if (!workspace.startsWith(prefix)) return null;
  return workspace.slice(prefix.length).split(separator).filter(Boolean);
}

/** A diff's file as a workspace-relative path the Files preview opens, or null outside it. */
export function diffPathForWorkspace(input: {
  filePath: string;
  workspaceRoot: string | undefined;
  repositoryRoot: string | undefined;
}): string | null {
  const windowsRoot = [input.workspaceRoot, input.repositoryRoot].some(
    (root) => root !== undefined && isWindowsAbsolutePath(root),
  );
  const allowDrivePrefix =
    !windowsRoot && input.workspaceRoot !== undefined && isPosixAbsolutePath(input.workspaceRoot);
  if (isAbsolutePath(input.filePath)) {
    const relative = workspaceRelativeFilePath(input.filePath, input.workspaceRoot);
    const segments =
      relative === null ? null : relativeSegments(relative, windowsRoot, allowDrivePrefix);
    return segments ? segments.join("/") : null;
  }
  const fileSegments = relativeSegments(input.filePath, windowsRoot, allowDrivePrefix);
  if (!fileSegments) return null;
  const workspaceSegments = workspaceInRepository(input.workspaceRoot, input.repositoryRoot);
  if (!workspaceSegments || workspaceSegments.length === 0) return fileSegments.join("/");
  const caseInsensitive = input.repositoryRoot
    ? isWindowsAbsolutePath(input.repositoryRoot)
    : false;
  const inWorkspace = workspaceSegments.every((segment, index) => {
    const candidate = fileSegments[index];
    if (candidate === undefined) return false;
    return caseInsensitive ? candidate.toLowerCase() === segment : candidate === segment;
  });
  if (!inWorkspace) return null;
  const rest = fileSegments.slice(workspaceSegments.length);
  return rest.length > 0 ? rest.join("/") : null;
}

export type IWorkspaceMediaKind = "image" | "video" | "audio";

export function workspaceMediaKind(path: string): IWorkspaceMediaKind | null {
  if (isWorkspaceVideoPreviewPath(path)) return "video";
  if (isWorkspaceAudioPreviewPath(path)) return "audio";
  return isWorkspaceImagePreviewPath(path) ? "image" : null;
}

// Follows browserCanPlayAudio in apps/web/src/components/files/AudioPreview.tsx.
/** Chromium has no AIFF demuxer, so a known audio extension doesn't make a file playable. */
export function browserCanPlayAudio(
  file: { name: string; mimeType?: string },
  canPlayType: (type: string) => string = (type) =>
    document.createElement("audio").canPlayType(type),
): boolean {
  const mime = file.mimeType?.split(";", 1)[0]?.trim().toLowerCase();
  if (mime?.startsWith("audio/") && canPlayType(mime) !== "") return true;
  const type = audioMimeTypeFromExtension(file.name.slice(file.name.lastIndexOf(".")));
  return type === null ? !mime?.startsWith("audio/") : canPlayType(type) !== "";
}

// Follows showsRawText in apps/web/src/components/files/FilePreviewPanel.tsx.
export const offersWordWrap = (shown: { text: boolean; media: boolean; rendered: boolean }) =>
  shown.text && !shown.media && !shown.rendered;

// Follows isScopedSelectAllEvent in apps/web/src/components/files/fileSurfaceChrome.tsx.
export function isSelectAllKey(
  event: ShortcutEventLike & { isComposing: boolean },
  mac: boolean,
): boolean {
  if (event.isComposing) return false;
  return (
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    resolveEventKeys(event).has("a")
  );
}

// Follows createPositionMemory in apps/web/src/components/files/previewPosition.ts.
/** Reading positions outlive the preview, which unmounts when the file or thread changes. */
export function createPositionMemory<T>(limit = 100) {
  const positions = new Map<string, T>();
  return {
    get: (key: string | null) => (key === null ? undefined : positions.get(key)),
    set(key: string | null, position: T) {
      if (key === null) return;
      positions.delete(key);
      positions.set(key, position);
      const oldest = positions.keys().next();
      if (positions.size > limit && !oldest.done) positions.delete(oldest.value);
    },
  };
}

/** The preview downloads the file from its signed URL, so its text is never read. */
export const previewsFromUrl = (path: string): boolean =>
  workspaceMediaKind(path) !== null ||
  isPdfPreviewFile(path) ||
  officeKind({ name: path }) !== null ||
  binaryKind({ name: path }) !== null;

// Follows the revision suffix in WorkspaceImagePreview, WorkspaceVideoPreview and
// WorkspaceAudioPreview in apps/web/src/components/files/FilePreviewPanel.tsx. Two mints in the
// same millisecond sign identical URLs, so the revision also goes in the URL.
export function revisionedUrl(
  url: string,
  fileRevision: string | null,
  workspaceRevision: number,
): string {
  if (fileRevision === null && workspaceRevision === 0) return url;
  const [name, value] =
    fileRevision === null ? ["workspace", String(workspaceRevision)] : ["file", fileRevision];
  return `${url}${url.includes("?") ? "&" : "?"}${name}-revision=${encodeURIComponent(value)}`;
}

// Follows workspaceAssetResource in apps/web/src/components/files/filePreviewMode.ts.
/** A thread's file as the server signs it for an unsent draft: by folder, since it has no thread. */
export function draftFileResource(resource: AssetResource, cwd: string): AssetResource {
  if (resource._tag === "workspace-file") {
    // The server lets a page load the files beside it only when its path is relative.
    const path = workspaceRelativeFilePath(resource.path, cwd) ?? resource.path;
    return { _tag: "draft-workspace-file", cwd, path };
  }
  if (resource._tag !== "media-file") return resource;
  return {
    _tag: "draft-workspace-file",
    cwd,
    path: resource.path,
    ...(resource.disposition === undefined ? {} : { disposition: resource.disposition }),
  };
}

// Follows the resource in WorkspaceImagePreview in FilePreviewPanel.tsx.
export function workspaceMediaResource(
  kind: IWorkspaceMediaKind,
  threadId: string,
  absolutePath: string,
  cwd: string,
): AssetResource {
  const hostOnly = kind === "image" && workspaceRelativeFilePath(absolutePath, cwd) !== null;
  return {
    _tag: "media-file",
    threadId: ThreadId.make(threadId),
    path: absolutePath,
    ...(hostOnly ? { hostOnly: true } : {}),
  };
}

/** The image shown: the held one until the signed file's revision moves. */
export function shownImage(
  held: IPlaybackSource | null,
  latest: string | null,
  revision: string | null,
): IPlaybackSource | null {
  if (latest === null) return held;
  if (held !== null && held.Revision !== null && held.Revision === revision) return held;
  return { Src: latest, Revision: revision };
}

// Follows `fileMarkdownBaseDir` in apps/web/src/components/files/FileMarkdownPreview.tsx.
export function markdownBaseDir(relativePath: string, cwd: string): string {
  const slash = relativePath.lastIndexOf("/");
  const separator = isWindowsAbsolutePath(cwd)
    ? Math.max(slash, relativePath.lastIndexOf("\\"))
    : slash;
  return separator >= 0 ? resolvePathLinkTarget(relativePath.slice(0, separator + 1), cwd) : cwd;
}

// Follows MediaVideoPlayer in apps/web/src/components/media/MediaVideoPlayer.tsx and
// StandardAudioPreview in apps/web/src/components/files/AudioPreview.tsx: a loaded player keeps
// its source through a re-sign, and a changed file loads once playback pauses.
export interface IPlaybackSource {
  Src: string;
  Revision: string | null;
}

/** The source a player shows: the one it loaded, else the latest signed URL. */
export const playerSource = (held: IPlaybackSource | null, latest: string | null): string | null =>
  held?.Src ?? latest;

/** What a held source becomes when the file's revision may have moved; `held` when it stays. */
export function followRevision(input: {
  held: IPlaybackSource | null;
  latest: string | null;
  revision: string | null;
  sourceFailed: boolean;
  playing: boolean;
}): IPlaybackSource | null {
  const { held, latest, revision } = input;
  if (held === null || held.Revision === revision || input.playing) return held;
  if (latest === null && !input.sourceFailed) return held;
  return revision !== null && latest !== null ? { Src: latest, Revision: revision } : null;
}

/** A video fails only on its own source, or with no source when signing failed. */
export const videoFailed = (src: string | null, failedSrc: string | null, sourceFailed: boolean) =>
  src !== null ? failedSrc === src : sourceFailed;

/** A load error on a stale source falls through to the latest URL rather than failing. */
export const playerErrorFails = (src: string, latest: string | null): boolean =>
  latest === null || src === latest;
