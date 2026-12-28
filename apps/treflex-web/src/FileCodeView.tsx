import {
  CodeView,
  type CodeViewFileItem,
  type CodeViewOptions,
  type LineAnnotation,
  uniformLineEndings,
} from "@pierre/diffs";
import { Editor, type EditorChangeEvent, type EditorType, type Marker } from "@pierre/diffs/edit";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  onCleanup,
  Show,
  untrack,
  useContext,
} from "solid-js";

import { codeThemeName } from "./codeHighlighter";
import { codeScheme, type ICodeTheme } from "./codeThemes";
import { DIFF_SURFACE_THEME_UNSAFE_CSS, fnv1a32 } from "./diffRendering";
import { acquireDiffWorkers, followScheme } from "./diffWorkers";
import type { IFieldVoice } from "./FieldDictation";
import { installFileEditorDismissal } from "./fileEditorDismissal";
import { OfferFocus } from "./fileFocus";
import { type INoteMove, type IShownNote, newNoteId } from "./FileNotes";
import { clampFileLine, createPositionMemory, isSelectAllKey } from "./filePreview";
import { editorSelection, type ILineRange, lineCountOf, readerSelection } from "./fileSelection";
import { LineNote, LineNoteDraft } from "./LineNote";
import { createNoteSlots } from "./lineNoteSlots";
import { type IReadingPosition, noteLongLines, readingPosition } from "./previewDom";
import { inSelectionToolbar, SelectionToolbar } from "./SelectionToolbar";
import { SourceSelection } from "./sourceSelection";
import { toastManager } from "./ui/toastStore";

// Follows apps/web/src/components/files/ReadOnlySourcePreview.tsx, updateFileLinkReveal in
// FilePreviewPanel.tsx, and FILE_LINK_REVEAL_UNSAFE_CSS in fileSurfaceChrome.tsx. The kept
// position is treflex's own (see README), not useFileLineReveal's scrollTop.

const REVEAL_ATTRIBUTE = "data-file-link-reveal";

const FILE_VIEW_UNSAFE_CSS = `
  ${DIFF_SURFACE_THEME_UNSAFE_CSS}

  diffs-container {
    --diffs-bg: var(--code-background, var(--background)) !important;
    --diffs-light-bg: var(--code-background, var(--background)) !important;
    --diffs-dark-bg: var(--code-background, var(--background)) !important;
    background-color: var(--code-background, var(--background)) !important;
    color: var(--code-foreground, var(--foreground)) !important;
  }

  [${REVEAL_ATTRIBUTE}][data-line] {
    --diffs-line-bg: light-dark(
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 82%,
        var(--diffs-bg-selection-override, var(--diffs-selection-base))
      ),
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 75%,
        var(--diffs-bg-selection-override, var(--diffs-selection-base))
      )
    ) !important;
  }

  [${REVEAL_ATTRIBUTE}][data-column-number] {
    background-color: light-dark(
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 75%,
        var(--diffs-bg-selection-number-override, var(--diffs-selection-base))
      ),
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 60%,
        var(--diffs-bg-selection-number-override, var(--diffs-selection-base))
      )
    ) !important;
    color: var(--diffs-selection-number-fg) !important;
  }
`;

const ITEM_ID = "file";

function markRevealedLine(node: HTMLElement, line: number | null): void {
  const root = node.shadowRoot ?? node;
  for (const element of root.querySelectorAll(`[${REVEAL_ATTRIBUTE}]`)) {
    element.removeAttribute(REVEAL_ATTRIBUTE);
  }
  if (line === null) return;
  root.querySelector(`[data-line="${line}"]`)?.setAttribute(REVEAL_ATTRIBUTE, "");
  root.querySelector(`[data-column-number="${line}"]`)?.setAttribute(REVEAL_ATTRIBUTE, "");
}

const scrollPositions = createPositionMemory<IReadingPosition>();

/** What Pierre holds for a note, whose lines and text are read from `IFileNotes.Shown`. */
interface INoteMark {
  Id: string;
}

export interface IFileNotes {
  Shown: readonly IShownNote[];
  /** Starts a note on lines of `contents`. */
  Begin: (note: ILineRange & { Id: string }, contents: string) => void;
  Write: (text: string) => void;
  Cancel: () => void;
  /** Puts the note in the message, with its lines from `contents`. An empty one is a quote. */
  Finish: (text: string, contents: string) => void;
  Delete: (id: string) => void;
  /** Told where an edit of `base` left each note; resolves once `Shown` could follow. */
  Move: (moves: INoteMove[], contents: string, base: string) => Promise<unknown>;
  /** Dictates the note being written. */
  Voice?: IFieldVoice | undefined;
}

