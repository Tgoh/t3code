import { type AssetResource, ThreadId } from "@t3tools/contracts";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import {
  attempt,
  type ActionGenerator,
  type Entity,
  handOff,
  type OpenGenerator,
  open,
  action,
  publishToNearest,
  select,
} from "treflex";

import { unsent } from "./checkout";
import {
  attachmentNeedsText,
  draftFileResource,
  type IUnsupportedText,
  previewsFromUrl,
} from "./filePreview";
import {
  assetTextEffect,
  type IProjectFileRead,
  type IWireAttachment,
  readProjectFileEffect,
} from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";

declare module "treflex" {
  interface MessageRegistry {
    /** A tab's path turned out to be a folder, or no longer is one. */
    "File/KindRead": { ThreadId: string };
  }
}

export type IFileSource =
  | {
      Kind: "workspace";
      /** Workspace-relative, or an absolute host path for a file outside the workspace. */
      Path: string;
      Cwd: string;
    }
  | {
      Kind: "attachment";
      Id: string;
      Name: string;
      MimeType: string;
      SizeBytes: number;
    };

export type IFileRead =
  | IProjectFileRead
  | { Kind: "attachment"; Text: string; Truncated: boolean }
  | { Kind: "unsupported"; Code: IUnsupportedText }
  | { Kind: "failed"; Message: string };

/** A file in a tab of the right panel. */
export interface IFilePanel extends Entity<IFilePanel> {
  EnvironmentId: string;
  ThreadId: string;
  Source: IFileSource;
  /** The deeper path a folder's breadcrumbs keep after going up to it, or null. */
  Trail: string | null;
  /** The next file picked in the folder browser replaces its tab. */
  Preview: boolean;
  RevealLine: number | null;
  /** Counts the opens that asked for `RevealLine`, so asking again scrolls back to it. */
  RevealId: number;
  /** Null until the first read lands; a reread keeps the last one shown. */
  Read: IFileRead | null;
  /** Counts the workspace changes seen since the file opened, which media URLs key on. */
  Revision: number;
  /** Counts this client's writes of the file, so a read that began before one is dropped. */
  Saves: number;
  /** Its next showing reads it. */
  Stale: boolean;
  /** The comment being written on its lines. */
  Note: IFileNote | null;
  /** The message's comments whose lines an edit took out, which the file no longer shows. */
  LostNotes: string[];
}

/** A note on a file's lines, counted from 1, `End` included. */
export interface IFileNote {
  /** The `contextId` its record has, or gets once it's in the message. */
  Id: string;
  Start: number;
  End: number;
  /** The lines' own text, which finds them again in a changed file; null once an edit took them out. */
  Lines: string | null;
  Text: string;
}

export const attachmentSource = (attachment: IWireAttachment): IFileSource => ({
  Kind: "attachment",
  Id: attachment.id,
  Name: attachment.name,
  MimeType: attachment.mimeType,
  SizeBytes: attachment.sizeBytes,
});

/** The path names a folder, which its read finds out; a breadcrumb trail says so beforehand. */
export function isFolder(panel: IFilePanel): boolean {
  if (panel.Source.Kind !== "workspace") return false;
  if (panel.Read === null) return panel.Trail !== null;
  return panel.Read.Kind === "error" && panel.Read.Failure === "path_not_file";
}

export function needsRead(source: IFileSource): boolean {
  return (
    source.Kind === "workspace" ||
    attachmentNeedsText(filePreviewKind({ name: source.Name, mimeType: source.MimeType }))
  );
}

function* readText(
  draft: IFilePanel,
  resource: AssetResource,
  sizeBytes: number,
): OpenGenerator<IFileRead> {
  const text = yield* open(
    assetTextEffect({
      EnvironmentId: draft.EnvironmentId,
      Resource: resource,
      SizeBytes: sizeBytes,
    }),
  );
  return "Unsupported" in text
    ? { Kind: "unsupported", Code: text.Unsupported }
    : { Kind: "attachment", Text: text.Text, Truncated: text.Truncated };
}

function* readFile(draft: IFilePanel, source: IFileSource): OpenGenerator<IFileRead> {
  if (source.Kind === "attachment") {
    return yield* readText(
      draft,
      {
        _tag: "attachment",
        attachmentId: source.Id,
        fileName: source.Name,
        mimeType: source.MimeType,
        disposition: "inline",
      },
      source.SizeBytes,
    );
  }
  const read = yield* open(
    readProjectFileEffect({
      EnvironmentId: draft.EnvironmentId,
      Cwd: source.Cwd,
      Path: source.Path,
      WaitForSession: true,
    }),
  );
  // The server refuses anything not UTF-8; stock decodes those bytes itself, UTF-16 included.
  if (read.Kind !== "error" || read.Failure !== "binary_file" || previewsFromUrl(source.Path))
    return read;
  const resource: AssetResource = {
    _tag: "media-file",
    threadId: ThreadId.make(draft.ThreadId),
    path: resolvePathLinkTarget(source.Path, source.Cwd),
    disposition: "attachment",
  };
  return yield* readText(
    draft,
    (yield* select(unsent, draft)) ? draftFileResource(resource, source.Cwd) : resource,
    0,
  );
}

function sameRead(held: IFileRead, next: IFileRead): boolean {
  if (held.Kind === "text" && next.Kind === "text") {
    return (
      held.Contents === next.Contents &&
      held.ByteLength === next.ByteLength &&
      held.Truncated === next.Truncated &&
      held.ReadOnly === next.ReadOnly
    );
  }
  if (held.Kind === "attachment" && next.Kind === "attachment") {
    return held.Text === next.Text && held.Truncated === next.Truncated;
  }
  return false;
}

// Follows useProjectFileQuery in apps/web/src/components/files/projectFilesQueryState.ts: only a
// dropped read keeps the last contents; the server's refusal of a renamed or deleted file shows.
export function keptRead(held: IFileRead | null, next: IFileRead): IFileRead | null {
  const shown = held?.Kind === "text" || held?.Kind === "attachment";
  if (held === null || !shown) return next;
  if (next.Kind === "failed") return held;
  return sameRead(held, next) ? held : next;
}

const folderOf = (source: IFileSource) => (source.Kind === "workspace" ? source.Cwd : null);

export const loadFile = action(
  function* loadFile(draft: IFilePanel): OpenGenerator {
    if (!needsRead(draft.Source)) return;
    const { Saves } = draft;
    const folder = folderOf(draft.Source);
    const [failure, answer] = yield* attempt(readFile(draft, draft.Source), ServerError);
    if (draft.Saves !== Saves || folderOf(draft.Source) !== folder) return;
    if (failure) draft.Stale = true;
    const read: IFileRead = failure ? { Kind: "failed", Message: failure.message } : answer;
    const kept = keptRead(draft.Read, read);
    const wasFolder = isFolder(draft);
    if (kept !== draft.Read) draft.Read = kept;
    if (isFolder(draft) !== wasFolder)
      yield* publishToNearest(draft, "File/KindRead", { ThreadId: draft.ThreadId });
  },
  { whileRunning: "restart" },
);

export const reloadFile = action(function* reloadFile(draft: IFilePanel): ActionGenerator {
  draft.Read = null;
  yield* handOff(loadFile(draft));
});
