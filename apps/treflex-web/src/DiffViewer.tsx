import {
  CodeView,
  type CodeViewDiffItem,
  type CodeViewOptions,
  type DiffLineAnnotation,
  type FileDiffContentsLoader,
  HEADER_FILENAME_SUFFIX_SLOT_ID,
  HEADER_METADATA_SLOT_ID,
  HEADER_PREFIX_SLOT_ID,
  type SelectedLineRange,
} from "@pierre/diffs";
import { type JSX, Portal } from "@solidjs/web";
import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";

import { copyText } from "./clipboard";
import { codeThemeName } from "./codeHighlighter";
import { codeScheme, type ICodeTheme } from "./codeThemes";
import {
  compactCount,
  DIFF_VIEW_UNSAFE_CSS,
  fileDiffPath,
  fnv1a32,
  type IFileDiffEntry,
} from "./diffRendering";
import { acquireDiffWorkers, followScheme } from "./diffWorkers";
import { createFileJump, type IJump } from "./fileJump";
import { createNoteSlots } from "./lineNoteSlots";
import { createLineReveal } from "./lineReveal";
import { noteLongLines } from "./previewDom";
import { buttonVariants } from "./ui/Button";
import { ADDED_TEXT, REMOVED_TEXT } from "./ui/notes";
import { ANCHORED_COPY_TOAST_TIMEOUT_MS, showAnchoredCopyErrorToast } from "./ui/Toast";

// Follows StyledDiffCodeView and AnnotatableCodeView in apps/web/src/components/diffs, and the
// diff options and header handling of apps/web/src/components/DiffPanel.tsx.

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

/** Something drawn below a line, or below the file's header at line 0. */
export interface IDiffMark {
  /** Says which marks are the same one. No two on screen can share it. */
  Key: string;
}

export type IPlacedMark<M extends IDiffMark> = DiffLineAnnotation<M>;

/** A file to scroll to, and the lines of it to select. */
export interface IDiffJump extends IJump {
  Range?: SelectedLineRange | undefined;
}

const CANCELS_JUMP = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
const DIFF_LINE_KINDS = { "change-deletion": "Removed", "change-addition": "Added" };
const END_MARGIN = "240px";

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