const rangeLabel = ({ Start, End }: ILineRange) =>
  Start === End ? `L${Start}` : `L${Start} to L${End}`;

const inField = (event: Event) =>
  event
    .composedPath()
    .some(
      (node) =>
        node instanceof HTMLElement &&
        (node.matches("input, textarea, [data-search-panel]") || node.isContentEditable),
    );

export default function FileCodeView(props: {
  name: string;
  text: string;
  wrap: boolean;
  scheme: ICodeTheme;
  /** Names the workspace file, so its reading position outlives the view; null forgets it. */
  positionKey: string | null;
  revealLine: number | null;
  /** Each request to reveal `revealLine`; one equal to `revealedId` has been. */
  revealId: number;
  revealedId: number | null;
  onRevealed: (id: number) => void;
  /**
   * Makes the text editable, for as long as the view is mounted. Told each new text and the one it
   * was made in, it resolves once `text` could follow.
   */
  onEdit?: ((text: string, base: string) => Promise<unknown>) | undefined;
  /** The comments on an editable file's lines. */
  notes?: IFileNotes | undefined;
  /** Puts lines of `contents` in the message. */
  onQuote?: ((lines: ILineRange, contents: string) => void) | undefined;
  /**
   * For a file past the first megabyte: whether `text` is all of it yet, and whether it's short
   * enough to highlight.
   */
  large?: { Complete: boolean; Highlight: boolean } | undefined;
  /** Told the drawn text's element each time it's drawn. */
  onRendered?: ((node: HTMLElement) => void) | undefined;
  /** Underlines in an editable file. */
  markers?: Marker[] | undefined;
}) {
  const workers = acquireDiffWorkers(untrack(() => props.scheme));
  const editable = untrack(() => props.onEdit !== undefined);
  const complete = () => props.large?.Complete !== false;
  /** The line to show, or null while it may still be on its way. */
  const arrived = (wanted: number) => {
    const shown = clampFileLine(props.text, wanted);
    return shown === wanted || complete() ? shown : null;
  };
  const line = createMemo(() => (props.revealLine === null ? null : arrived(props.revealLine)));
  /** The text last put in the view. */
  let given = untrack(() => props.text);
  /** The text in the view now, with the person's edits. */
  let current = given;
  let version = 0;
  /** Counts what makes Pierre draw again: new text, and notes that come, go or move. */
  let drawing = 0;
  /** Edits not yet in `props.text`, which lags behind the editor until then. */
  let sending = 0;
  let missed = false;
  const slots = createNoteSlots<INoteMark>({ key: (mark) => mark.Id });
  const marks = new Map<string, INoteMark>();
  const shownNotes = () => props.notes?.Shown ?? [];
  const noteOf = (id: string) => shownNotes().find((note) => note.Id === id);
  const draft = createMemo(() => shownNotes().find((note) => note.Draft) ?? null);
  const writing = createMemo(() => draft() !== null);
  /** The note begun here, whose card takes the focus once; one drawn again doesn't. */
  let begun: string | null = null;
  /** The line Pierre has each note under. */
  let placed = new Map<string, number>();
  let moving = 0;
  const wanted = () => {
    const notes = untrack(shownNotes);
    if (notes.length === 0) return new Map<string, number>();
    // Pierre never draws a note past the end, where a change on disk can leave one.
    const last = lineCountOf(current);
    return new Map(notes.map((note) => [note.Id, Math.min(note.End, last)]));
  };
  const annotations = () => {
    placed = wanted();
    for (const id of marks.keys()) if (!placed.has(id)) marks.delete(id);
    return [...placed].map(([Id, lineNumber]) => {
      const metadata = marks.get(Id) ?? { Id };
      marks.set(Id, metadata);
      return { lineNumber, metadata };
    });
  };
  const item = (): CodeViewFileItem<INoteMark> => ({
    id: ITEM_ID,
    type: "file",
    file: {
      name: props.name,
      contents: given,
      // The version tells an edited file apart from one put back to the same text. Hashing a large
      // file on each part that arrives would block the page.
      ...(props.large === undefined && {
        cacheKey: `${props.name}:${fnv1a32(given)}${version === 0 ? "" : `:${version}`}`,
      }),
    },
    version: drawing,
    edit: editable,
    annotations: annotations(),
  });
  const options = (): CodeViewOptions<INoteMark, undefined> => ({
    disableFileHeader: true,
    overflow: props.wrap ? "wrap" : "scroll",
    theme: codeThemeName(props.scheme),
    themeType: codeScheme(props.scheme),
    preferredHighlighter: "highlights",
    ...(props.large !== undefined && {
      tokenizeMaxLength: props.large.Highlight ? Number.POSITIVE_INFINITY : 0,
    }),
    unsafeCSS: FILE_VIEW_UNSAFE_CSS,
    layout: { paddingTop: 0, paddingBottom: 0, gap: 0 },
    onPostRender: (node, _instance, phase) => {
      if (phase === "unmount") return;
      markRevealedLine(node, untrack(line));
      noteLongLines(node);
      if (!editable && node.shadowRoot) selection.render(node.shadowRoot, current);
      untrack(() => props.onRendered)?.(node);
      queueMicrotask(() => {
        offerEditor();
        mark();
      });
    },
    ...(editable && {
      createEditor: (type, editorOptions, key) => new Editor(type, editorOptions, key),
      onItemEditChange: edited,
    }),
    ...(props.notes !== undefined && {
      renderAnnotation: ({ metadata }) => slots.element(metadata),
      enableGutterUtility: !writing(),
      enableLineSelection: !writing(),
      // Pierre selects from its + button only with this set; onLineSelectionEnd follows it.
      onGutterUtilityClick: () => undefined,
      onLineSelectionEnd: (range) => {
        if (range)
          begin({ Start: Math.min(range.start, range.end), End: Math.max(range.start, range.end) });
      },
    }),
  });
  /** What's selected in a file being read, whose rows leave the page as it scrolls. */
  const selection = new SourceSelection();
  const view = new CodeView<INoteMark, undefined>(untrack(options), workers.pool);
  const offerFocus = useContext(OfferFocus);
  let stopOffer: (() => void) | undefined;
  let disposed = false;
  /** Only an editor has a caret, and Pierre makes it some time after the first draw. */
  const offerEditor = () => {
    if (!editable || disposed || stopOffer !== undefined) return;
    if (view.getEditor(ITEM_ID) === undefined) return;
    stopOffer = offerFocus?.(() => {
      const editor = view.getEditor(ITEM_ID);
      // Focused with no caret of its own, the editor would show none and type at the page's selection.
      if ((editor?.getViewState().selections?.length ?? 0) > 0)
        editor?.focus({ preventScroll: true });
      else editor?.focus({ preventScroll: true, lineNumber: untrack(line) ?? "first-visible" });
    });
  };
  let marked: { Editor: unknown; Markers: Marker[] } | undefined;
  const mark = () => {
    const markers = untrack(() => props.markers);
    if (markers === undefined || disposed) return;
    const editor = view.getEditor(ITEM_ID);
    if (marked?.Editor === editor && marked?.Markers === markers) return;
    // `setMarkers` throws until the editor has its document.
    if (editor?.getEditState()?.document === undefined) return;
    marked = { Editor: editor, Markers: markers };
    editor.setMarkers(markers);
  };
  createEffect(() => props.markers, mark, { defer: true });
  /** Changes when the toolbar has to go: a selection dismissed, or new text under it. */
  const [selectionReset, setSelectionReset] = createSignal(0);
  const draw = () => {
    drawing += 1;
    view.setItems([untrack(item)]);
    view.render(true);
  };
  const give = (text: string) => {
    given = text;
    current = text;
    marked = undefined;
    version += 1;
    draw();
    setSelectionReset((held) => held + 1);
  };
  const placeNotes = () => {
    if (moving > 0) return;
    const next = wanted();
    if (next.size === placed.size && [...next].every(([id, line]) => placed.get(id) === line))
      return;
    draw();
  };
  const moveNotes = (now: readonly LineAnnotation<INoteMark>[], text: string, base: string) => {
    if (placed.size === 0) return;
    const before = placed;
    placed = new Map(now.map(({ lineNumber, metadata }) => [metadata.Id, lineNumber]));
    const moves = [...new Set([...before.keys(), ...placed.keys()])].map((Id) => ({
      Id,
      End: placed.get(Id) ?? null,
    }));
    moving += 1;
    void untrack(() => props.notes)
      ?.Move(moves, text, base)
      .finally(() => {
        moving -= 1;
        if (disposed || moving > 0) return;
        flush();
        placeNotes();
      });
  };
  // Follows handleEditChange in EditableFileSurface, FilePreviewPanel.tsx.
  function edited({
    file,
    editor,
    lineAnnotations,
  }: EditorChangeEvent<EditorType, INoteMark, undefined>) {
    // The editor gives the whole text one line ending, so undoing every edit restores the file's own.
    const restored = file.contents === uniformLineEndings(given);
    if (restored && current === given) {
      // Undoing a reload would save the file's previous text over it.
      editor.getEditState()?.document?.clearHistory();
      return;
    }
    const next = restored ? given : file.contents;
    if (next === current) return;
    const base = current;
    current = next;
    sending += 1;
    void untrack(() => props.onEdit)?.(next, base).finally(() => {
      sending -= 1;
      if (sending > 0 || !missed) return;
      missed = false;
      flush();
      const text = untrack(() => props.text);
      if (text !== current) give(text);
    });
    if (lineAnnotations !== undefined) moveNotes(lineAnnotations, next, base);
  }
  const reveal = (): boolean => {
    const target = untrack(line);
    const id = untrack(() => props.revealId);
    if (target === null || id === untrack(() => props.revealedId)) return false;
    view.scrollTo({ type: "line", id: ITEM_ID, lineNumber: target, align: "center" });
    props.onRevealed(id);
    return true;
  };
  // Until the reader moves, the kept position stands: rows read before the restore settles can
  // still show line 1.
  const [moved, setMoved] = createSignal(false);
  const [host, setHost] = createSignal<HTMLDivElement>();
  createEffect(host, (element) => {
    if (element === undefined) return;
    view.setup(element);
    view.setItems([untrack(item)]);
    view.render(true);
    if (reveal()) {
      setMoved(true);
      return;
    }
    restore();
  });
  let restored = false;
  const restore = () => {
    if (restored || untrack(moved)) return;
    const kept = scrollPositions.get(untrack(() => props.positionKey));
    const lineNumber = kept === undefined ? null : untrack(() => arrived(kept.Line));
    if (kept === undefined || lineNumber === null) return;
    restored = true;
    view.scrollTo({
      type: "line",
      id: ITEM_ID,
      lineNumber,
      align: "start",
      // A line's rows change with wrapping, so only the padding above line 1 carries across.
      offset: kept.Wrap === untrack(() => props.wrap) ? -kept.Into : Math.max(-kept.Into, 0),
    });
  };
  createEffect(host, (element) => {
    if (element === undefined || !editable) return;
    const { dismiss, stop } = installFileEditorDismissal(
      element,
      () => {
        view.getEditor(ITEM_ID)?.setSelections([]);
        setSelectionReset((held) => held + 1);
      },
      (event) => untrack(writing) || inSelectionToolbar(event),
    );
    dismissSelection = dismiss;
    return stop;
  });
  let dismissSelection: (() => void) | undefined;
  const begin = (lines: ILineRange) => {
    dismissSelection?.();
    begun = newNoteId();
    untrack(() => props.notes)?.Begin({ ...lines, Id: begun }, current);
  };
  const quote = (lines: ILineRange) => {
    props.onQuote?.(lines, current);
    if (editable) view.getEditor(ITEM_ID)?.setSelections([]);
    else selection.clear();
    document.getSelection()?.removeAllRanges();
  };
  const selected = () => {
    const element = host();
    if (element === undefined) return null;
    return editable
      ? editorSelection(element, view.getEditor(ITEM_ID)?.getViewState().selections, current)
      : readerSelection(element, selection, current);
  };
  const takesFocus = (id: string) => {
    if (id !== begun) return false;
    begun = null;
    return true;
  };
  createEffect(
    () => shownNotes().map(({ Id, End }) => [Id, End]),
    () => placeNotes(),
    { defer: true },
  );
  createEffect(
    () => {
      const note = draft();
      return note === null ? null : ([note.Start, note.End] as const);
    },
    (lines) => {
      if (untrack(() => props.notes) === undefined) return;
      view.setSelectedLines(lines && { id: ITEM_ID, range: { start: lines[0], end: lines[1] } }, {
        notify: false,
      });
    },
  );
  // Follows ReadOnlySourcePreview.tsx. The view mounts only the rows on screen, so what's selected
  // is held as places in the text, which Quote and a copy read.
  const sourceRoot = () => host()?.querySelector("diffs-container")?.shadowRoot ?? null;
  const syncSelection = () => {
    const root = untrack(sourceRoot);
    if (root) selection.sync(root, current);
  };
  createEffect(host, (element) => {
    if (element === undefined || editable) return;
    const release = () => {
      const root = untrack(sourceRoot);
      if (root) selection.release(root, current);
    };
    document.addEventListener("selectionchange", syncSelection);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    return () => {
      document.removeEventListener("selectionchange", syncSelection);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
    };
  });
  const selectAll = (event: KeyboardEvent) => {
    setMoved(true);
    if (editable || inField(event)) return;
    if (event.defaultPrevented || !isSelectAllKey(event, isMacPlatform(navigator.platform))) return;
    event.preventDefault();
    const pre = sourceRoot()?.querySelector("pre");
    if (!pre || pre.childNodes.length === 0) return;
    document.getSelection()?.selectAllChildren(pre);
    syncSelection();
  };
  const copy = (event: ClipboardEvent) => {
    const root = sourceRoot();
    if (editable || !event.clipboardData || !root || inField(event)) return;
    const copied = selection.copy(root, current);
    if (copied === undefined) return;
    event.preventDefault();
    if (complete() || copied !== current) event.clipboardData.setData("text/plain", copied);
    else
      toastManager.add({
        type: "error",
        title: "Could not copy file",
        description: "The file is still loading. Try again in a moment.",
      });
  };
  createEffect(
    () => [props.wrap, props.scheme, writing()],
    () => {
      view.setOptions(untrack(options));
      view.render(true);
    },
    { defer: true },
  );
  createEffect(
    () => [props.text, complete()] as const,
    ([text]) => {
      missed = sending > 0 && text !== current;
      if (!missed && text !== current) give(text);
      if (untrack(() => props.large) === undefined) return;
      if (reveal()) setMoved(true);
      else restore();
    },
    { defer: true },
  );
  createEffect(
    () => [props.revealLine, props.revealId],
    () => {
      view.render(true);
      if (reveal()) setMoved(true);
    },
    { defer: true },
  );
  createEffect(
    () => props.scheme,
    (scheme) => {
      void followScheme(workers.pool, scheme).catch(() => undefined);
    },
  );
  onCleanup(() => {
    const element = host();
    const position =
      element && untrack(moved)
        ? readingPosition(
            element,
            untrack(() => props.wrap),
          )
        : null;
    if (position)
      scrollPositions.set(
        untrack(() => props.positionKey),
        position,
      );
    disposed = true;
    stopOffer?.();
    view.cleanUp();
    workers.release();
  });
  return (
    <>
      <div
        ref={setHost}
        class="file-preview-virtualizer min-h-0 flex-1 overflow-auto outline-none"
        onKeyDown={selectAll}
        onCopy={copy}
        onPointerDown={(event) => {
          setMoved(true);
          if (!editable && !inField(event)) selection.press(event.button !== 0 || event.shiftKey);
        }}
        onWheel={() => setMoved(true)}
        onTouchStart={() => setMoved(true)}
        // Rows leave the page as it scrolls, and a selection made just before isn't reported yet.
        onScroll={() => {
          if (!editable) syncSelection();
        }}
      />
      <slots.Notes>
        {(mark) => (
          <Show when={noteOf(mark().Id)}>
            {(note) => (
              <div class="py-1">
                <Show
                  when={note().Draft}
                  fallback={
                    <LineNote text={note().Text} onDelete={() => props.notes?.Delete(note().Id)} />
                  }
                >
                  <LineNoteDraft
                    rangeLabel={rangeLabel(note())}
                    text={note().Text}
                    onTextChange={(text) => props.notes?.Write(text)}
                    onComment={(text) => props.notes?.Finish(text, current)}
                    onQuote={(text) => props.notes?.Finish(text, current)}
                    onCancel={() => props.notes?.Cancel()}
                    voice={props.notes?.Voice}
                    submitting={() => ({ Kind: "fileNote", Contents: current })}
                    focusOnMount={untrack(() => takesFocus(mark().Id))}
                  />
                </Show>
              </div>
            )}
          </Show>
        )}
      </slots.Notes>
      <SelectionToolbar
        container={host()}
        disabled={writing()}
        resetKey={selectionReset()}
        watchKeyboard={editable}
        resolve={() => untrack(selected)}
        onQuote={props.onQuote && quote}
        onComment={props.notes && begin}
      />
    </>
  );
}
