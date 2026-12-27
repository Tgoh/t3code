import {
  CodeView,
  type CodeViewDiffItem,
  type CodeViewOptions,
  type DiffLineAnnotation,
  type FileDiffContentsLoader,
  type SelectedLineRange,
} from "@pierre/diffs";
import type { ReviewCommentContextRecord } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { copyText } from "./clipboard";
import { THEME_NAMES } from "./codeHighlighter";
import { fileDiffRows, type INoteRange, movedRecord, noteRange, noteRecord } from "./diffNoteRows";
import {
  compactCount,
  DIFF_VIEW_UNSAFE_CSS,
  fileDiffPath,
  fnv1a32,
  type IFileDiffEntry,
} from "./diffRendering";
import { acquireDiffWorkers, followScheme } from "./diffWorkers";
import { createFileJump, type IJump } from "./fileJump";
import { newNoteId } from "./FileNotes";
import { LineNote, LineNoteDraft } from "./LineNote";
import { createNoteSlots } from "./lineNoteSlots";
import { noteLongLines } from "./previewDom";
import { buttonVariants } from "./ui/Button";
import { ADDED_TEXT, REMOVED_TEXT } from "./ui/notes";
import { ANCHORED_COPY_TOAST_TIMEOUT_MS, showAnchoredCopyErrorToast } from "./ui/Toast";

// Follows StyledDiffCodeView and AnnotatableCodeView in apps/web/src/components/diffs, and the
// diff options and header handling of apps/web/src/components/DiffPanel.tsx.

type IScheme = keyof typeof THEME_NAMES;

export interface IShownFile {
  Entry: IFileDiffEntry;
  Collapsed: boolean;
  /** Unfolded without lines or a read on its way: drawing its header asks for them. */
  Wanted: boolean;
  /** The listed totals, which stand in for counts of the lines held; null shows none. */
  Stat: { additions: number; deletions: number } | null;
  Problem: "failed" | "truncated" | null;
  /** The path of a changed image to draw in place of lines. */
  Image: string | null;
}

const CANCELS_JUMP = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
const DIFF_LINE_KINDS = { "change-deletion": "Removed", "change-addition": "Added" };

const COLLAPSE_BUTTON = buttonVariants({ variant: "ghost", size: "icon-micro", class: "-ms-0.5" });
const SUFFIX_BUTTON = buttonVariants({ variant: "ghost-muted", size: "icon-micro" });
const ICONS = {
  check: ["M20 6 9 17l-5-5"],
  copy: [
    "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z",
    "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
  ],
  right: ["m9 18 6-6-6-6"],
  down: ["m6 9 6 6 6-6"],
  retry: ["M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"],
  info: ["M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0", "M12 16v-4", "M12 8h.01"],
};
const HIDE_LINE_COUNTS = `[data-additions-count], [data-deletions-count] { display: none; }`;
const SVG = "http://www.w3.org/2000/svg";

function svgIcon(name: keyof typeof ICONS, className: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    class: className,
    "aria-hidden": "true",
  })) {
    svg.setAttribute(name, value);
  }
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

// Pierre renders the prefix into a slot on the file's shadow host, so it lives in the page's DOM
// and takes the page's classes.
function collapseButton(key: string, path: string, collapsed: boolean): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = COLLAPSE_BUTTON;
  button.dataset.diffFileKey = key;
  button.dataset.tip = collapsed ? "Expand diff" : "Collapse diff";
  button.setAttribute("aria-label", `${collapsed ? "Expand" : "Collapse"} ${path}`);
  button.setAttribute("aria-expanded", String(!collapsed));
  button.append(svgIcon(collapsed ? "right" : "down", "size-4 text-muted-foreground/80"));
  return button;
}

// Follows apps/web/src/components/diffs/DiffFileStatus.tsx.
function problemButton(path: string, problem: "failed" | "truncated"): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = SUFFIX_BUTTON;
  if (problem === "failed") button.dataset.diffRetryPath = path;
  button.dataset.tip =
    problem === "failed"
      ? "Retry loading diff"
      : "This file is too large to show in full. Counts include all changes.";
  button.setAttribute(
    "aria-label",
    problem === "failed" ? "Retry loading diff" : "Partial diff preview",
  );
  button.append(svgIcon(problem === "failed" ? "retry" : "info", "size-3"));
  return button;
}

