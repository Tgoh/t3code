import type { CodeViewDiffItem, SelectedLineRange } from "@pierre/diffs";
import type { ReviewCommentContextRecord } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, For, Match, Show, Switch, untrack } from "solid-js";

import { fileDiffRows, type INoteRange, movedRecord, noteRange, noteRecord } from "./diffNoteRows";
import { fileDiffPath } from "./diffRendering";
import {
  DiffViewer,
  type IDiffMark,
  type IDiffViewProps,
  type IPlacedMark,
  type IShownFile,
} from "./DiffViewer";
import type { IFieldVoice } from "./FieldDictation";
import { newNoteId } from "./FileNotes";
import { LineNote, LineNoteDraft } from "./LineNote";

// Follows AnnotatableCodeView in apps/web/src/components/diffs.

/** What's drawn below a line: comments, the one being written, or an image below the header. */
interface INoteMark extends IDiffMark {
  Image?: string;
  Comments?: string[];
}

export interface IDiffNotes {
  /** Names the scope in its comments. */
  Section: { Id: string; Title: string };
  Comments: readonly ReviewCommentContextRecord[];
  /** The comment being written, and the file it's in. */
  Writing: { FileKey: string; Record: ReviewCommentContextRecord } | null;
  Text: string;
  Begin: (fileKey: string, record: ReviewCommentContextRecord) => void;
  Write: (text: string) => void;
  Cancel: () => void;
  /** Puts the note in the message, as `record` on the lines it's on now. An empty one is a quote. */
  Finish: (record: ReviewCommentContextRecord, text: string) => void;
  Delete: (id: string) => void;
  /** Dictates the comment being written. */
  Voice?: IFieldVoice | undefined;
}

interface IPlacedNotes {
  ByFile: Map<string, IPlacedMark<INoteMark>[]>;
  /** The comment being written, with the lines it's on now. */
  Writing: { FileKey: string; Range: INoteRange; Record: ReviewCommentContextRecord } | null;
}

/** Puts each comment below the last of its lines, with the ones that end on the same line together. */
function placeNotes(
  files: readonly IShownFile[],
  comments: readonly ReviewCommentContextRecord[],
  writing: IDiffNotes["Writing"],
): IPlacedNotes {
  const placed: IPlacedNotes = { ByFile: new Map(), Writing: null };
  for (const { Entry: entry, Image } of files) {
    const path = fileDiffPath(entry.FileDiff);
    const here = comments.filter((record) => record.filePath === path);
    const written = writing?.FileKey === entry.Key ? writing.Record : null;
    if (here.length === 0 && written === null && Image === null) continue;
    const rows = here.length === 0 && written === null ? [] : fileDiffRows(entry.FileDiff);
    const groups = new Map<string, IPlacedMark<{ Key: string; Comments: string[] }>>();
    for (const record of here) {
      const range = noteRange(rows, record, false);
      if (range === null) continue;
      const Key = `lines:${entry.Key}:${range.endSide}:${range.end}`;
      const group = groups.get(Key) ?? {
        side: range.endSide,
        lineNumber: range.end,
        metadata: { Key, Comments: [] },
      };
      group.metadata.Comments.push(record.contextId);
      groups.set(Key, group);
    }
    const marks: IPlacedMark<INoteMark>[] = [...groups.values()];
    const range = written === null ? null : noteRange(rows, written, true);
    if (written !== null && range !== null) {
      placed.Writing = { FileKey: entry.Key, Range: range, Record: movedRecord(rows, written) };
      marks.push({
        side: range.endSide,
        lineNumber: range.end,
        metadata: { Key: `writing:${written.contextId}` },
      });
    }
    if (Image !== null)
      marks.push({
        side: "additions",
        lineNumber: 0,
        metadata: { Key: `image:${entry.Key}`, Image },
      });
    if (marks.length > 0) placed.ByFile.set(entry.Key, marks);
  }
  return placed;
}

export default function DiffCodeView(
  props: IDiffViewProps & {
    image: (path: string) => JSX.Element;
    notes: IDiffNotes;
  },
) {
  const placed = createMemo(() =>
    placeNotes(props.files, props.notes.Comments, props.notes.Writing),
  );
  const writing = createMemo(() => placed().Writing !== null);
  let view: { Deselect: () => void } | undefined;
  /** The note begun here, whose card takes the focus once; one drawn again doesn't. */
  let begun: string | null = null;
  const takesFocus = (id: string) => {
    if (id !== begun) return false;
    begun = null;
    return true;
  };
  const begin = (range: SelectedLineRange, { id, fileDiff }: CodeViewDiffItem<INoteMark>) => {
    const { Section, Begin } = untrack(() => props.notes);
    const record = noteRecord(fileDiffRows(fileDiff), range, {
      Id: newNoteId(),
      SectionId: Section.Id,
      SectionTitle: Section.Title,
      Path: fileDiffPath(fileDiff),
    });
    if (record === null) return;
    begun = record.contextId;
    Begin(id, record);
  };
  return (
    <DiffViewer<INoteMark>
      {...props}
      ref={(held) => {
        view = held;
      }}
      marks={placed().ByFile}
      selected={placed().Writing}
      pickable={!writing()}
      onPick={(range, item, dragged) => {
        if (!dragged) begin(range, item);
      }}
      mark={(mark) => (
        <Switch>
          <Match when={mark().Image}>{(path) => props.image(path())}</Match>
          <Match when={mark().Comments}>
            {(ids) => (
              <div class="divide-y divide-border/30 border-y border-border/30">
                <For each={ids()}>
                  {(id) => (
                    <Show when={props.notes.Comments.find((held) => held.contextId === id)}>
                      {(record) => (
                        <LineNote
                          text={record().text}
                          onDelete={() => {
                            view?.Deselect();
                            props.notes.Delete(id);
                          }}
                        />
                      )}
                    </Show>
                  )}
                </For>
              </div>
            )}
          </Match>
          <Match when={placed().Writing}>
            {(note) => (
              <div class="py-1">
                <LineNoteDraft
                  rangeLabel={note().Record.rangeLabel}
                  text={props.notes.Text}
                  onTextChange={(text) => props.notes.Write(text)}
                  onComment={(text) => props.notes.Finish(note().Record, text)}
                  onQuote={(text) => props.notes.Finish(note().Record, text)}
                  onCancel={() => props.notes.Cancel()}
                  voice={props.notes.Voice}
                  submitting={() => ({ Kind: "diffNote", Record: note().Record })}
                  focusOnMount={untrack(() => takesFocus(note().Record.contextId))}
                />
              </div>
            )}
          </Match>
        </Switch>
      )}
    />
  );
}
