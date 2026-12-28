import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import {
  action,
  type ActionGenerator,
  entity,
  type Entity,
  handOff,
  open,
  type OpenGenerator,
  publishToNearest,
} from "treflex";

import type { IEnvironment } from "./Environment";
import { type IFilePanel, type IFileSource, loadFile } from "./FilePanel";
import { writeProjectFileEffect } from "./Infrastructure/commandEffects";
import { delay } from "./Infrastructure/delay";
import { dismissToast, toast } from "./Infrastructure/toasts";
import { fileOf } from "./RightPanel";
import { filePanels } from "./ThreadSession";

// Follows fileSaveCoordinator.ts, fileSaveSessions.ts and projectFilesQueryState.ts in
// apps/web/src/components/files. Main state holds the text from the first edit until the server
// has it, so no tab, thread or view that closes meanwhile can take it along.

declare module "treflex" {
  interface MessageRegistry {
    "File/Saved": { File: IFileRef; Contents: string };
    /** `Message` is null when the file on disk holds some other text. */
    "File/SaveFailed": { File: IFileRef; Message: string | null };
  }
}

const SAVE_DELAY_MS = 500;

/** A workspace file. */
export interface IFileRef {
  Cwd: string;
  Path: string;
}

/** An edited file's text that the server doesn't have yet. */
export interface IFileDraft extends Entity<IFileDraft>, IFileRef {
  EnvironmentId: string;
  Contents: string;
  /** The `fileContentRevision` of each text a save may replace; null once the person chose theirs. */
  Replaces: string[] | null;
  /** A save was refused, and the person hasn't chosen between their text and the file's. */
  ChangedOnDisk: boolean;
  /** Its save shouldn't wait for more typing. */
  Due: boolean;
}

export const fileDraftKey = ({ Cwd, Path }: IFileRef): string => `${Cwd}\0${Path}`;

const refOf = ({ Cwd, Path }: IFileRef): IFileRef => ({ Cwd, Path });
const toastId = (file: IFileRef): string => `file-save:${fileDraftKey(file)}`;

const shows = (source: IFileSource, file: IFileRef): boolean =>
  source.Kind === "workspace" && source.Path === file.Path && source.Cwd === file.Cwd;

const panelsOf = (draft: IEnvironment, file: IFileRef): IFilePanel[] =>
  Object.values(draft.Local.ThreadSessions).flatMap((session) =>
    filePanels(session).filter((panel) => shows(panel.Source, file)),
  );

function onScreen(draft: IEnvironment): IFilePanel | null {
  const session = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  if (session === undefined || draft.Local.View !== null) return null;
  return fileOf(session.Panels.Dialog) ?? fileOf(session.Panels.Right);
}

const saveNow = action(
  function* saveNow(draft: IFileDraft): OpenGenerator {
    while (draft.Due) {
      draft.Due = false;
      const { Contents: sent, Replaces } = draft;
      if (draft.ChangedOnDisk && Replaces !== null) return;
      const answer = yield* open(
        writeProjectFileEffect({
          ...refOf(draft),
          EnvironmentId: draft.EnvironmentId,
          Contents: sent,
          Replaces: Replaces === null ? null : [...Replaces],
        }),
      );
      if (answer.Kind === "saved") {
        draft.Replaces = [fileContentRevision(sent)];
        draft.ChangedOnDisk = false;
        yield* publishToNearest(draft, "File/Saved", { File: refOf(draft), Contents: sent });
        continue;
      }
      if (answer.Kind === "changed") draft.ChangedOnDisk = true;
      // Their choice covers one save, so the question is open again.
      else if (draft.Replaces === null) draft.Replaces = [];
      // It may have arrived, and mustn't then look like somebody else's change.
      else if (answer.Unanswered) draft.Replaces.push(fileContentRevision(sent));
      yield* publishToNearest(draft, "File/SaveFailed", {
        File: refOf(draft),
        Message: answer.Kind === "failed" ? answer.Message : null,
      });
    }
  },
  { whileRunning: "ignore" },
);