function statLabel(stat: { additions: number; deletions: number }): HTMLElement {
  const label = document.createElement("span");
  label.className =
    "inline-grid grid-cols-[4ch_4ch] gap-2 text-right font-mono text-[11px] tabular-nums";
  label.setAttribute("role", "group");
  label.setAttribute("aria-label", `${stat.additions} additions, ${stat.deletions} deletions`);
  for (const [text, className] of [
    [`+${compactCount(stat.additions)}`, ADDED_TEXT],
    [`-${compactCount(stat.deletions)}`, REMOVED_TEXT],
  ] as const) {
    const count = document.createElement("span");
    count.className = className;
    count.setAttribute("aria-hidden", "true");
    count.textContent = text;
    label.append(count);
  }
  return label;
}

// Follows apps/web/src/components/DiffFilePathCopyButton.tsx.
function copyButton(path: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = SUFFIX_BUTTON;
  // styles.css hides it by this attribute until the file is hovered or the button focused.
  button.dataset.diffCopyPath = path;
  showCopied(button, false);
  return button;
}

function showCopied(button: HTMLButtonElement, copied: boolean): void {
  button.dataset.tip = copied ? "Copied" : "Copy path";
  button.setAttribute("aria-label", copied ? "Copied" : "Copy file path");
  button.replaceChildren(
    svgIcon(copied ? "check" : "copy", copied ? "size-3 text-success" : "size-3"),
  );
}

async function copyPath(button: HTMLButtonElement, text: string): Promise<void> {
  if (!(await copyText(text))) {
    showAnchoredCopyErrorToast(button, "Failed to copy text to the clipboard.");
    return;
  }
  showCopied(button, true);
  setTimeout(() => showCopied(button, false), ANCHORED_COPY_TOAST_TIMEOUT_MS);
}

/** The path a file header's title names, for an event on it. */
const titlePath = (event: Event): string | null =>
  event
    .composedPath()
    .find(
      (node): node is HTMLElement => node instanceof HTMLElement && node.hasAttribute("data-title"),
    )?.textContent || null;

type IHeaderClick =
  | { Open: string }
  | { Toggle: string }
  | { Retry: string }
  | { Copy: string; Button: HTMLButtonElement };

/** What a click in a file header asks for: the title opens the file, the rest of it toggles. */
function headerClick(event: MouseEvent): IHeaderClick | null {
  const path = event.composedPath();
  const button = path.find((node): node is HTMLButtonElement => node instanceof HTMLButtonElement);
  if (button !== undefined) {
    const copy = button.dataset.diffCopyPath;
    if (copy !== undefined) return { Copy: copy, Button: button };
    const retry = button.dataset.diffRetryPath;
    if (retry !== undefined) return { Retry: retry };
    const key = button.dataset.diffFileKey;
    return key === undefined ? null : { Toggle: key };
  }
  if (path.some((node) => node instanceof HTMLAnchorElement)) return null;
  const title = titlePath(event);
  if (title !== null) return { Open: title };
  const header = path.find(
    (node): node is HTMLElement =>
      node instanceof HTMLElement && node.hasAttribute("data-diffs-header"),
  );
  const root = header?.getRootNode();
  const key =
    root instanceof ShadowRoot
      ? root.host.querySelector("[data-diff-file-key]")?.getAttribute("data-diff-file-key")
      : null;
  return key ? { Toggle: key } : null;
}

/** What's drawn below a line: comments, the one being written, or an image below the header. */
interface INoteMark {
  Key: string;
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
}

interface IPlacedNotes {
  ByFile: Map<string, DiffLineAnnotation<INoteMark>[]>;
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
  if (comments.length === 0 && writing === null) return placed;
  for (const { Entry: entry } of files) {
    const path = fileDiffPath(entry.FileDiff);
    const here = comments.filter((record) => record.filePath === path);
    const written = writing?.FileKey === entry.Key ? writing.Record : null;
    if (here.length === 0 && written === null) continue;
    const rows = fileDiffRows(entry.FileDiff);
    const groups = new Map<string, DiffLineAnnotation<{ Key: string; Comments: string[] }>>();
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
    const marks: DiffLineAnnotation<INoteMark>[] = [...groups.values()];
    const range = written === null ? null : noteRange(rows, written, true);
    if (written !== null && range !== null) {
      placed.Writing = { FileKey: entry.Key, Range: range, Record: movedRecord(rows, written) };
      marks.push({
        side: range.endSide,
        lineNumber: range.end,
        metadata: { Key: `writing:${written.contextId}` },
      });
    }
    if (marks.length > 0) placed.ByFile.set(entry.Key, marks);
  }
  return placed;
}

