import {
  type DiffLineAnnotation,
  FileDiff,
  type FileDiffContentsLoader,
  type FileDiffMetadata,
  type FileDiffOptions,
  type SelectedLineRange,
} from "@pierre/diffs";
import { type JSX, Portal } from "@solidjs/web";
import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";

import { codeThemeName } from "./codeHighlighter";
import { codeScheme, type ICodeTheme } from "./codeThemes";
import { DIFF_VIEW_UNSAFE_CSS } from "./diffRendering";
import type { IDiffMark } from "./DiffViewer";
import { acquireDiffWorkers, followScheme } from "./diffWorkers";
import { createNoteSlots } from "./lineNoteSlots";

// Follows guideExcerpt.css and the options of GuideExcerpt.tsx and GuideFileDiff.tsx in
// apps/web/src/components/pullRequest/guide.
const EXCERPT_CSS = `[data-code]::-webkit-scrollbar-thumb { background-color: var(--diffs-bg-context); }`;

/** One file's diff as tall as its lines, with things drawn below them. */
export function GuideDiff<M extends IDiffMark>(props: {
  file: FileDiffMetadata;
  scheme: ICodeTheme;
  marks: DiffLineAnnotation<M>[];
  mark: (mark: () => M) => JSX.Element;
  /** The lines being written about. */
  selected: SelectedLineRange | null;
  /** Whether lines can be picked. */
  pickable: boolean;
  /** The + button beside the picked lines was pressed, or `dragged`: they were just picked. */
  onPick: (range: SelectedLineRange, dragged: boolean) => void;
  /** Reads the lines around those shown, which stay hidden for good without it. */
  loadFile: FileDiffContentsLoader | null;
  /** What ends the file's header, which isn't drawn without it. Read once. */
  header: (() => JSX.Element) | null;
}) {
  const slots = createNoteSlots<M>({ key: (mark) => mark.Key });
  const header = untrack(() => props.header);
  const headerEnd = document.createElement("span");
  const workers = acquireDiffWorkers(untrack(() => props.scheme));
  const loadDiffFiles: FileDiffContentsLoader = async (fileDiff) => {
    if (props.loadFile === null) throw new Error("This diff's file can't be read.");
    return props.loadFile(fileDiff);
  };
  const options = (): FileDiffOptions<M, undefined> => ({
    diffStyle: "unified",
    lineDiffType: "none",
    overflow: "scroll",
    theme: codeThemeName(props.scheme),
    themeType: codeScheme(props.scheme),
    preferredHighlighter: "highlights",
    unsafeCSS: header === null ? DIFF_VIEW_UNSAFE_CSS : `${DIFF_VIEW_UNSAFE_CSS}\n${EXCERPT_CSS}`,
    controlledSelection: true,
    enableGutterUtility: props.pickable,
    enableLineSelection: props.pickable,
    onGutterUtilityClick: (range) => props.onPick(range, false),
    onLineSelectionEnd: (range) => {
      if (range !== null) props.onPick(range, true);
    },
    renderAnnotation: ({ metadata }) => slots.element(metadata as M),
    ...(header === null ? { disableFileHeader: true } : { renderHeaderMetadata: () => headerEnd }),
    ...(props.loadFile === null ? { hunkSeparators: "simple" as const } : { loadDiffFiles }),
  });
  const view = new FileDiff<M>(untrack(options), workers.pool);
  const [host, setHost] = createSignal<HTMLDivElement>();
  createEffect(
    () => [host(), props.scheme, props.pickable, props.loadFile === null] as const,
    ([containerWrapper], before) => {
      if (containerWrapper === undefined || before === undefined) return;
      view.setOptions(untrack(options));
      if (view.fileDiff !== undefined) view.rerender();
    },
  );
  createEffect(
    () => [host(), props.file, props.marks, props.selected] as const,
    ([containerWrapper, fileDiff, lineAnnotations, selected]) => {
      if (containerWrapper === undefined) return;
      view.render({ fileDiff, lineAnnotations, containerWrapper });
      view.setSelectedLines(selected, { notify: false });
    },
  );
  createEffect(
    () => props.scheme,
    (scheme) => {
      void followScheme(workers.pool, scheme).catch(() => undefined);
    },
  );
  onCleanup(() => {
    view.cleanUp();
    workers.release();
  });
  return (
    <>
      <div ref={setHost} class="diff-render-surface [--code-background:var(--background)]" />
      <slots.Notes>{(mark) => props.mark(mark)}</slots.Notes>
      <Show when={header}>{(content) => <Portal mount={headerEnd}>{content()()}</Portal>}</Show>
    </>
  );
}