function* save(draft: IFileDraft): ActionGenerator {
  draft.Due = true;
  yield* handOff(saveNow(draft));
}

const saveSoon = action(
  function* saveSoon(draft: IFileDraft): OpenGenerator {
    yield* open(delay(SAVE_DELAY_MS));
    yield* save(draft);
  },
  { whileRunning: "restart" },
);

/** `base` is the text the edit was made in, which is what its save may replace. */
export const editFile = action(
  function* editFile(
    draft: IEnvironment,
    file: IFileRef,
    contents: string,
    base: string,
  ): ActionGenerator {
    const { FileDrafts: drafts } = draft.Local;
    const key = fileDraftKey(file);
    const held = drafts[key];
    if (held !== undefined) held.Contents = contents;
    else if (contents === base) return;
    else
      drafts[key] = yield* entity<IFileDraft>({
        ...refOf(file),
        EnvironmentId: draft.EnvironmentId,
        Contents: contents,
        Replaces: [fileContentRevision(base)],
        ChangedOnDisk: false,
        Due: false,
      });
    yield* handOff(saveSoon(drafts[key]!));
  },
  { redactArgs: true },
);

/** Saves over whatever the file holds by now. */
export const saveOverDisk = action(function* saveOverDisk(
  draft: IEnvironment,
  file: IFileRef,
): ActionGenerator {
  const held = draft.Local.FileDrafts[fileDraftKey(file)];
  if (held === undefined) return;
  held.Replaces = null;
  yield* save(held);
});

/** Drops the person's own text for the file's. */
export const dropFileDraft = action(function* dropFileDraft(
  draft: IEnvironment,
  file: IFileRef,
): ActionGenerator {
  delete draft.Local.FileDrafts[fileDraftKey(file)];
  yield* dismissToast(toastId(file));
  for (const panel of panelsOf(draft, file)) {
    panel.Read = null;
    panel.Saves += 1;
    yield* handOff(loadFile(panel));
  }
});

/** Saves every unsaved file without waiting: the page may be about to go, or the server is back. */
export const saveFiles = action(function* saveFiles(draft: IEnvironment): ActionGenerator {
  for (const held of Object.values(draft.Local.FileDrafts)) yield* save(held);
});

/** Tries the file on screen again, if its last save failed. */
export function* saveShownFile(draft: IEnvironment): ActionGenerator {
  const source = onScreen(draft)?.Source;
  const held =
    source?.Kind === "workspace" ? draft.Local.FileDrafts[fileDraftKey(source)] : undefined;
  if (held !== undefined) yield* save(held);
}

export function* fileSaved(draft: IEnvironment, file: IFileRef, contents: string): ActionGenerator {
  yield* dismissToast(toastId(file));
  const key = fileDraftKey(file);
  if (draft.Local.FileDrafts[key]?.Contents !== contents) return;
  // In one step with the draft's end: between the two, a view would show the text before the edit.
  delete draft.Local.FileDrafts[key];
  const panels = panelsOf(draft, file);
  for (const panel of panels) {
    panel.Read = {
      Kind: "text",
      Contents: contents,
      ByteLength: new TextEncoder().encode(contents).byteLength,
      Truncated: false,
    };
    panel.Saves += 1;
  }
  for (const panel of panels) yield* handOff(loadFile(panel));
}

export function* fileSaveFailed(
  draft: IEnvironment,
  file: IFileRef,
  message: string | null,
): ActionGenerator {
  if (message === null) for (const panel of panelsOf(draft, file)) yield* handOff(loadFile(panel));
  const shown = onScreen(draft);
  // The file's own tab asks which text to keep.
  if (message === null && shown !== null && shows(shown.Source, file)) return;
  yield* toast({
    Kind: "error",
    Id: toastId(file),
    Title: "Could not save file",
    Description:
      message ??
      `${file.Path} changed on disk while you were editing. Open it again to choose which version to keep.`,
  });
}