const toItem = (
  file: IShownFile,
  notes: DiffLineAnnotation<INoteMark>[],
): CodeViewDiffItem<INoteMark> => ({
  id: file.Entry.Key,
  type: "diff",
  fileDiff: file.Entry.FileDiff,
  annotations:
    file.Image === null
      ? notes
      : [
          ...notes,
          {
            side: "additions",
            lineNumber: 0,
            metadata: { Key: `image:${file.Entry.Key}`, Image: file.Image },
          },
        ],
  collapsed: file.Collapsed,
  version: fnv1a32(
    JSON.stringify([
      file.Entry.Version,
      file.Collapsed,
      file.Wanted,
      file.Stat?.additions,
      file.Stat?.deletions,
      file.Problem,
      file.Image,
      ...notes.map((note) => note.metadata),
    ]),
  ),
});

export default function DiffCodeView(props: {
  files: IShownFile[];
  split: boolean;
  wrap: boolean;
  scheme: IScheme;
  /** Each file's counts come from its `Stat`, since not every file's lines are here. */
  listed: boolean;
  /** A file to scroll to once it's in the list. */
  reveal: IJump | null;
  onToggle: (key: string) => void;
  onOpen: (path: string) => void;
  /** Wanted files drew their headers, in order down the page. */
  onWanted: (paths: string[]) => void;
  onRetry: (path: string) => void;
  /** A right-click on a file's title. */
  onMenu: (path: string, at: { X: number; Y: number }) => void;
  /** A file's path as the copy button copies it. */
  copiedPath: (path: string) => string;
  /** Reads a file whole for the lines between its hunks, which stay hidden for good without it. */
  loadFile: FileDiffContentsLoader | null;
  image: (path: string) => JSX.Element;
  notes: IDiffNotes;
}) {
  const slots = createNoteSlots<INoteMark>({ key: (mark) => mark.Key });
  let shown = new Map<string, IShownFile>();
  const placed = createMemo(() =>
    placeNotes(props.files, props.notes.Comments, props.notes.Writing),
  );
  const writing = createMemo(() => placed().Writing !== null);
  const setFiles = (files: IShownFile[], notes: IPlacedNotes) => {
    shown = new Map(files.map((file) => [file.Entry.Key, file]));
    view.setItems(files.map((file) => toItem(file, notes.ByFile.get(file.Entry.Key) ?? [])));
    selectNote(notes.Writing);
  };
  let selected = "";
  /** Keeps the lines being commented on selected, and drops the selection after. */
  const selectNote = (note: IPlacedNotes["Writing"]) => {
    const next = note === null ? "" : JSON.stringify(note);
    if (next === selected) return;
    selected = next;
    view.setSelectedLines(note && { id: note.FileKey, range: note.Range }, { notify: false });
  };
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
  let drawn: Set<string> | null = null;
  const wantLines = (path: string) => {
    if (drawn === null) {
      drawn = new Set();
      queueMicrotask(() => {
        const paths = [...(drawn ?? [])];
        drawn = null;
        props.onWanted(paths);
      });
    }
    drawn.add(path);
  };
  const workers = acquireDiffWorkers(untrack(() => props.scheme));
  const loadDiffFiles: FileDiffContentsLoader = async (fileDiff) => {
    if (props.loadFile === null) throw new Error("This diff's files can't be read.");
    return props.loadFile(fileDiff);
  };
  const options = (): CodeViewOptions<INoteMark, undefined> => ({
    ...(props.loadFile === null ? {} : { loadDiffFiles }),
    enableGutterUtility: !writing(),
    enableLineSelection: !writing(),
    onGutterUtilityClick: (range, { item }) => {
      if (item.type === "diff") begin(range, item);
    },
    diffStyle: props.split ? "split" : "unified",
    lineDiffType: "none",
    overflow: props.wrap ? "wrap" : "scroll",
    theme: THEME_NAMES[props.scheme],
    themeType: props.scheme,
    preferredHighlighter: "highlights",
    stickyHeaders: true,
    unsafeCSS: props.listed ? `${DIFF_VIEW_UNSAFE_CSS}\n${HIDE_LINE_COUNTS}` : DIFF_VIEW_UNSAFE_CSS,
    itemMetrics: {
      diffHeaderHeight: 32,
      hunkSeparatorHeight: 24,
      spacing: 0,
      paddingTop: 0,
      // Pierre's 8px --diffs-gap-fallback, or each expanded file loses a scrollable row.
      paddingBottom: 8,
    },
    layout: { paddingTop: 0, paddingBottom: 0, gap: 0 },
    onPostRender: (node, _instance, phase) => {
      if (phase !== "unmount") noteLongLines(node, DIFF_LINE_KINDS);
    },
    renderHeaderPrefix: (fileDiff, { item }) => {
      const path = fileDiffPath(fileDiff);
      if (shown.get(item.id)?.Wanted) wantLines(path);
      return collapseButton(item.id, path, item.collapsed === true);
    },
    renderHeaderFilenameSuffix: (fileDiff, { item }) => {
      const path = fileDiffPath(fileDiff);
      const problem = shown.get(item.id)?.Problem;
      const suffix = document.createElement("span");
      suffix.className = "inline-flex items-center";
      suffix.append(copyButton(path));
      if (problem) suffix.append(problemButton(path, problem));
      return suffix;
    },
    renderAnnotation: ({ metadata }) => slots.element(metadata),
    renderHeaderMetadata: (_fileDiff, { item }) => {
      const stat = shown.get(item.id)?.Stat;
      return stat ? statLabel(stat) : undefined;
    },
    onItemCollapsedChange: (_item, next) => {
      if ((next.collapsed === true) !== (_item.collapsed === true)) props.onToggle(next.id);
    },
  });
  const view = new CodeView<INoteMark, undefined>(untrack(options), workers.pool);
  // Captured, so a header's click is handled before Pierre's own handlers inside its shadow root.
  const onClick = (event: MouseEvent) => {
    const action = headerClick(event);
    if (action === null) return;
    event.stopPropagation();
    if ("Open" in action) props.onOpen(action.Open);
    else if ("Retry" in action) props.onRetry(action.Retry);
    else if ("Copy" in action) void copyPath(action.Button, props.copiedPath(action.Copy));
    else props.onToggle(action.Toggle);
  };
  const onContextMenu = (event: MouseEvent) => {
    const path = titlePath(event);
    if (path === null) return;
    event.preventDefault();
    props.onMenu(path, { X: event.clientX, Y: event.clientY });
  };
  const jump = createFileJump(
    (key) => view.getItem(key) !== undefined,
    (key) => view.scrollTo({ type: "item", id: key, align: "start" }),
  );
  const [host, setHost] = createSignal<HTMLDivElement>();
  createEffect(host, (element) => {
    if (element === undefined) return;
    view.setup(element);
    untrack(() => setFiles(props.files, placed()));
    view.render(true);
    jump.request(untrack(() => props.reveal));
    element.addEventListener("click", onClick, true);
    element.addEventListener("contextmenu", onContextMenu, true);
    const cancel = () => jump.cancel();
    for (const type of CANCELS_JUMP)
      element.addEventListener(type, cancel, { capture: true, passive: true });
    return () => {
      element.removeEventListener("click", onClick, true);
      element.removeEventListener("contextmenu", onContextMenu, true);
      for (const type of CANCELS_JUMP) element.removeEventListener(type, cancel, true);
    };
  });
  createEffect(
    () => props.reveal,
    (held) => jump.request(held),
    { defer: true },
  );
  createEffect(
    () =>
      [
        props.split,
        props.wrap,
        props.scheme,
        props.listed,
        props.loadFile === null,
        writing(),
      ] as const,
    ([split], held) => {
      // Lines picked in the left column can have no + button in one column.
      if (!split && held?.[0] && selected === "") view.setSelectedLines(null);
      view.setOptions(untrack(options));
      view.render(true);
    },
    { defer: true },
  );
  createEffect(
    () => [props.files, placed()] as const,
    ([files, notes]) => {
      setFiles(files, notes);
      view.render();
      jump.request(untrack(() => props.reveal));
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
    view.cleanUp();
    workers.release();
  });
  return (
    <>
      <div
        ref={setHost}
        class="diff-render-surface h-full min-h-0 overflow-auto outline-none [--code-background:var(--background)]"
      />
      <slots.Notes>
        {(mark) => (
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
                              view.setSelectedLines(null);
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
                    focusOnMount={untrack(() => takesFocus(note().Record.contextId))}
                  />
                </div>
              )}
            </Match>
          </Switch>
        )}
      </slots.Notes>
    </>
  );
}
