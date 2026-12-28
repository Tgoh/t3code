import type { WorkflowDefinitionFile } from "@t3tools/contracts";
import { action, attempt, handOff, open, type OpenGenerator } from "treflex";

import type { IEnvironment } from "./Environment";
import { definitionsView } from "./Infrastructure/address";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { deleteWorkflowFileEffect, saveWorkflowFileEffect } from "./Infrastructure/workflows";
import { openView } from "./Settings";
import { type IDefinitionDraft, readFiles } from "./WorkflowsPage";

// Follows apps/web/src/components/workflows/WorkflowDefinitionEditor.tsx, except that an unsaved
// file is kept when it's left, where stock asks whether to lose it.

/** The editor gives a file one line ending, so putting back the text of one that mixes them differs. */
const sameText = (left: string, right: string) =>
  left === right || left.replace(/\r\n?/g, "\n") === right.replace(/\r\n?/g, "\n");

/** What an edit starts from: the file as the server has it, or a new one's first text. */
export interface IDefinitionStart {
  Text: string;
  New: boolean;
}

const newDraft = ({ Text, New }: IDefinitionStart): IDefinitionDraft => ({
  Base: Text,
  New,
  Text: null,
  Saving: null,
  Problems: [],
  Written: false,
  Revision: null,
  Failure: null,
});

/** The open file as the editor shows it. */
export function definitionShown(
  file: WorkflowDefinitionFile | undefined,
  held: IDefinitionDraft | undefined,
  template: string,
  revision: number | null,
) {
  const start: IDefinitionStart = { Text: file?.source ?? template, New: file === undefined };
  const moved = held !== undefined && (held.New ? !start.New : file?.source !== held.Base);
  // What a save here came to is old news once the file is another.
  const edit =
    held !== undefined && moved && held.Text === null && held.Saving === null ? undefined : held;
  const onDisk = file?.problems ?? [];
  const caughtUp = edit?.Written === true && edit.Revision !== revision && onDisk.length === 0;
  const problems = edit === undefined || caughtUp ? [] : edit.Problems;
  const dirty = edit === undefined || edit.Text === null ? start.New : true;
  return {
    Start: start,
    Text: edit?.Text ?? edit?.Saving ?? start.Text,
    Dirty: dirty,
    /** There are edits to drop, which an untouched new file hasn't. */
    Edited: edit !== undefined && edit.Text !== null,
    Saving: edit !== undefined && edit.Saving !== null,
    /** The file changed under the edits. */
    Stale: edit !== undefined && moved && (file === undefined || file.source !== edit.Saving),
    OnDisk: onDisk,
    Problems: problems,
    Written: edit?.Written ?? false,
    Failure: edit?.Failure ?? null,
    Running:
      edit !== undefined &&
      edit.Written &&
      !dirty &&
      problems.length === 0 &&
      onDisk.length === 0 &&
      edit.Failure === null,
  };
}

export const writeDefinition = action(function* writeDefinition(
  draft: IEnvironment,
  name: string,
  text: string,
  start: IDefinitionStart,
) {
  const drafts = draft.Local.WorkflowDrafts;
  const held = drafts[name];
  if (
    held === undefined ||
    (held.Text === null && held.Saving === null && held.Base !== start.Text)
  )
    drafts[name] = newDraft(start);
  const edit = drafts[name]!;
  // While a save is out, the old text put back is an edit of what it's saving.
  edit.Text = edit.Saving === null && sameText(text, edit.Base) ? null : text;
});

/** Lets the edits go, for the file as the server has it. */
export const dropDefinition = action(function* dropDefinition(draft: IEnvironment, name: string) {
  if (draft.Local.WorkflowDrafts[name]?.Saving === null) delete draft.Local.WorkflowDrafts[name];
});

/** The environment's, as `deleteDefinition` is, so leaving the page doesn't cut the request off. */
export const saveDefinition = action(function* saveDefinition(
  draft: IEnvironment,
  name: string,
  start: IDefinitionStart,
): OpenGenerator {
  const drafts = draft.Local.WorkflowDrafts;
  if (draft.Local.WorkflowsPage?.Deleting === name) return;
  if (start.New) drafts[name] ??= newDraft(start);
  const edit = drafts[name];
  const source = edit?.Text ?? (edit?.New === true ? edit.Base : null);
  if (edit === undefined || edit.Saving !== null || source === null) return;
  edit.Text = source;
  edit.Saving = source;
  edit.Failure = null;
  const [failure, result] = yield* attempt(
    open(
      saveWorkflowFileEffect({ EnvironmentId: draft.EnvironmentId, Name: name, Source: source }),
    ),
    ServerError,
  );
  const page = draft.Local.WorkflowsPage;
  edit.Saving = null;
  if (failure) edit.Failure = failure.message;
  else {
    edit.Problems = result.problems;
    edit.Written = result.changed;
    edit.Revision = page?.Files.Data?.revision ?? null;
  }
  if (result?.changed) {
    edit.Base = source;
    edit.New = false;
    const data = page?.Files.Data;
    if (page != null && data != null) {
      const file = data.files.find((candidate) => candidate.name === name);
      page.Files.Data = {
        ...data,
        files:
          file === undefined
            ? [...data.files, { name, source, workflows: [], problems: [] }]
            : data.files.map((candidate) =>
                candidate === file ? { ...candidate, source } : candidate,
              ),
      };
      page.Files.Due = true;
      yield* handOff(readFiles(page));
    }
  }
  if (!edit.New && sameText(edit.Text, edit.Base)) edit.Text = null;
  const view = draft.Local.View;
  if (view?.Kind === "workflows" && view.File === name) return;
  const problem = edit.Failure ?? edit.Problems[0]?.message;
  if (problem !== undefined)
    yield* toast({
      Kind: "error",
      Title: edit.Written ? `${name} was saved, but it doesn't run yet` : `Could not save ${name}`,
      Description: problem,
    });
  if (edit.Text === null) delete drafts[name];
});

export const deleteDefinition = action(function* deleteDefinition(
  draft: IEnvironment,
  name: string,
): OpenGenerator {
  const page = draft.Local.WorkflowsPage;
  if (page === null || page.Deleting !== null) return;
  if ((draft.Local.WorkflowDrafts[name]?.Saving ?? null) !== null) return;
  page.Deleting = name;
  const [failure, result] = yield* attempt(
    open(deleteWorkflowFileEffect({ EnvironmentId: draft.EnvironmentId, Name: name })),
    ServerError,
  );
  const shown = draft.Local.WorkflowsPage;
  if (shown !== null) shown.Deleting = null;
  const problems = failure ? [{ message: failure.message }] : result.problems;
  const deleted = result?.changed === true;
  const view = draft.Local.View;
  const here = view?.Kind === "workflows" && view.File === name;
  if (deleted) {
    delete draft.Local.WorkflowDrafts[name];
    if (shown !== null) {
      if (shown.Files.Data !== null)
        shown.Files.Data = {
          ...shown.Files.Data,
          files: shown.Files.Data.files.filter((file) => file.name !== name),
        };
      shown.Files.Due = true;
      yield* handOff(readFiles(shown));
    }
    if (here) yield* openView(draft, definitionsView(view));
  }
  if (problems.length === 0) return;
  if (here && shown !== null) shown.Refusal = { Problems: problems, Deleted: deleted };
  else
    yield* toast({
      Kind: "error",
      Title: deleted
        ? `${name} was deleted, but what runs hasn't caught up yet`
        : `Could not delete ${name}`,
      Description: problems[0]!.message,
    });
});