/** Fills a slot of the file's shadow root from outside it, where the page's classes apply. */
function headerPart(slot: string, content: HTMLElement): HTMLElement {
  const part = document.createElement("div");
  part.slot = slot;
  part.append(content);
  return part;
}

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
    "inline-grid grid-cols-[4ch_4ch] gap-2 text-right font-mono text-[0.6875rem] tabular-nums";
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
function headerClick(event: MouseEvent, opens: boolean): IHeaderClick | null {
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
  if (path.some((node) => node instanceof HTMLAnchorElement || node instanceof HTMLLabelElement))
    return null;
  const title = opens ? titlePath(event) : null;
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

const toItem = <M extends IDiffMark>(
  file: IShownFile,
  marks: IPlacedMark<M>[],
): CodeViewDiffItem<M> => ({
  id: file.Entry.Key,
  type: "diff",
  fileDiff: file.Entry.FileDiff,
  annotations: marks,
  collapsed: file.Collapsed,
  version: fnv1a32(
    JSON.stringify([
      file.Entry.Version,
      file.Collapsed,
      file.Wanted,
      file.Stat?.additions,
      file.Stat?.deletions,
      file.Problem,
      ...marks.map((mark) => [mark.side, mark.lineNumber, mark.metadata]),
    ]),
  ),
});

export interface IDiffViewProps {
  files: IShownFile[];
  split: boolean;
  wrap: boolean;
  scheme: ICodeTheme;
  /** Each file's counts come from its `Stat`, since not every file's lines are here. */
  listed: boolean;
  /** Where to scroll once its file is in the list. */
  reveal: IDiffJump | null;
  onToggle: (key: string) => void;
  /** Without it, a click on a file's title toggles the file like the rest of its header. */
  onOpen?: (path: string) => void;
  /** Wanted files drew their headers, in order down the page. */
  onWanted?: (paths: string[]) => void;
  onRetry?: (path: string) => void;
  /** A right-click on a file's title. */
  onMenu?: (path: string, at: { X: number; Y: number }) => void;
  /** A file's path as the copy button copies it. */
  copiedPath: (path: string) => string;
  /** Reads a file whole for the lines between its hunks, which stay hidden for good without it. */
  loadFile: FileDiffContentsLoader | null;
}

/** Every file of a diff in one scroller, with things drawn below its lines. */
export function DiffViewer<M extends IDiffMark>(
  props: IDiffViewProps & {
    /** By file key. */
    marks: ReadonlyMap<string, IPlacedMark<M>[]>;
    mark: (mark: () => M) => JSX.Element;
    /** The lines being written about, which stay selected until it's null again. */
    selected: { FileKey: string; Range: SelectedLineRange } | null;
    /** Whether lines can be picked. */
    pickable: boolean;
    /** The + button beside the picked lines was pressed, or `dragged`: they were just picked. */
    onPick: (range: SelectedLineRange, item: CodeViewDiffItem<M>, dragged: boolean) => void;
    /** What ends a file's header. Read once. */
    control?: ((key: string) => JSX.Element) | undefined;
    /** What follows the last file. Read once. */
    end?: (() => JSX.Element) | undefined;
    /** Told as the last file nears the view, and again each time `armed` turns true there. */
    onNearEnd?: (() => void) | undefined;
    armed?: boolean | undefined;
    /** More styles for the files' shadow roots. Read once. */
    css?: string | undefined;
    /** A file was drawn or drawn again. */
    onDrawn?: ((container: HTMLElement, instance: object) => void) | undefined;
    /** Where it was scrolled to, which is where it starts without a `reveal`, and is kept up to date. */
    place?: { Top: number } | undefined;
    /** Given a way to drop the selection. */
    ref?: ((view: { Deselect: () => void }) => void) | undefined;
  },
) {
  const slots = createNoteSlots<M>({ key: (mark) => mark.Key });
  const controls = createNoteSlots<{ FileKey: string }>({ key: (held) => held.FileKey });
  const hasControl = untrack(() => props.control) !== undefined;
  const css = untrack(() => props.css) ?? "";
  let shown = new Map<string, IShownFile>();
  const setFiles = (files: IShownFile[], marks: ReadonlyMap<string, IPlacedMark<M>[]>) => {
    shown = new Map(files.map((file) => [file.Entry.Key, file]));
    view.setItems(files.map((file) => toItem(file, marks.get(file.Entry.Key) ?? [])));
    select(untrack(() => props.selected));
  };
  let selected = "";
  /** Keeps the lines being written about selected, and drops the selection after. */
  const select = (lines: { FileKey: string; Range: SelectedLineRange } | null) => {
    const next = lines === null ? "" : JSON.stringify(lines);
    if (next === selected) return;
    selected = next;
    view.setSelectedLines(lines && { id: lines.FileKey, range: lines.Range }, { notify: false });
  };
  let drawn: Set<string> | null = null;
  const wantLines = (path: string) => {
    if (drawn === null) {
      drawn = new Set();
      queueMicrotask(() => {
        const paths = [...(drawn ?? [])];
        drawn = null;
        props.onWanted?.(paths);
      });
    }
    drawn.add(path);
  };
  const headers = new WeakMap<HTMLElement, { Shows: string; Parts: HTMLElement[] }>();
  /**
   * Pierre's own header callbacks would do this, but it draws every folded file in view on each
   * frame of a scroll, and refills what they return each time.
   */
  const fillHeader = (node: HTMLElement, { id, fileDiff, collapsed }: CodeViewDiffItem<M>) => {
    const file = shown.get(id);
    const path = fileDiffPath(fileDiff);
    if (file?.Wanted) wantLines(path);
    const stat = file?.Stat;
    const problem = file?.Problem;
    const Shows = JSON.stringify([id, path, collapsed === true, stat, problem]);
    const before = headers.get(node);
    if (before?.Shows === Shows && before.Parts.every((part) => part.parentNode === node)) return;
    const prefix = headerPart(HEADER_PREFIX_SLOT_ID, collapseButton(id, path, collapsed === true));
    const suffix = document.createElement("span");
    suffix.className = "inline-flex items-center";
    suffix.append(copyButton(path));
    if (problem) suffix.append(problemButton(path, problem));
    const Parts = [prefix, headerPart(HEADER_FILENAME_SUFFIX_SLOT_ID, suffix)];
    if (hasControl) {
      const metadata = document.createElement("span");
      metadata.className = "flex items-center gap-3";
      if (stat) metadata.append(statLabel(stat));
      metadata.append(controls.element({ FileKey: id }));
      Parts.push(headerPart(HEADER_METADATA_SLOT_ID, metadata));
    } else if (stat) Parts.push(headerPart(HEADER_METADATA_SLOT_ID, statLabel(stat)));
    for (const part of before?.Parts ?? []) if (part.parentNode === node) part.remove();
    node.append(...Parts);
    headers.set(node, { Shows, Parts });
  };
  const workers = acquireDiffWorkers(untrack(() => props.scheme));
  const loadDiffFiles: FileDiffContentsLoader = async (fileDiff) => {
    if (props.loadFile === null) throw new Error("This diff's files can't be read.");
    return props.loadFile(fileDiff);
  };
  const end = document.createElement("div");
  const renderCodeViewFooter = () => end;
  const options = (): CodeViewOptions<M, undefined> => ({
    ...(props.loadFile === null ? {} : { loadDiffFiles }),
    ...(props.end === undefined ? {} : { renderCodeViewFooter }),
    enableGutterUtility: props.pickable,
    enableLineSelection: props.pickable,
    onGutterUtilityClick: (range, { item }) => {
      if (item.type === "diff") props.onPick(range, item, false);
    },
    onLineSelectionEnd: (range, { item }) => {
      if (range !== null && item.type === "diff") props.onPick(range, item, true);
    },
    diffStyle: props.split ? "split" : "unified",
    lineDiffType: "none",
    overflow: props.wrap ? "wrap" : "scroll",
    theme: codeThemeName(props.scheme),
    themeType: codeScheme(props.scheme),
    preferredHighlighter: "highlights",
    stickyHeaders: true,
    unsafeCSS: `${DIFF_VIEW_UNSAFE_CSS}\n${props.listed ? HIDE_LINE_COUNTS : ""}\n${css}`,
    itemMetrics: {
      diffHeaderHeight: 32,
      hunkSeparatorHeight: 24,
      spacing: 0,
      paddingTop: 0,
      // Pierre's 8px --diffs-gap-fallback, or each expanded file loses a scrollable row.
      paddingBottom: 8,
    },
    layout: { paddingTop: 0, paddingBottom: 0, gap: 0 },
    onPostRender: (node, instance, phase, { item }) => {
      if (phase === "unmount") return;
      if (item.type === "diff") fillHeader(node, item);
      noteLongLines(node, DIFF_LINE_KINDS);
      props.onDrawn?.(node, instance);
      lines.flush();
    },
    renderAnnotation: ({ metadata }) => slots.element(metadata as M),
    onItemCollapsedChange: (_item, next) => {
      if ((next.collapsed === true) !== (_item.collapsed === true)) props.onToggle(next.id);
    },
  });
  const view = new CodeView<M, undefined>(untrack(options), workers.pool);
  const lines = createLineReveal(() => view);
  untrack(() => props.ref)?.({ Deselect: () => view.setSelectedLines(null) });
  // Captured, so a header's click is handled before Pierre's own handlers inside its shadow root.
  const onClick = (event: MouseEvent) => {
    const action = headerClick(event, props.onOpen !== undefined);
    if (action === null) return;
    event.stopPropagation();
    if ("Open" in action) props.onOpen?.(action.Open);
    else if ("Retry" in action) props.onRetry?.(action.Retry);
    else if ("Copy" in action) void copyPath(action.Button, props.copiedPath(action.Copy));
    else props.onToggle(action.Toggle);
  };
  const onContextMenu = (event: MouseEvent) => {
    const path = props.onMenu === undefined ? null : titlePath(event);
    if (path === null) return;
    event.preventDefault();
    props.onMenu?.(path, { X: event.clientX, Y: event.clientY });
  };
  const jump = createFileJump<IDiffJump>(
    (key) => view.getItem(key) !== undefined,
    ({ Key, Range }) => {
      lines.cancel();
      if (Range === undefined) {
        view.scrollTo({ type: "item", id: Key, align: "start" });
        return;
      }
      view.setSelectedLines({ id: Key, range: Range }, { notify: false });
      lines.request(Key, Range);
    },
  );
  const [host, setHost] = createSignal<HTMLDivElement>();
  createEffect(host, (element) => {
    if (element === undefined) return;
    view.setup(element);
    untrack(() => setFiles(props.files, props.marks));
    view.render(true);
    const place = untrack(() => props.place);
    if (place !== undefined) {
      element.scrollTop = place.Top;
      element.addEventListener("scroll", () => {
        place.Top = element.scrollTop;
      });
    }
    jump.request(untrack(() => props.reveal));
    element.addEventListener("click", onClick, true);
    element.addEventListener("contextmenu", onContextMenu, true);
    const cancel = () => {
      jump.cancel();
      lines.cancel();
    };
    for (const type of CANCELS_JUMP)
      element.addEventListener(type, cancel, { capture: true, passive: true });
    return () => {
      element.removeEventListener("click", onClick, true);
      element.removeEventListener("contextmenu", onContextMenu, true);
      for (const type of CANCELS_JUMP) element.removeEventListener(type, cancel, true);
    };
  });
  createEffect(
    () => [host(), props.armed] as const,
    ([root, armed]) => {
      if (root === undefined || armed !== true) return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) props.onNearEnd?.();
        },
        { root, rootMargin: END_MARGIN },
      );
      observer.observe(end);
      return () => observer.disconnect();
    },
  );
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
        props.pickable,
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
    () => [props.files, props.marks, props.selected] as const,
    ([files, marks]) => {
      setFiles(files, marks);
      view.render();
      jump.request(untrack(() => props.reveal));
      lines.flush();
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
      <slots.Notes>{(mark) => props.mark(mark)}</slots.Notes>
      <Show when={hasControl}>
        <controls.Notes>{(held) => props.control?.(held().FileKey)}</controls.Notes>
      </Show>
      <Show when={props.end}>{(content) => <Portal mount={end}>{content()()}</Portal>}</Show>
    </>
  );
}
