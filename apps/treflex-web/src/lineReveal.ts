// Follows `createCodeViewFileReveal` in apps/web/src/components/diffs/useCodeViewFileReveal.ts, for
// a range of lines in a view that stays mounted.
import type {
  CodeViewScrollTarget,
  FileDiffMetadata,
  SelectedLineRange,
  SelectionSide,
} from "@pierre/diffs";

interface IRenderedFile {
  getDiffForSearch?(): FileDiffMetadata | undefined;
  revealLine?(line: number, side?: SelectionSide): boolean;
  expandHunk?(hunkIndex: number, direction: "up" | "down", lineCount: number): void;
  getLinePosition(line: number, side?: SelectionSide): unknown;
}

export interface IRevealingView {
  getItem(id: string): { collapsed?: boolean } | undefined;
  getRenderedItems(): readonly { id: string; instance: unknown }[];
  scrollTo(target: CodeViewScrollTarget): void;
}

const CONTEXT_LINES = 10;

// Pierre's `revealLine` won't expand a patch without its file, but its own expander reads the file
// first. The distances are from the edges of the collapsed gap.
function expandToLine(
  { hunks }: FileDiffMetadata,
  line: number,
  expandHunk: NonNullable<IRenderedFile["expandHunk"]>,
): boolean {
  if (
    hunks.some(
      (hunk) => line >= hunk.additionStart && line < hunk.additionStart + hunk.additionCount,
    )
  )
    return false;
  const next = hunks.findIndex((hunk) => line < hunk.additionStart);
  const previous = next === -1 ? hunks.at(-1) : hunks[next - 1];
  const fromStart = line - (previous ? previous.additionStart + previous.additionCount : 1) + 1;
  const after = next === -1 ? undefined : hunks[next];
  if (after === undefined) expandHunk(hunks.length, "up", fromStart + CONTEXT_LINES);
  else if (fromStart <= after.additionStart - line)
    expandHunk(next, "up", fromStart + CONTEXT_LINES);
  else expandHunk(next, "down", after.additionStart - line + CONTEXT_LINES);
  return true;
}

/** An old line's number in the new file, going by the hunks around it. */
function newLineOf(diff: FileDiffMetadata, line: number): number {
  const next = diff.hunks.find((hunk) => line < hunk.deletionStart + hunk.deletionCount);
  if (next) return line + next.additionStart - next.deletionStart;
  const last = diff.hunks.at(-1);
  return last
    ? line + last.additionStart + last.additionCount - last.deletionStart - last.deletionCount
    : line;
}

const holdsOldLine = (diff: FileDiffMetadata, line: number) =>
  diff.hunks.some(
    (hunk) => line >= hunk.deletionStart && line < hunk.deletionStart + hunk.deletionCount,
  );

/** Scrolls to a range of lines, once its file is drawn and the lines around it are expanded. */
export function createLineReveal(view: () => IRevealingView) {
  let pending: {
    Id: string;
    Range: SelectedLineRange;
    PositionedFile: boolean;
    LoadingFile: boolean;
    Settling: boolean;
  } | null = null;

  const flush = () => {
    if (pending === null) return;
    const { Id, Range } = pending;
    const item = view().getItem(Id);
    if (item === undefined || item.collapsed === true) return;
    const rendered = view()
      .getRenderedItems()
      .find((entry) => entry.id === Id);
    if (rendered === undefined) {
      if (pending.PositionedFile) return;
      pending.PositionedFile = true;
      view().scrollTo({ type: "item", id: Id, align: "start" });
      return;
    }
    const file = rendered.instance as IRenderedFile;
    const diff = file.getDiffForSearch?.();
    const ends = [
      { Line: Range.start, Side: Range.side },
      { Line: Range.end, Side: Range.endSide ?? Range.side },
    ];
    if (diff?.isPartial && file.expandHunk) {
      if (pending.LoadingFile) return;
      const { expandHunk } = file;
      const outside = new Set(
        ends.flatMap(({ Line, Side }) => {
          if (Side !== "deletions") return [Line];
          return holdsOldLine(diff, Line) ? [] : [newLineOf(diff, Line)];
        }),
      );
      const opened = [...outside].map((line) => expandToLine(diff, line, expandHunk));
      if (opened.some(Boolean)) {
        if (pending !== null) pending.LoadingFile = true;
        return;
      }
    }
    const expanded = ends.map(({ Line, Side }) => file.revealLine?.(Line, Side) === true);
    if (expanded.some(Boolean)) return;
    if (ends.some(({ Line, Side }) => !file.getLinePosition(Line, Side))) return;
    // Pierre can draw the file again right after this scroll and lose it, so the next draw repeats it.
    pending = pending?.Settling === false ? { ...pending, Settling: true } : null;
    view().scrollTo({ type: "range", id: Id, range: Range, align: "center" });
  };

  return {
    request(Id: string, Range: SelectedLineRange) {
      pending = { Id, Range, PositionedFile: false, LoadingFile: false, Settling: false };
      flush();
    },
    cancel() {
      pending = null;
    },
    flush,
  };
}
