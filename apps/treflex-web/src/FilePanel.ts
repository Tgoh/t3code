import { type AssetResource, ThreadId } from "@t3tools/contracts";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { type Entity, type OpenGenerator, open, action } from "treflex";

import { attachmentNeedsText, isWorkspaceMediaPath, type IUnsupportedText } from "./filePreview";
import {
  assetTextEffect,
  type IProjectFileRead,
  type IWireAttachment,
  readProjectFileEffect,
} from "./Infrastructure/commandEffects";
import { serverError } from "./Infrastructure/serverError";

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
  RevealLine: number | null;
  /** Counts the opens that asked for `RevealLine`, so asking again scrolls back to it. */
  RevealId: number;
  /** Null until the first read lands; a reread keeps the last one shown. */
  Read: IFileRead | null;
  /** Counts the workspace changes seen since the file opened, which media URLs key on. */
  Revision: number;
  /** Its next showing reads it. */
  Stale: boolean;
}

export const attachmentSource = (attachment: IWireAttachment): IFileSource => ({
  Kind: "attachment",
  Id: attachment.id,
  Name: attachment.name,
  MimeType: attachment.mimeType,
  SizeBytes: attachment.sizeBytes,
});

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
  try {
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
      }),
    );
    // The server refuses anything not UTF-8; stock decodes those bytes itself, UTF-16 included.
    if (
      read.Kind !== "error" ||
      read.Failure !== "binary_file" ||
      isWorkspaceMediaPath(source.Path)
    )
      return read;
    return yield* readText(
      draft,
      {
        _tag: "media-file",
        threadId: ThreadId.make(draft.ThreadId),
        path: resolvePathLinkTarget(source.Path, source.Cwd),
        disposition: "attachment",
      },
      0,
    );
  } catch (error) {
    return { Kind: "failed", Message: serverError(error).message };
  }
}

function sameRead(held: IFileRead, next: IFileRead): boolean {
  if (held.Kind === "text" && next.Kind === "text") {
    return (
      held.Contents === next.Contents &&
      held.ByteLength === next.ByteLength &&
      held.Truncated === next.Truncated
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

export const loadFile = action(
  function* loadFile(draft: IFilePanel): OpenGenerator {
    if (!needsRead(draft.Source)) return;
    const read = yield* readFile(draft, draft.Source);
    const kept = keptRead(draft.Read, read);
    if (kept !== draft.Read) draft.Read = kept;
  },
  { whileRunning: "restart" },
);
